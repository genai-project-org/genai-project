"""Saving and using custom instructions through the API."""
import json
from types import SimpleNamespace

import pytest

from services import ai_service
from tests.unit.test_plain_chat_questions import FakeChat

pytestmark = pytest.mark.integration
URL = "/api/chat/instructions"


@pytest.fixture(autouse=True)
def fake_model(monkeypatch):
    FakeChat.script, FakeChat.calls = [], []
    monkeypatch.setattr(ai_service, "LlmChat", FakeChat)

    async def no_hint(_uid):
        return ""
    monkeypatch.setattr(ai_service, "_connector_hint_block", no_hint)
    FakeChat.script = [([], [SimpleNamespace(type="text", text="ok")]) for _ in range(4)]


def _chat(client, headers, text="hello"):
    r = client.post("/api/chat/stream", headers=headers, json={"content": text})
    assert r.status_code == 200, r.text


def test_there_are_none_until_you_save_some(client, auth_user):
    _, _, headers = auth_user
    r = client.get(URL, headers=headers)
    assert r.status_code == 200 and r.json() == {"text": "", "max_chars": 1500}


def test_saved_instructions_come_back(client, auth_user):
    _, _, headers = auth_user
    assert client.put(URL, json={"text": "Reply in short bullets."}, headers=headers).status_code == 200
    assert client.get(URL, headers=headers).json()["text"] == "Reply in short bullets."


def test_text_is_trimmed_and_empty_text_clears_them(client, auth_user):
    _, _, headers = auth_user
    client.put(URL, json={"text": "  Be brief.  "}, headers=headers)
    assert client.get(URL, headers=headers).json()["text"] == "Be brief."
    client.put(URL, json={"text": "   "}, headers=headers)
    assert client.get(URL, headers=headers).json()["text"] == ""


def test_the_length_limit_is_enforced(client, auth_user):
    _, _, headers = auth_user
    assert client.put(URL, json={"text": "x" * 1500}, headers=headers).status_code == 200
    assert client.put(URL, json={"text": "x" * 1501}, headers=headers).status_code == 422
    assert len(client.get(URL, headers=headers).json()["text"]) == 1500   # the refused one changed nothing


def test_instructions_are_private_to_each_user(client, auth_user, register_user):
    _, _, mine = auth_user
    client.put(URL, json={"text": "My secret style."}, headers=mine)
    _, _, other = register_user("someone-else-ci@example.com")
    assert client.get(URL, headers=other).json()["text"] == ""


def test_login_is_required(client):
    assert client.get(URL).status_code in (401, 403)
    assert client.put(URL, json={"text": "x"}).status_code in (401, 403)


def test_a_chat_reaches_the_model_with_the_instructions_then_without_after_clearing(client, auth_user):
    _, _, headers = auth_user
    client.put(URL, json={"text": "Always sign off with 'Cheers'."}, headers=headers)
    _chat(client, headers)
    assert "Always sign off with 'Cheers'." in FakeChat.calls[0]["system"]
    client.put(URL, json={"text": ""}, headers=headers)
    _chat(client, headers, "again")
    assert "Cheers" not in FakeChat.calls[1]["system"]
