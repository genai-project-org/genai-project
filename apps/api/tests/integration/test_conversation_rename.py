"""Renaming a chat."""
import pytest

pytestmark = pytest.mark.integration


def _new_chat(client, headers):
    r = client.post("/api/chat/conversations", headers=headers)
    assert r.status_code == 200, r.text
    return r.json()["id"]


def _title(client, headers, cid):
    return client.get(f"/api/chat/conversations/{cid}", headers=headers).json()["conversation"]["title"]


def test_a_chat_can_be_renamed(client, auth_user):
    _, _, headers = auth_user
    cid = _new_chat(client, headers)
    r = client.patch(f"/api/chat/conversations/{cid}", json={"title": "Quarterly plan"}, headers=headers)
    assert r.status_code == 200
    assert _title(client, headers, cid) == "Quarterly plan"


def test_surrounding_spaces_are_trimmed_and_inner_spacing_is_kept(client, auth_user):
    _, _, headers = auth_user
    cid = _new_chat(client, headers)
    client.patch(f"/api/chat/conversations/{cid}", json={"title": "   Q3   budget  "}, headers=headers)
    assert _title(client, headers, cid) == "Q3   budget"


@pytest.mark.parametrize("title", ["", "   ", "\n\t"])
def test_a_blank_title_is_refused_and_the_old_one_stays(client, auth_user, title):
    _, _, headers = auth_user
    cid = _new_chat(client, headers)
    client.patch(f"/api/chat/conversations/{cid}", json={"title": "Keep me"}, headers=headers)
    r = client.patch(f"/api/chat/conversations/{cid}", json={"title": title}, headers=headers)
    assert r.status_code == 422
    assert _title(client, headers, cid) == "Keep me"


def test_a_very_long_title_is_refused(client, auth_user):
    _, _, headers = auth_user
    cid = _new_chat(client, headers)
    assert client.patch(f"/api/chat/conversations/{cid}", json={"title": "x" * 121}, headers=headers).status_code == 422
    assert client.patch(f"/api/chat/conversations/{cid}", json={"title": "x" * 120}, headers=headers).status_code == 200


def test_you_cannot_rename_someone_elses_chat(client, auth_user, register_user):
    _, _, mine = auth_user
    cid = _new_chat(client, mine)
    _, _, theirs = register_user("other-renamer@example.com")
    assert client.patch(f"/api/chat/conversations/{cid}", json={"title": "Hijacked"}, headers=theirs).status_code == 404
    assert _title(client, mine, cid) != "Hijacked"


def test_renaming_needs_login_and_a_valid_id(client, auth_user):
    _, _, headers = auth_user
    cid = _new_chat(client, headers)
    assert client.patch(f"/api/chat/conversations/{cid}", json={"title": "x"}).status_code in (401, 403)
    assert client.patch("/api/chat/conversations/not-an-id", json={"title": "x"}, headers=headers).status_code == 400


def test_a_renamed_chat_keeps_its_name_when_the_first_reply_finishes(client, auth_user):
    import asyncio
    from services import chat_title
    _, _, headers = auth_user
    cid = _new_chat(client, headers)
    client.patch(f"/api/chat/conversations/{cid}", json={"title": "My own name"}, headers=headers)
    assert asyncio.run(chat_title.maybe_retitle(cid, "hello there", "Hi!")) is None
    assert _title(client, headers, cid) == "My own name"
