"""Auto-titles for new conversations: a short model-written title replaces the placeholder
(the first 60 characters of the first message), but never a title the user chose."""
import pytest
from bson import ObjectId

from db import conversations_col
from services import chat_title

pytestmark = pytest.mark.anyio


@pytest.mark.parametrize("raw, expected", [
    ('"Plan a trip to Iceland"', "Plan a trip to Iceland"),
    ("Title: Fix login bug.", "Fix login bug"),
    ("  Budget review\\nsecond line  ", "Budget review"),
    ("", None),
    ("   ", None),
    ("x" * 200, "x" * 60),
])
def test_clean_title(raw, expected):
    raw = raw.replace("\\n", "\n")
    assert chat_title.clean_title(raw) == expected


async def _conv(title):
    res = await conversations_col.insert_one({"user_id": "u", "title": title})
    return str(res.inserted_id)


class FakeChat:
    reply = "Iceland trip plan"
    calls = 0

    def __init__(self, system_message=""):
        pass

    def with_model(self, *a, **k):
        return self

    async def send_message(self, msg):
        FakeChat.calls += 1
        return FakeChat.reply


@pytest.fixture
def fake_llm(monkeypatch):
    FakeChat.calls = 0
    FakeChat.reply = "Iceland trip plan"
    monkeypatch.setattr(chat_title, "LlmChat", FakeChat)
    return FakeChat


async def test_placeholder_title_is_replaced(fake_llm):
    first = "Plan a 5 day trip to Iceland in August with a small budget"
    cid = await _conv(first[:60])
    assert await chat_title.maybe_retitle(cid, first, "Sure, here is a plan...") == "Iceland trip plan"
    assert (await conversations_col.find_one({"_id": ObjectId(cid)}))["title"] == "Iceland trip plan"


async def test_a_title_the_user_chose_is_left_alone(fake_llm):
    cid = await _conv("My own name")
    assert await chat_title.maybe_retitle(cid, "something else entirely", "ok") is None
    assert fake_llm.calls == 0
    assert (await conversations_col.find_one({"_id": ObjectId(cid)}))["title"] == "My own name"


async def test_a_model_failure_keeps_the_placeholder_and_does_not_raise(fake_llm, monkeypatch):
    async def boom(self, msg):
        raise RuntimeError("provider down")

    monkeypatch.setattr(FakeChat, "send_message", boom)
    cid = await _conv("hello there")
    assert await chat_title.maybe_retitle(cid, "hello there", "hi") is None
    assert (await conversations_col.find_one({"_id": ObjectId(cid)}))["title"] == "hello there"


async def test_an_unusable_reply_keeps_the_placeholder(fake_llm):
    fake_llm.reply = "   "
    cid = await _conv("hello there")
    assert await chat_title.maybe_retitle(cid, "hello there", "hi") is None


async def test_a_bad_conversation_id_is_ignored(fake_llm):
    assert await chat_title.maybe_retitle("not-an-object-id", "hi", "hello") is None
    assert await chat_title.maybe_retitle(str(ObjectId()), "hi", "hello") is None
