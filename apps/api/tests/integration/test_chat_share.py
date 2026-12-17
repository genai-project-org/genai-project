"""Share links: a read-only public copy of a chat, as it was when the link was made or last updated."""
import asyncio

import pytest
from bson import ObjectId

from db import conversations_col, messages_col

pytestmark = pytest.mark.integration


def _new_chat(client, headers):
    return client.post("/api/chat/conversations", headers=headers).json()["id"]


def _add(cid, uid, rows):
    """rows: (role, content, minute, extra) — fixed timestamps so 'before / after sharing' is exact."""
    async def go():
        for role, content, minute, extra in rows:
            await messages_col.insert_one({
                "conversation_id": cid, "user_id": uid, "role": role, "content": content,
                "created_at": f"2026-01-01T10:{minute:02d}:00+00:00", "credits_used": 3, "model": "claude-x",
                "tokens_in": 5, "tokens_out": 7, "flagged": True, "feedback": "up", **extra,
            })
    asyncio.run(go())


def _share(client, headers, cid):
    return client.post(f"/api/chat/conversations/{cid}/share", headers=headers)


def _public(client, token):
    return client.get(f"/api/shared/{token}")


@pytest.fixture
def chat(client, auth_user):
    user, _, headers = auth_user
    cid = _new_chat(client, headers)
    _add(cid, user["id"], [("user", "What is 2+2?", 1, {}), ("assistant", "It is **4**.", 2, {})])
    return cid, user["id"], headers


# ---- the owner's side -----------------------------------------------------------------------------

def test_a_chat_is_not_shared_until_you_make_a_link(client, chat):
    cid, _, headers = chat
    r = client.get(f"/api/chat/conversations/{cid}/share", headers=headers)
    assert r.status_code == 200 and r.json() == {"shared": False}


def test_making_a_link_returns_a_path_you_can_give_out(client, chat):
    cid, _, headers = chat
    r = _share(client, headers, cid)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["shared"] is True and len(body["token"]) >= 16
    assert body["path"] == f"/s/{body['token']}" and body["shared_at"]
    assert client.get(f"/api/chat/conversations/{cid}/share", headers=headers).json()["token"] == body["token"]


def test_an_empty_chat_cannot_be_shared(client, auth_user):
    _, _, headers = auth_user
    cid = _new_chat(client, headers)
    r = _share(client, headers, cid)
    assert r.status_code == 400 and "nothing" in r.json()["detail"].lower()


def test_making_the_link_again_keeps_the_same_address(client, chat):
    cid, _, headers = chat
    first = _share(client, headers, cid).json()["token"]
    assert _share(client, headers, cid).json()["token"] == first


def test_stopping_sharing_kills_the_link(client, chat):
    cid, _, headers = chat
    token = _share(client, headers, cid).json()["token"]
    assert _public(client, token).status_code == 200
    assert client.delete(f"/api/chat/conversations/{cid}/share", headers=headers).json() == {"shared": False}
    assert _public(client, token).status_code == 404
    assert client.get(f"/api/chat/conversations/{cid}/share", headers=headers).json() == {"shared": False}


def test_a_new_link_after_stopping_is_a_different_address(client, chat):
    cid, _, headers = chat
    old = _share(client, headers, cid).json()["token"]
    client.delete(f"/api/chat/conversations/{cid}/share", headers=headers)
    new = _share(client, headers, cid).json()["token"]
    assert new != old and _public(client, old).status_code == 404 and _public(client, new).status_code == 200


def test_deleting_the_chat_removes_the_link(client, chat):
    cid, _, headers = chat
    token = _share(client, headers, cid).json()["token"]
    client.delete(f"/api/chat/conversations/{cid}", headers=headers)
    assert _public(client, token).status_code == 404


def test_you_cannot_touch_the_sharing_of_someone_elses_chat(client, chat, register_user):
    cid, _, mine = chat
    token = _share(client, mine, cid).json()["token"]
    _, _, theirs = register_user("share-intruder@example.com")
    assert _share(client, theirs, cid).status_code == 404
    assert client.get(f"/api/chat/conversations/{cid}/share", headers=theirs).status_code == 404
    assert client.delete(f"/api/chat/conversations/{cid}/share", headers=theirs).status_code == 404
    assert _public(client, token).status_code == 200   # still shared by its owner


def test_the_owner_endpoints_need_login_and_a_real_id(client, chat):
    cid, _, headers = chat
    assert client.post(f"/api/chat/conversations/{cid}/share").status_code in (401, 403)
    assert client.post("/api/chat/conversations/not-an-id/share", headers=headers).status_code == 404


# ---- the public side ------------------------------------------------------------------------------

def test_anyone_with_the_link_can_read_without_logging_in(client, chat):
    cid, _, headers = chat
    token = _share(client, headers, cid).json()["token"]
    r = _public(client, token)
    assert r.status_code == 200
    body = r.json()
    assert [(m["role"], m["content"]) for m in body["messages"]] == [("user", "What is 2+2?"), ("assistant", "It is **4**.")]
    assert body["title"] and body["shared_at"]


def test_only_the_conversation_itself_is_exposed_nothing_private(client, chat):
    cid, uid, headers = chat
    token = _share(client, headers, cid).json()["token"]
    body = _public(client, token).json()
    assert set(body) == {"title", "shared_at", "messages"}
    for m in body["messages"]:
        assert set(m) == {"role", "content", "created_at", "attachments"}
    text = _public(client, token).text
    for secret in (uid, cid, "claude-x", "credits", "tokens_in", "feedback", "flagged", "user_id", "dev.tester", "Test User"):
        assert secret not in text


def test_messages_after_sharing_stay_private_until_you_update_the_link(client, chat, monkeypatch):
    from routers import chat_routes
    cid, uid, headers = chat
    clock = {"now": "2026-01-01T10:30:00+00:00"}
    monkeypatch.setattr(chat_routes, "now_iso", lambda: clock["now"])
    token = _share(client, headers, cid).json()["token"]
    _add(cid, uid, [("user", "A follow-up I did not share", 45, {})])   # written after the link was made
    contents = [m["content"] for m in _public(client, token).json()["messages"]]
    assert "A follow-up I did not share" not in contents
    clock["now"] = "2026-01-01T11:00:00+00:00"
    updated = _share(client, headers, cid).json()   # update the link: same address, newer snapshot
    assert updated["token"] == token and updated["shared_at"] == clock["now"]
    contents = [m["content"] for m in _public(client, token).json()["messages"]]
    assert "A follow-up I did not share" in contents


def test_attachments_show_only_a_name_never_a_url_or_id(client, auth_user):
    user, _, headers = auth_user
    cid = _new_chat(client, headers)
    _add(cid, user["id"], [
        ("user", "see files", 1, {"attachments": [
            {"kind": "document", "doc_id": "SECRETDOC", "filename": "plan.pdf", "content_type": "application/pdf"},
            {"url": "https://bucket.example/private?sig=SECRETSIG", "key": "SECRETKEY", "filename": "pic.png", "content_type": "image/png"},
        ]}),
        ("assistant", "ok", 2, {}),
    ])
    token = _share(client, headers, cid).json()["token"]
    r = _public(client, token)
    msg = r.json()["messages"][0]
    assert msg["attachments"] == [{"name": "plan.pdf", "kind": "document"}, {"name": "pic.png", "kind": "image"}]
    for secret in ("SECRETDOC", "SECRETSIG", "SECRETKEY", "bucket.example"):
        assert secret not in r.text


def test_option_cards_and_tool_timelines_are_not_exposed(client, auth_user):
    user, _, headers = auth_user
    cid = _new_chat(client, headers)
    _add(cid, user["id"], [
        ("user", "plan it", 1, {}),
        ("assistant", "Which one?", 2, {"question": {"questions": [{"question": "Q", "options": ["a", "b"]}]},
                                         "plan": {"items": ["secret step"]}, "steps": [{"args": {"token": "SECRETARG"}}]}),
    ])
    token = _share(client, headers, cid).json()["token"]
    r = _public(client, token)
    assert "SECRETARG" not in r.text and "secret step" not in r.text
    assert r.json()["messages"][1]["content"] == "Which one?"


def test_system_messages_are_never_shown(client, auth_user):
    user, _, headers = auth_user
    cid = _new_chat(client, headers)
    _add(cid, user["id"], [("system", "internal rules", 1, {}), ("user", "hi", 2, {}), ("assistant", "hello", 3, {})])
    token = _share(client, headers, cid).json()["token"]
    assert [m["role"] for m in _public(client, token).json()["messages"]] == ["user", "assistant"]


@pytest.mark.parametrize("token", ["nope", "x" * 22, "../../etc/passwd", "a" * 200, "%00", "short"])
def test_unknown_or_odd_tokens_are_a_plain_404(client, token):
    assert _public(client, token).status_code == 404


def test_public_pages_are_not_cached_or_indexed(client, chat):
    cid, _, headers = chat
    token = _share(client, headers, cid).json()["token"]
    r = _public(client, token)
    assert "no-store" in r.headers["cache-control"]
    assert "noindex" in r.headers["x-robots-tag"]


def test_the_conversation_list_still_works_for_a_shared_chat(client, chat):
    cid, _, headers = chat
    _share(client, headers, cid)
    items = client.get("/api/chat/conversations", headers=headers).json()["items"]
    assert any(i["id"] == cid for i in items)
