"""Unit tests for services/mcp/orchestrator_service.py — the structured
plan/step event stream, per-step failure handling and the retry path, with the
MCP session pool and the LLM both replaced by fakes (no network, no subprocess).
"""
from types import SimpleNamespace

import pytest

from db import mcp_connections_col
from services.mcp import orchestrator_service as orch

pytestmark = pytest.mark.anyio


def _text(t):
    return SimpleNamespace(type="text", text=t)


def _tool(id_, name, **inp):
    return SimpleNamespace(type="tool_use", id=id_, name=name, input=inp)


class FakePool:
    """Stands in for ConnectorSessionPool. `results` maps 'conn.tool' -> dict."""
    results: dict = {}

    def __init__(self, user_id):
        self.user_id = user_id

    async def __aenter__(self):
        return self

    async def __aexit__(self, *a):
        return False

    async def connect(self, cid):
        pass

    async def list_tools_anthropic(self, cid):
        return [{"name": f"{cid}__t", "description": "", "input_schema": {"type": "object"}}]

    async def call_tool(self, cid, tool, args):
        return self.results[f"{cid}.{tool}"]


class FakeChat:
    script: list = []
    last_model = None
    last_tools: list = []
    last_messages: list = []
    messages_ref: list = []

    def __init__(self, system_message=""):
        pass

    def with_model(self, provider, model, *a, **k):
        FakeChat.last_model = (provider, model)
        return self

    async def create_with_tools(self, messages, tools, system=None):
        return self.script.pop(0)

    async def stream_with_tools(self, messages, tools, system=None):
        """Same contract as LlmChat.stream_with_tools: ("delta", text) pieces, then ("final", response)."""
        FakeChat.last_tools = list(tools)
        FakeChat.last_messages = list(messages)
        FakeChat.messages_ref = messages          # the live list, to inspect what the loop appended
        resp = await self.create_with_tools(messages, tools, system)
        for b in resp.content:
            if getattr(b, "type", None) == "text":
                words = b.text.split(" ")
                for i, w in enumerate(words):
                    yield ("delta", w + (" " if i < len(words) - 1 else ""))
        yield ("final", resp)


@pytest.fixture
def patched(monkeypatch):
    monkeypatch.setattr(orch, "ConnectorSessionPool", FakePool)
    monkeypatch.setattr(orch, "LlmChat", FakeChat)
    return FakePool, FakeChat


async def _connect(user_id, *cids):
    for c in cids:
        await mcp_connections_col.insert_one({"user_id": user_id, "connector_id": c, "enabled": True})


async def test_plan_steps_failure_and_final_answer(patched):
    pool, chat = patched
    await _connect("u1", "slack", "github")
    pool.results = {
        "github.list_issues": {"result": "- #1 [open] Bug\n- #2 [open] Crash"},
        "slack.post_message": {"error": "Slack returned HTTP 403: missing_scope"},
    }
    chat.script = [
        SimpleNamespace(stop_reason="tool_use", content=[
            _text("1. Find open issues\n2. Post them to Slack"),
            _tool("a", "github__list_issues", repo="o/r"),
        ]),
        SimpleNamespace(stop_reason="tool_use", content=[_tool("b", "slack__post_message", channel="#g", text="hi")]),
        SimpleNamespace(stop_reason="end_turn", content=[_text("Found 2 issues; Slack post failed.")]),
    ]
    events = [e async for e in orch.stream_prompt_with_tools("u1", "c1", "go", [])]
    types = [e["type"] for e in events]
    assert types[0] == "meta" and types[-1] == "done"

    plan = next(e for e in events if e["type"] == "plan")
    assert plan["items"] == ["Find open issues", "Post them to Slack"]

    gh = [e["status"] for e in events if e["type"] == "step" and e["id"] == "s1"]
    assert gh == ["pending", "running", "done"]
    done = [e for e in events if e["type"] == "step" and e["id"] == "s1"][-1]
    assert done["summary"].startswith("2 items")
    assert done["args_readable"] == [{"label": "Repo", "value": "o/r"}]

    slack = [e for e in events if e["type"] == "step" and e["id"] == "s2"][-1]
    assert slack["status"] == "failed" and slack["retryable"]
    assert "permission" in slack["friendly_error"]
    assert events[-1]["content"].startswith("Found 2 issues")


async def test_run_prompt_collects_steps(patched):
    pool, chat = patched
    await _connect("u2", "linear")
    pool.results = {"linear.t": {"result": "ok"}}
    chat.script = [
        SimpleNamespace(stop_reason="tool_use", content=[_tool("a", "linear__t")]),
        SimpleNamespace(stop_reason="end_turn", content=[_text("done")]),
    ]
    out = await orch.run_prompt("u2", "x")
    assert out["reply"] == "done"
    assert [s["status"] for s in out["steps"]] == ["done"]
    assert out["tool_calls"][0]["success"] is True


async def test_retry_step_reports_failure_friendly(patched):
    pool, _ = patched
    await _connect("u3", "slack")
    pool.results = {"slack.list_channels": {"error": "Tool call timed out after 45s"}}
    step = await orch.retry_step("u3", "slack", "list_channels", {})
    assert step["status"] == "failed"
    assert "respond in time" in step["friendly_error"]


async def test_retry_requires_connection(patched):
    with pytest.raises(ValueError):
        await orch.retry_step("nobody", "slack", "list_channels", {})


async def test_no_connectors_gives_friendly_message():
    events = [e async for e in orch.stream_prompt_with_tools("empty", "c", "hi", [])]
    assert "/connectors" in events[-1]["content"]


async def test_mention_restricts_tools_and_destructive_waits_for_confirm(patched):
    pool, chat = patched
    await _connect("u5", "slack", "gmail")
    pool.results = {"gmail.send_message": {"result": "sent"}}
    chat.script = [
        SimpleNamespace(stop_reason="tool_use", content=[_tool("a", "gmail__send_message", to="x@y.z")]),
        SimpleNamespace(stop_reason="end_turn", content=[_text("Waiting for your confirmation.")]),
    ]
    events = [e async for e in orch.stream_prompt_with_tools("u5", "c", "@Gmail send", [], mentions=["gmail", "github"])]
    steps = [e for e in events if e["type"] == "step"]
    assert steps[0]["status"] == "needs_connect" and steps[0]["connector_id"] == "github"
    last = [e for e in steps if e["connector_id"] == "gmail"][-1]
    assert last["status"] == "awaiting_confirm"
    assert orch.needs_confirmation("delete_event") and not orch.needs_confirmation("list_events")


async def test_final_answer_streams_as_deltas_without_a_duplicate(patched):
    pool, chat = patched
    await _connect("s1", "linear")
    pool.results = {"linear.t": {"result": "ok"}}
    chat.script = [
        SimpleNamespace(stop_reason="end_turn", content=[_text("You have two open issues")]),
    ]
    events = [e async for e in orch.stream_prompt_with_tools("s1", "c", "go", [])]
    deltas = [e["content"] for e in events if e["type"] == "delta"]
    assert len(deltas) > 1                                   # arrived in pieces
    assert "".join(deltas) == "You have two open issues"     # and not sent a second time at the end
    assert events[-1]["type"] == "done" and events[-1]["content"] == "You have two open issues"


async def test_plan_text_is_reset_when_the_turn_ends_in_tool_calls(patched):
    pool, chat = patched
    await _connect("s2", "linear")
    pool.results = {"linear.t": {"result": "ok"}}
    chat.script = [
        SimpleNamespace(stop_reason="tool_use", content=[_text("1. Look it up"), _tool("a", "linear__t")]),
        SimpleNamespace(stop_reason="end_turn", content=[_text("Done.")]),
    ]
    events = [e async for e in orch.stream_prompt_with_tools("s2", "c", "go", [])]
    types = [e["type"] for e in events]
    # The plan was streamed live as text; once tools follow, the client is told to clear it
    # and the text moves into the timeline's plan.
    assert types.index("reset") > types.index("delta")
    assert types.index("reset") < types.index("plan")
    assert events[-1]["content"] == "Done."


async def test_picker_model_is_used_for_workspace_runs(patched):
    pool, chat = patched
    await _connect("m1", "linear")
    chat.script = [SimpleNamespace(stop_reason="end_turn", content=[_text("hi")])]
    events = [e async for e in orch.stream_prompt_with_tools("m1", "c", "go", [], model="claude-haiku-5-5")]
    assert FakeChat.last_model == ("anthropic", "claude-haiku-5-5")
    assert next(e for e in events if e["type"] == "meta")["model"] == "claude-haiku-5-5"


async def test_non_claude_pick_falls_back_to_default_with_a_notice(patched):
    pool, chat = patched
    await _connect("m2", "linear")
    chat.script = [SimpleNamespace(stop_reason="end_turn", content=[_text("hi")])]
    events = [e async for e in orch.stream_prompt_with_tools("m2", "c", "go", [], model="gpt-5.4")]
    assert FakeChat.last_model == ("anthropic", orch.DEFAULT_TOOL_MODEL)
    assert next(e for e in events if e["type"] == "meta")["model"] == orch.DEFAULT_TOOL_MODEL
    warn = next(e for e in events if e["type"] == "warn")
    assert "Claude" in warn["message"]


@pytest.mark.parametrize("picked, expected_model, warns", [
    (None, "claude-sonnet-5", False),
    ("iema", "claude-sonnet-5", False),              # auto-routing has no single provider
    ("claude-opus-5-5", "claude-opus-5-5", False),
    ("gemini-2.5-pro", "claude-sonnet-5", True),
    ("not-a-model", "claude-sonnet-5", False),
])
def test_resolve_tool_model(picked, expected_model, warns):
    model, warning = orch.resolve_tool_model(picked)
    assert model == expected_model
    assert bool(warning) is warns


# ---- ask_user: the model asks the user to pick, instead of guessing --------

def _ask(id_="q1", **inp):
    return SimpleNamespace(type="tool_use", id=id_, name="ask_user", input=inp)


CHANNEL_Q = {"questions": [{"question": "Which channel?", "options": ["#general", "#dev", "#random"]}]}


async def test_ask_user_tool_is_offered_next_to_the_connector_tools(patched):
    pool, chat = patched
    await _connect("q0", "linear")
    chat.script = [SimpleNamespace(stop_reason="end_turn", content=[_text("hi")])]
    _ = [e async for e in orch.stream_prompt_with_tools("q0", "c", "go", [])]
    names = [t["name"] for t in FakeChat.last_tools]
    assert "ask_user" in names and "linear__t" in names
    assert "ask_user" in orch._build_system_prompt(["linear"], ["Linear"], [])


async def test_ask_user_ends_the_turn_with_a_question_and_runs_no_tools(patched):
    pool, chat = patched
    await _connect("q1", "slack")
    pool.results = {}   # any real tool call would KeyError
    chat.script = [SimpleNamespace(stop_reason="tool_use", content=[
        _text("I found three channels."), _ask(**CHANNEL_Q), _tool("x", "slack__post_message", text="hi"),
    ])]
    events = [e async for e in orch.stream_prompt_with_tools("q1", "c", "post hi", [])]

    q = next(e for e in events if e["type"] == "question")
    assert q["id"] == "q1"
    assert q["questions"] == [{"question": "Which channel?", "options": ["#general", "#dev", "#random"], "multi_select": False}]
    assert not [e for e in events if e["type"] == "step"]            # nothing ran, not even the sibling call
    assert events[-1]["type"] == "done" and events[-1]["content"] == "I found three channels."
    assert "".join(e["content"] for e in events if e["type"] == "delta") == "I found three channels."


async def test_ask_user_without_lead_in_text_still_says_something(patched):
    pool, chat = patched
    await _connect("q2", "slack")
    chat.script = [SimpleNamespace(stop_reason="tool_use", content=[_ask(**CHANNEL_Q)])]
    events = [e async for e in orch.stream_prompt_with_tools("q2", "c", "go", [])]
    assert any(e["type"] == "question" for e in events)
    assert events[-1]["content"].strip()


async def test_a_malformed_ask_user_is_sent_back_as_an_error_and_the_loop_continues(patched):
    pool, chat = patched
    await _connect("q3", "slack")
    chat.script = [
        SimpleNamespace(stop_reason="tool_use", content=[_ask(questions=[{"question": "Only one?", "options": ["a"]}])]),
        SimpleNamespace(stop_reason="end_turn", content=[_text("Never mind, done.")]),
    ]
    events = [e async for e in orch.stream_prompt_with_tools("q3", "c", "go", [])]
    assert not any(e["type"] == "question" for e in events)
    assert events[-1]["content"] == "Never mind, done."
    results = [b for m in FakeChat.messages_ref if isinstance(m["content"], list)
               for b in m["content"] if isinstance(b, dict) and b.get("type") == "tool_result"]
    assert [(r["tool_use_id"], r["is_error"]) for r in results] == [("q1", True)]
    assert "2" in results[0]["content"]                # tells the model the rule (2 or more options)


@pytest.mark.parametrize("raw, expected", [
    # trims, de-duplicates, drops blanks, keeps order
    ({"questions": [{"question": "  Pick  ", "options": [" a ", "b", "a", "", "  "]}]},
     [{"question": "Pick", "options": ["a", "b"], "multi_select": False}]),
    # multi_select is honored
    ({"questions": [{"question": "Which?", "options": ["x", "y"], "multi_select": True}]},
     [{"question": "Which?", "options": ["x", "y"], "multi_select": True}]),
    # at most 3 questions and 6 options each; long text is clipped
    ({"questions": [{"question": "q%d" % i, "options": [str(n) for n in range(9)]} for i in range(5)]},
     [{"question": "q%d" % i, "options": [str(n) for n in range(6)], "multi_select": False} for i in range(3)]),
    # a question that ends up with fewer than 2 options is dropped; if none are left, nothing is asked
    ({"questions": [{"question": "Too few", "options": ["only"]}]}, None),
    ({"questions": []}, None),
    ({}, None),
    ({"questions": "not a list"}, None),
    ({"questions": [{"options": ["a", "b"]}]}, None),                 # no question text
    ({"questions": [{"question": "Q", "options": "a,b"}]}, None),     # options not a list
])
def test_normalize_questions(raw, expected):
    assert orch.normalize_questions(raw) == expected


def test_long_text_is_clipped():
    out = orch.normalize_questions({"questions": [{"question": "q" * 500, "options": ["o" * 300, "b"]}]})
    assert len(out[0]["question"]) <= 200 and len(out[0]["options"][0]) <= 80


async def test_custom_instructions_reach_the_model_on_the_connector_path(patched, monkeypatch):
    from services import custom_instructions as ci
    pool, chat = patched
    await _connect("ci1", "linear")
    seen = {}

    class Recording(FakeChat):
        async def create_with_tools(self, messages, tools, system=None):
            seen["system"] = system
            return await super().create_with_tools(messages, tools, system)

    async def saved(uid):
        return ci.instructions_block("Reply in Hindi.")
    monkeypatch.setattr(orch, "LlmChat", Recording)
    monkeypatch.setattr(orch, "instructions_block_for", saved)
    chat.script = [SimpleNamespace(stop_reason="end_turn", content=[_text("ok")])]
    [e async for e in orch.stream_prompt_with_tools("ci1", "c", "go", [])]
    assert "Reply in Hindi." in seen["system"]


async def test_connector_chat_still_works_if_instructions_cannot_be_read(patched, monkeypatch):
    pool, chat = patched
    await _connect("ci2", "linear")

    async def boom(uid):
        raise RuntimeError("db down")
    monkeypatch.setattr(orch, "instructions_block_for", boom)
    chat.script = [SimpleNamespace(stop_reason="end_turn", content=[_text("fine")])]
    events = [e async for e in orch.stream_prompt_with_tools("ci2", "c", "go", [])]
    assert events[-1]["type"] == "done" and events[-1]["content"] == "fine"
