"""Workspace orchestration over HTTP: /mcp/connectors listing, SSE plan/step
events from /chat/stream (with the orchestrator's pool + model faked), saved
timeline on the stored message, and /mcp/steps/retry."""
import json

import pytest

from db import messages_col, mcp_connections_col, wallets_col
from services.mcp import orchestrator_service as orch
from tests.unit.test_mcp_orchestrator import FakeChat, FakePool, _text, _tool
from types import SimpleNamespace

pytestmark = pytest.mark.integration


def test_connectors_list_is_friendly_when_unconfigured(client, auth_user):
    _, _, headers = auth_user
    r = client.get("/api/mcp/connectors", headers=headers)
    assert r.status_code == 200
    by_id = {c["id"]: c for c in r.json()}
    # Linear moved to OAuth when its client credentials were added; it still has its own tool server.
    assert by_id["linear"]["auth_type"] == "oauth2" and by_id["linear"]["mcp_status"] == "ready"
    assert by_id["telegram"]["auth_type"] == "api_key"
    assert by_id["slack"]["configured"] is False and by_id["slack"]["connected"] is False


def test_stream_emits_plan_and_steps_and_saves_timeline(client, auth_user, monkeypatch):
    user, _, headers = auth_user
    import asyncio
    asyncio.get_event_loop_policy().new_event_loop().run_until_complete(
        mcp_connections_col.insert_one({"user_id": user["id"], "connector_id": "linear", "enabled": True})
    )
    monkeypatch.setattr(orch, "ConnectorSessionPool", FakePool)
    monkeypatch.setattr(orch, "LlmChat", FakeChat)
    FakePool.results = {"linear.t": {"result": "- ENG-1 Fix\n- ENG-2 Ship"}}
    FakeChat.script = [
        SimpleNamespace(stop_reason="tool_use", content=[_text("1. List issues"), _tool("a", "linear__t")]),
        SimpleNamespace(stop_reason="end_turn", content=[_text("You have 2 issues.")]),
    ]
    r = client.post("/api/chat/stream", json={"content": "what's open?"}, headers=headers)
    assert r.status_code == 200, r.text
    events = []
    for chunk in r.text.split("\n\n"):
        if chunk.startswith("data:") and chunk[5:].strip().startswith("{"):
            events.append(json.loads(chunk[5:].strip()))
    types = [e["type"] for e in events]
    assert "plan" in types and "step" in types and "done" in types
    statuses = [e["status"] for e in events if e["type"] == "step"]
    assert statuses == ["pending", "running", "done"]

    conv_id = next(e["conversation_id"] for e in events if e["type"] == "conversation")
    detail = client.get(f"/api/chat/conversations/{conv_id}", headers=headers).json()
    asst = [m for m in detail["messages"] if m["role"] == "assistant"][0]
    assert asst["plan"]["items"] == ["List issues"]
    assert asst["steps"][0]["status"] == "done"


def test_retry_endpoint(client, auth_user, monkeypatch):
    user, _, headers = auth_user
    r = client.post("/api/mcp/steps/retry", json={"connector_id": "slack", "tool": "list_channels"}, headers=headers)
    assert r.status_code == 400


def test_mention_of_unconnected_connector_shows_connect_step(client, auth_user):
    _, _, headers = auth_user
    r = client.post("/api/chat/stream", json={"content": "@GitHub list my PRs", "mentions": ["github"]}, headers=headers)
    events = [json.loads(c[5:].strip()) for c in r.text.split("\n\n") if c.startswith("data:") and c[5:].strip().startswith("{")]
    step = next(e for e in events if e["type"] == "step")
    assert step["status"] == "needs_connect" and step["connector_id"] == "github"
    assert any(e["type"] == "done" for e in events)


def test_picked_model_reaches_the_workspace_run_and_the_answer_streams(client, auth_user, monkeypatch):
    user, _, headers = auth_user
    import asyncio
    asyncio.get_event_loop_policy().new_event_loop().run_until_complete(
        mcp_connections_col.insert_one({"user_id": user["id"], "connector_id": "linear", "enabled": True})
    )
    monkeypatch.setattr(orch, "ConnectorSessionPool", FakePool)
    monkeypatch.setattr(orch, "LlmChat", FakeChat)
    FakeChat.script = [SimpleNamespace(stop_reason="end_turn", content=[_text("Two issues are open")])]
    r = client.post("/api/chat/stream", json={"content": "what's open?", "model": "claude-haiku-5-5"}, headers=headers)
    assert r.status_code == 200, r.text
    events = [json.loads(c[5:].strip()) for c in r.text.split("\n\n")
              if c.startswith("data:") and c[5:].strip().startswith("{")]
    assert FakeChat.last_model == ("anthropic", "claude-haiku-5-5")
    assert next(e for e in events if e["type"] == "meta")["model"] == "claude-haiku-5-5"
    deltas = [e["content"] for e in events if e["type"] == "delta"]
    assert len(deltas) > 1 and "".join(deltas) == "Two issues are open"


def test_a_question_is_streamed_saved_and_remembered_for_the_next_turn(client, auth_user, monkeypatch):
    user, _, headers = auth_user
    import asyncio
    asyncio.get_event_loop_policy().new_event_loop().run_until_complete(
        mcp_connections_col.insert_one({"user_id": user["id"], "connector_id": "linear", "enabled": True})
    )
    monkeypatch.setattr(orch, "ConnectorSessionPool", FakePool)
    monkeypatch.setattr(orch, "LlmChat", FakeChat)

    def sse(r):
        return [json.loads(c[5:].strip()) for c in r.text.split("\n\n")
                if c.startswith("data:") and c[5:].strip().startswith("{")]

    ask = SimpleNamespace(type="tool_use", id="q1", name="ask_user", input={
        "questions": [{"question": "Which team?", "options": ["Web", "API"]}]})
    FakeChat.script = [SimpleNamespace(stop_reason="tool_use", content=[_text("Two teams match."), ask])]
    r = client.post("/api/chat/stream", json={"content": "file a ticket"}, headers=headers)
    events = sse(r)
    q = next(e for e in events if e["type"] == "question")
    assert q["questions"][0]["options"] == ["Web", "API"]

    conv_id = next(e["conversation_id"] for e in events if e["type"] == "conversation")
    detail = client.get(f"/api/chat/conversations/{conv_id}", headers=headers).json()
    asst = [m for m in detail["messages"] if m["role"] == "assistant"][0]
    assert asst["content"] == "Two teams match."
    assert asst["question"]["questions"][0]["question"] == "Which team?"

    # The user's pick arrives as an ordinary message; the model must still see what it had asked.
    FakeChat.script = [SimpleNamespace(stop_reason="end_turn", content=[_text("Filed it for Web.")])]
    r2 = client.post("/api/chat/stream", json={"content": "Which team?: Web", "conversation_id": conv_id}, headers=headers)
    assert r2.status_code == 200, r2.text
    assistant_turns = [m["content"] for m in FakeChat.last_messages if m["role"] == "assistant"]
    assert any("Which team?" in c and "Web" in c and "API" in c for c in assistant_turns)


# ---- thumbs feedback on assistant replies ----------------------------------

def _make_message(user_id, role="assistant", **extra):
    import asyncio
    from db import messages_col
    doc = {"conversation_id": "c1", "user_id": user_id, "role": role, "content": "hi", "created_at": "2026-01-01T00:00:00+00:00", **extra}
    res = asyncio.get_event_loop_policy().new_event_loop().run_until_complete(messages_col.insert_one(doc))
    return str(res.inserted_id)


def test_feedback_can_be_set_changed_and_cleared(client, auth_user):
    user, _, headers = auth_user
    mid = _make_message(user["id"])
    url = f"/api/chat/messages/{mid}/feedback"

    assert client.post(url, json={"value": "up"}, headers=headers).json() == {"feedback": "up"}
    assert client.post(url, json={"value": "down"}, headers=headers).json() == {"feedback": "down"}
    assert client.post(url, json={"value": None}, headers=headers).json() == {"feedback": None}


def test_feedback_is_returned_with_the_conversation(client, auth_user):
    import asyncio
    from db import conversations_col
    user, _, headers = auth_user
    conv = asyncio.get_event_loop_policy().new_event_loop().run_until_complete(
        conversations_col.insert_one({"user_id": user["id"], "title": "t", "created_at": "2026-01-01T00:00:00+00:00", "updated_at": "2026-01-01T00:00:00+00:00"}))
    cid = str(conv.inserted_id)
    mid = _make_message(user["id"], conversation_id=cid)
    client.post(f"/api/chat/messages/{mid}/feedback", json={"value": "down"}, headers=headers)
    msgs = client.get(f"/api/chat/conversations/{cid}", headers=headers).json()["messages"]
    assert [m.get("feedback") for m in msgs] == ["down"]


@pytest.mark.parametrize("body", [{"value": "sideways"}, {"value": 1}, {}])
def test_feedback_rejects_anything_but_up_down_or_null(client, auth_user, body):
    user, _, headers = auth_user
    mid = _make_message(user["id"])
    r = client.post(f"/api/chat/messages/{mid}/feedback", json=body, headers=headers)
    assert r.status_code == 422


def test_feedback_only_applies_to_assistant_replies(client, auth_user):
    user, _, headers = auth_user
    mid = _make_message(user["id"], role="user")
    assert client.post(f"/api/chat/messages/{mid}/feedback", json={"value": "up"}, headers=headers).status_code == 400


def test_feedback_cannot_touch_someone_elses_message_or_a_bad_id(client, auth_user):
    user, _, headers = auth_user
    theirs = _make_message("someone-else")
    assert client.post(f"/api/chat/messages/{theirs}/feedback", json={"value": "up"}, headers=headers).status_code == 404
    assert client.post("/api/chat/messages/not-an-id/feedback", json={"value": "up"}, headers=headers).status_code == 400
