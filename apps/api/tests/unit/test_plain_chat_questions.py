"""Plain (no connector) chats on a Claude model can ask the user to choose when a request is vague."""
from types import SimpleNamespace

import pytest

from services import ai_service
from services.ask_user import ASK_USER_TOOL_NAME

pytestmark = pytest.mark.anyio


def _text(t):
    return SimpleNamespace(type="text", text=t)


def _ask(**inp):
    return SimpleNamespace(type="tool_use", id="q1", name=ASK_USER_TOOL_NAME, input=inp)


GOOD = {"questions": [{"question": "Who is it for?", "options": ["Beginners", "Experts"]}]}


class FakeChat:
    script = []          # list of (deltas, final_content) per call
    calls = []
    last_system = None

    def __init__(self, *a, **kw):
        self.system = kw.get("system_message")

    def with_model(self, provider, model, max_tokens=None):
        self.provider, self.model = provider, model
        return self

    async def stream_with_tools(self, messages, tools, system=None, max_tokens=None):
        FakeChat.calls.append({"messages": messages, "tools": tools, "system": system or self.system})
        deltas, content = FakeChat.script.pop(0)
        for d in deltas:
            yield ("delta", d)
        yield ("final", SimpleNamespace(content=content, stop_reason="end_turn"))


@pytest.fixture(autouse=True)
def fake(monkeypatch):
    FakeChat.script, FakeChat.calls = [], []
    monkeypatch.setattr(ai_service, "LlmChat", FakeChat)

    async def no_hint(_uid):
        return ""
    monkeypatch.setattr(ai_service, "_connector_hint_block", no_hint)


async def _run(model="claude-sonnet-5", **kw):
    return [e async for e in ai_service.stream_ai_response("c1", "make me a plan", [], model, user_id="u1", **kw)]


async def test_a_vague_request_streams_a_lead_in_then_a_question():
    FakeChat.script = [(["I need a bit more."], [_text("I need a bit more."), _ask(**GOOD)])]
    events = await _run()
    q = next(e for e in events if e["type"] == "question")
    assert q["questions"] == [{"question": "Who is it for?", "options": ["Beginners", "Experts"], "multi_select": False}]
    assert q["id"] == "q1"
    assert "".join(e["content"] for e in events if e["type"] == "delta") == "I need a bit more."
    assert events[-1] == {"type": "done", "content": "I need a bit more.", "provider": "anthropic", "model": "claude-sonnet-5"}


async def test_a_question_without_lead_in_text_still_says_something():
    FakeChat.script = [([], [_ask(**GOOD)])]
    events = await _run()
    assert any(e["type"] == "question" for e in events)
    assert events[-1]["content"].strip()
    assert "".join(e["content"] for e in events if e["type"] == "delta") == events[-1]["content"]


async def test_a_clear_request_is_just_answered():
    FakeChat.script = [(["Sure, ", "here you go."], [_text("Sure, here you go.")])]
    events = await _run()
    assert not any(e["type"] == "question" for e in events)
    assert events[-1]["content"] == "Sure, here you go."


async def test_a_malformed_ask_is_ignored_and_the_text_is_kept():
    FakeChat.script = [(["Here is a draft."], [_text("Here is a draft."), _ask(questions=[{"question": "x", "options": ["a"]}])])]
    events = await _run()
    assert not any(e["type"] == "question" for e in events)
    assert events[-1]["content"] == "Here is a draft."


async def test_a_malformed_ask_with_no_text_gives_a_plain_fallback_not_a_blank_reply():
    FakeChat.script = [([], [_ask(questions=[])])]
    events = await _run()
    assert events[-1]["type"] == "done" and events[-1]["content"].strip()


async def test_the_model_is_given_the_ask_tool_and_the_rule_only_for_claude():
    FakeChat.script = [([], [_text("ok")])]
    await _run()
    call = FakeChat.calls[0]
    assert [t["name"] for t in call["tools"]] == [ASK_USER_TOOL_NAME]
    assert "ask_user" in call["system"]


async def test_history_including_an_earlier_question_reaches_the_model():
    FakeChat.script = [([], [_text("Great, here's a beginner plan.")])]
    history = [{"role": "assistant", "content": "I need more.\n\n[I asked the user to choose:]\n- Who is it for? (options: Beginners, Experts)"}]
    events = [e async for e in ai_service.stream_ai_response("c1", "Who is it for?: Beginners", history, "claude-sonnet-5", user_id="u1")]
    sent = FakeChat.calls[0]["messages"][0]["content"]
    assert "Who is it for?" in sent and "Beginners" in sent
    assert events[-1]["content"].startswith("Great")


async def test_images_keep_using_the_original_path(monkeypatch):
    """Image attachments aren't supported by the tool call path, so they bypass it entirely."""
    async def fake_b64(url):
        return "AAAA"
    monkeypatch.setattr(ai_service, "_url_to_base64", fake_b64)
    used = {}

    class Plain(FakeChat):
        async def stream_message(self, msg):
            used["plain"] = True
            yield ai_service.TextDelta(content="a picture")
            yield ai_service.StreamDone()
    monkeypatch.setattr(ai_service, "LlmChat", Plain)
    events = await _run(attachments=[{"url": "http://x/y.png", "content_type": "image/png"}])
    assert used.get("plain") and events[-1]["content"] == "a picture"
    assert not any(e["type"] == "question" for e in events)
