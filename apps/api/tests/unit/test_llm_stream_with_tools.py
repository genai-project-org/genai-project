"""LlmChat.stream_with_tools: text arrives as ("delta", str) pieces and the turn ends with
("final", message) so the orchestrator can stream answers yet keep the tool_use blocks."""
from types import SimpleNamespace

import pytest

from services import llm_client

pytestmark = pytest.mark.anyio


class _FakeStream:
    def __init__(self, pieces, final, fail_after=None):
        self._pieces, self._final, self._fail_after = pieces, final, fail_after

    async def __aenter__(self):
        return self

    async def __aexit__(self, *a):
        return False

    @property
    def text_stream(self):
        async def gen():
            for i, p in enumerate(self._pieces):
                if self._fail_after is not None and i == self._fail_after:
                    raise RuntimeError("stream broke")
                yield p
        return gen()

    async def get_final_message(self):
        return self._final


def _fake_client(stream):
    return lambda api_key=None: SimpleNamespace(messages=SimpleNamespace(stream=lambda **kw: stream))


async def _collect(chat):
    return [x async for x in chat.stream_with_tools([{"role": "user", "content": "hi"}], [])]


async def test_yields_text_pieces_then_the_final_message(monkeypatch):
    final = SimpleNamespace(stop_reason="end_turn", content=[SimpleNamespace(type="text", text="Hello world")])
    monkeypatch.setattr(llm_client, "AsyncAnthropic", _fake_client(_FakeStream(["Hello ", "world"], final)))
    monkeypatch.setattr(llm_client, "_require_key", lambda p: "k")
    out = await _collect(llm_client.LlmChat().with_model("anthropic", "claude-sonnet-5"))
    assert out == [("delta", "Hello "), ("delta", "world"), ("final", final)]


async def test_failure_before_any_text_falls_back_to_a_single_call(monkeypatch):
    fallback = SimpleNamespace(stop_reason="end_turn", content=[SimpleNamespace(type="text", text="ok")])
    monkeypatch.setattr(llm_client, "AsyncAnthropic", _fake_client(_FakeStream(["x"], None, fail_after=0)))
    monkeypatch.setattr(llm_client, "_require_key", lambda p: "k")

    async def fake_create(self, messages, tools, system=None, max_tokens=None):
        return fallback

    monkeypatch.setattr(llm_client.LlmChat, "create_with_tools", fake_create)
    out = await _collect(llm_client.LlmChat().with_model("anthropic", "claude-sonnet-5"))
    assert out == [("final", fallback)]


async def test_failure_after_text_has_been_sent_is_raised(monkeypatch):
    monkeypatch.setattr(llm_client, "AsyncAnthropic", _fake_client(_FakeStream(["a", "b"], None, fail_after=1)))
    monkeypatch.setattr(llm_client, "_require_key", lambda p: "k")
    chat = llm_client.LlmChat().with_model("anthropic", "claude-sonnet-5")
    with pytest.raises(RuntimeError):
        await _collect(chat)


async def test_non_anthropic_provider_uses_the_single_call(monkeypatch):
    resp = SimpleNamespace(stop_reason="end_turn", content=[])

    async def fake_create(self, messages, tools, system=None, max_tokens=None):
        return resp

    monkeypatch.setattr(llm_client.LlmChat, "create_with_tools", fake_create)
    out = await _collect(llm_client.LlmChat().with_model("openai", "gpt-5"))
    assert out == [("final", resp)]
