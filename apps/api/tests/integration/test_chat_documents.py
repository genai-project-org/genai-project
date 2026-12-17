"""PDF / text attachments: upload extracts the text, and the model sees it on every later turn."""
import json
from types import SimpleNamespace

import pytest

from services import ai_service
from tests.unit.test_plain_chat_questions import FakeChat

pytestmark = pytest.mark.integration


def _upload(client, headers, name="notes.txt", data=b"The launch code is PINEAPPLE.", ctype="text/plain"):
    return client.post("/api/uploads/document", files={"file": (name, data, ctype)}, headers=headers)


def _attach(r):
    d = r.json()
    return {"kind": "document", "doc_id": d["doc_id"], "filename": d["filename"], "content_type": d["content_type"]}


def _chat(client, headers, content, attachments=None, conversation_id=None):
    r = client.post("/api/chat/stream", headers=headers, json={
        "content": content, "attachments": attachments or [], "conversation_id": conversation_id})
    assert r.status_code == 200, r.text
    events = [json.loads(c[5:].strip()) for c in r.text.split("\n\n") if c.startswith("data:") and c[5:].strip().startswith("{")]
    return events, next(e["conversation_id"] for e in events if e["type"] == "conversation")


@pytest.fixture(autouse=True)
def fake_model(monkeypatch):
    FakeChat.script, FakeChat.calls = [], []
    monkeypatch.setattr(ai_service, "LlmChat", FakeChat)

    async def no_hint(_uid):
        return ""
    monkeypatch.setattr(ai_service, "_connector_hint_block", no_hint)
    FakeChat.script = [([], [SimpleNamespace(type="text", text="ok")]) for _ in range(6)]


def test_upload_returns_a_reference_and_a_preview(client, auth_user):
    _, _, headers = auth_user
    r = _upload(client, headers)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["filename"] == "notes.txt" and body["kind"] == "document" and body["chars"] == 29
    assert body["truncated"] is False and body["doc_id"]
    assert body["preview"] == "The launch code is PINEAPPLE."


def test_upload_includes_a_short_preview_but_never_the_whole_file(client, auth_user):
    _, _, headers = auth_user
    long_text = ("First line of the file\n" + "x" * 5000).encode()
    body = _upload(client, headers, "long.txt", long_text).json()
    assert body["preview"].startswith("First line of the file")
    assert len(body["preview"]) <= 300 and body["chars"] > 5000


def test_upload_needs_login(client):
    assert client.post("/api/uploads/document", files={"file": ("a.txt", b"x", "text/plain")}).status_code in (401, 403)


@pytest.mark.parametrize("name, data, ctype, fragment", [
    ("pic.png", b"\x89PNG", "image/png", "Unsupported"),
    ("empty.txt", b"  ", "text/plain", "empty"),
    ("bin.txt", b"a\x00b" * 50, "text/plain", "binary"),
    ("bad.pdf", b"not a pdf", "application/pdf", "PDF"),
])
def test_unusable_files_are_rejected_with_a_reason(client, auth_user, name, data, ctype, fragment):
    _, _, headers = auth_user
    r = _upload(client, headers, name, data, ctype)
    assert r.status_code == 400 and fragment in r.json()["detail"]


def test_oversize_upload_is_rejected(client, auth_user):
    _, _, headers = auth_user
    r = _upload(client, headers, "big.txt", b"a" * (8 * 1024 * 1024 + 1))
    assert r.status_code == 400 and "large" in r.json()["detail"].lower()


def test_the_model_sees_the_document_but_the_saved_message_stays_clean(client, auth_user):
    _, _, headers = auth_user
    att = _attach(_upload(client, headers))
    _, conv_id = _chat(client, headers, "What is the launch code?", [att])

    sent = FakeChat.calls[0]["messages"][0]["content"]
    assert "PINEAPPLE" in sent and 'name="notes.txt"' in sent and "What is the launch code?" in sent

    detail = client.get(f"/api/chat/conversations/{conv_id}", headers=headers).json()
    user_msg = [m for m in detail["messages"] if m["role"] == "user"][0]
    assert user_msg["content"] == "What is the launch code?"
    assert user_msg["attachments"][0]["doc_id"] == att["doc_id"]


def test_later_turns_still_see_the_document_without_reattaching(client, auth_user):
    _, _, headers = auth_user
    att = _attach(_upload(client, headers))
    _, conv_id = _chat(client, headers, "Read this", [att])
    _chat(client, headers, "And what did it say again?", conversation_id=conv_id)
    assert "PINEAPPLE" in FakeChat.calls[1]["messages"][0]["content"]


def test_a_document_from_another_user_is_ignored(client, auth_user, register_user):
    _, _, headers = auth_user
    _, _, other_headers = register_user()
    theirs = _attach(_upload(client, other_headers, data=b"SECRET OF SOMEONE ELSE"))
    _chat(client, headers, "Summarise it", [theirs])
    assert "SECRET OF SOMEONE ELSE" not in FakeChat.calls[0]["messages"][0]["content"]


def test_a_made_up_document_id_is_ignored_not_an_error(client, auth_user):
    _, _, headers = auth_user
    events, _ = _chat(client, headers, "hi", [{"kind": "document", "doc_id": "000000000000000000000000", "filename": "x.txt"}])
    assert events[-1]["type"] in ("saved", "done")
    _chat(client, headers, "hi again", [{"kind": "document", "doc_id": "not-an-id", "filename": "x.txt"}])


def test_a_pdf_round_trips(client, auth_user):
    from fpdf import FPDF
    pdf = FPDF(); pdf.add_page(); pdf.set_font("Helvetica", size=12); pdf.multi_cell(0, 8, "Invoice total is 4242 rupees")
    _, _, headers = auth_user
    att = _attach(_upload(client, headers, "invoice.pdf", bytes(pdf.output()), "application/pdf"))
    _chat(client, headers, "What is the total?", [att])
    assert "4242" in FakeChat.calls[0]["messages"][0]["content"]


def _office_zip(files):
    import io, zipfile
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for n, d in files.items():
            z.writestr(n, d)
    return buf.getvalue()


def test_a_word_file_round_trips_through_upload_and_chat(client, auth_user):
    W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
    docx = _office_zip({"word/document.xml": f'<w:document xmlns:w="{W}"><w:body><w:p><w:r><w:t>Renewal date is 9 June</w:t></w:r></w:p></w:body></w:document>'})
    _, _, headers = auth_user
    r = _upload(client, headers, "contract.docx", docx, "application/octet-stream")
    assert r.status_code == 200, r.text
    _chat(client, headers, "When does it renew?", [_attach(r)])
    assert "Renewal date is 9 June" in FakeChat.calls[0]["messages"][0]["content"]


def test_an_excel_file_round_trips(client, auth_user):
    import io
    from openpyxl import Workbook
    wb = Workbook(); ws = wb.active; ws.title = "Stock"; ws.append(["Item", "Qty"]); ws.append(["Pens", 40])
    out = io.BytesIO(); wb.save(out)
    _, _, headers = auth_user
    r = _upload(client, headers, "stock.xlsx", out.getvalue(), "application/octet-stream")
    assert r.status_code == 200, r.text
    _chat(client, headers, "How many pens?", [_attach(r)])
    sent = FakeChat.calls[0]["messages"][0]["content"]
    assert "Sheet: Stock" in sent and "Pens\t40" in sent


def test_an_old_word_file_is_refused_with_advice(client, auth_user):
    _, _, headers = auth_user
    r = _upload(client, headers, "old.doc", b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1 body", "application/msword")
    assert r.status_code == 400 and "older Office" in r.json()["detail"]


def _scanned_pdf():
    import io
    from PIL import Image
    buf = io.BytesIO()
    Image.new("RGB", (400, 300), "white").save(buf, "PDF")
    return buf.getvalue()


def test_a_scanned_pdf_is_read_with_ocr_and_the_model_sees_its_text(client, auth_user, monkeypatch):
    from services import ocr

    async def fake(images):
        return ["Receipt total: 9917 rupees" for _ in images]
    monkeypatch.setattr(ocr, "transcribe", fake)
    _, _, headers = auth_user
    r = _upload(client, headers, "receipt.pdf", _scanned_pdf(), "application/pdf")
    assert r.status_code == 200, r.text
    assert r.json()["ocr_pictures"] == 1 and "9917" in r.json()["preview"]
    _chat(client, headers, "What is the total?", [_attach(r)])
    assert "9917" in FakeChat.calls[0]["messages"][0]["content"]


def test_a_scanned_pdf_when_ocr_is_down_gets_a_retry_message(client, auth_user, monkeypatch):
    from services import ocr

    async def down(images):
        return [None for _ in images]
    monkeypatch.setattr(ocr, "transcribe", down)
    _, _, headers = auth_user
    r = _upload(client, headers, "receipt.pdf", _scanned_pdf(), "application/pdf")
    assert r.status_code == 400 and "try again" in r.json()["detail"]


def test_uploads_without_pictures_report_zero_ocr_pictures(client, auth_user):
    _, _, headers = auth_user
    assert _upload(client, headers).json()["ocr_pictures"] == 0
