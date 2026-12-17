"""Reading text out of pictures: scanned PDFs and pictures inside Word / PowerPoint / Excel files."""
import io
import zipfile

import pytest
from fpdf import FPDF
from PIL import Image

from services import documents as docs
from services import ocr
from services.documents import DocumentError, read_document

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


def _picture(size=(400, 300), color=(255, 255, 255), fmt="PNG") -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, color).save(buf, fmt)
    return buf.getvalue()


def _scanned_pdf(*pages: bytes) -> bytes:
    """A PDF whose pages are only pictures (no text layer), like a scanner produces."""
    imgs = [Image.open(io.BytesIO(p)).convert("RGB") for p in pages]
    buf = io.BytesIO()
    imgs[0].save(buf, "PDF", save_all=True, append_images=imgs[1:])
    return buf.getvalue()


def _text_pdf(*pages: str) -> bytes:
    pdf = FPDF()
    for t in pages:
        pdf.add_page()
        pdf.set_font("Helvetica", size=12)
        if t:
            pdf.multi_cell(0, 8, t)
    return bytes(pdf.output())


@pytest.fixture
def fake_ocr(monkeypatch):
    """Replace the model call: each picture 'reads' as 'OCR-<n>' in the order it is sent."""
    calls = []

    async def fake(images):
        calls.append(len(images))
        return [f"OCR-{i + 1}" for i in range(len(images))]
    monkeypatch.setattr(ocr, "transcribe", fake)
    return calls


# ---- preparing pictures --------------------------------------------------------------------

def test_a_normal_picture_is_prepared_as_jpeg():
    out = ocr.prepare_image(_picture((600, 400)))
    assert out[:3] == b"\xff\xd8\xff"


def test_tiny_pictures_like_icons_are_skipped():
    assert ocr.prepare_image(_picture((40, 40))) is None


def test_huge_pictures_are_scaled_down():
    out = ocr.prepare_image(_picture((4000, 3000)))
    assert max(Image.open(io.BytesIO(out)).size) <= ocr.MAX_SIDE


def test_transparent_pngs_are_flattened_onto_white():
    buf = io.BytesIO()
    Image.new("RGBA", (300, 300), (0, 0, 0, 0)).save(buf, "PNG")
    out = Image.open(io.BytesIO(ocr.prepare_image(buf.getvalue())))
    assert out.getpixel((10, 10))[0] > 240


@pytest.mark.parametrize("data", [b"", b"not an image", b"\x89PNG\r\n\x1a\nbroken"])
def test_unreadable_pictures_are_skipped_not_fatal(data):
    assert ocr.prepare_image(data) is None


# ---- scanned PDFs ---------------------------------------------------------------------------

async def test_a_scanned_pdf_is_read_by_ocr(fake_ocr):
    text, truncated, pictures = await read_document("scan.pdf", "application/pdf", _scanned_pdf(_picture(), _picture()))
    assert "OCR-1" in text and "OCR-2" in text
    assert text.index("OCR-1") < text.index("OCR-2")
    assert pictures == 2 and truncated is False


async def test_a_pdf_with_a_text_layer_does_not_use_ocr(fake_ocr):
    text, _, pictures = await read_document("plan.pdf", "application/pdf", _text_pdf("Alpha page one"))
    assert "Alpha page one" in text and pictures == 0
    assert fake_ocr == []


async def test_only_pages_without_text_are_sent_to_ocr(monkeypatch, fake_ocr):
    mixed = _text_pdf("Typed page")
    scan = _scanned_pdf(_picture())
    from pypdf import PdfReader, PdfWriter
    w = PdfWriter()
    for src in (mixed, scan):
        for p in PdfReader(io.BytesIO(src)).pages:
            w.add_page(p)
    out = io.BytesIO()
    w.write(out)
    text, _, pictures = await read_document("mixed.pdf", "application/pdf", out.getvalue())
    assert "Typed page" in text and "OCR-1" in text
    assert pictures == 1 and fake_ocr == [1]


async def test_a_long_scan_is_read_up_to_the_page_limit_and_says_so(fake_ocr):
    pages = [_picture((300, 300), (i * 10, 0, 0)) for i in range(ocr.MAX_OCR_IMAGES + 3)]
    text, _, pictures = await read_document("big.pdf", "application/pdf", _scanned_pdf(*pages))
    assert pictures == ocr.MAX_OCR_IMAGES
    assert "not read" in text


async def test_a_blank_scanned_pdf_reports_no_text(monkeypatch):
    async def none(images):
        return ["" for _ in images]
    monkeypatch.setattr(ocr, "transcribe", none)
    with pytest.raises(DocumentError, match="no readable text"):
        await read_document("blank.pdf", "application/pdf", _scanned_pdf(_picture()))


async def test_when_ocr_is_down_the_user_is_told_to_retry(monkeypatch):
    async def down(images):
        return [None for _ in images]
    monkeypatch.setattr(ocr, "transcribe", down)
    with pytest.raises(DocumentError, match="try again"):
        await read_document("scan.pdf", "application/pdf", _scanned_pdf(_picture()))


async def test_a_pdf_with_no_text_and_no_pictures_is_still_refused(fake_ocr):
    with pytest.raises(DocumentError, match="no readable text"):
        await read_document("empty.pdf", "application/pdf", _text_pdf("", ""))


# ---- pictures inside Office files ---------------------------------------------------------------

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
A = "http://schemas.openxmlformats.org/drawingml/2006/main"


def _zip(files: dict) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in files.items():
            z.writestr(name, data)
    return buf.getvalue()


def _docx(text: str, *media: bytes) -> bytes:
    body = f"<w:p><w:r><w:t>{text}</w:t></w:r></w:p>" if text else ""
    files = {"[Content_Types].xml": "<Types/>",
             "word/document.xml": f'<w:document xmlns:w="{W}"><w:body>{body}</w:body></w:document>'}
    for i, m in enumerate(media, 1):
        files[f"word/media/image{i}.png"] = m
    return _zip(files)


async def test_text_in_a_word_picture_is_added_after_the_typed_text(fake_ocr):
    text, _, pictures = await read_document("a.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                                            _docx("Typed paragraph", _picture()))
    assert text.index("Typed paragraph") < text.index("OCR-1")
    assert "picture" in text.lower() and pictures == 1


async def test_a_word_file_with_only_a_picture_is_read(fake_ocr):
    text, _, pictures = await read_document("scan.docx", "", _docx("", _picture()))
    assert "OCR-1" in text and pictures == 1


async def test_small_icons_in_word_files_are_not_sent_to_ocr(fake_ocr):
    text, _, pictures = await read_document("a.docx", "", _docx("Hello", _picture((32, 32))))
    assert text == "Hello" and pictures == 0 and fake_ocr == []


async def test_a_word_file_with_no_text_and_no_usable_pictures_is_refused(fake_ocr):
    with pytest.raises(DocumentError, match="no readable text"):
        await read_document("a.docx", "", _docx("", _picture((32, 32))))


async def test_pictures_in_powerpoint_are_read_too(fake_ocr):
    files = {"[Content_Types].xml": "<Types/>",
             "ppt/slides/slide1.xml": f'<p:sld xmlns:p="x" xmlns:a="{A}"><p:cSld><p:spTree><a:p><a:r><a:t>Title</a:t></a:r></a:p></p:spTree></p:cSld></p:sld>',
             "ppt/media/image1.png": _picture()}
    text, _, pictures = await read_document("d.pptx", "", _zip(files))
    assert "Title" in text and "OCR-1" in text and pictures == 1


async def test_pictures_in_excel_are_read_too(fake_ocr):
    from openpyxl import Workbook
    wb = Workbook()
    wb.active.append(["Item", 1])
    out = io.BytesIO()
    wb.save(out)
    with zipfile.ZipFile(io.BytesIO(out.getvalue())) as z:
        files = {n: z.read(n) for n in z.namelist()}
    files["xl/media/image1.png"] = _picture()
    text, _, pictures = await read_document("s.xlsx", "", _zip(files))
    assert "Item" in text and "OCR-1" in text and pictures == 1


async def test_office_files_still_work_when_ocr_is_down(monkeypatch):
    async def down(images):
        return [None for _ in images]
    monkeypatch.setattr(ocr, "transcribe", down)
    text, _, pictures = await read_document("a.docx", "", _docx("Typed paragraph", _picture()))
    assert text == "Typed paragraph" and pictures == 0


async def test_non_document_types_behave_exactly_as_before(fake_ocr):
    text, truncated, pictures = await read_document("notes.txt", "text/plain", b"hello")
    assert (text, truncated, pictures) == ("hello", False, 0)
    with pytest.raises(DocumentError, match="Unsupported"):
        await read_document("pack.zip", "application/zip", b"PK")


# ---- the model call -----------------------------------------------------------------------------

async def test_transcribe_returns_one_result_per_picture_and_maps_no_text_to_empty(monkeypatch):
    replies = iter(["Hello world", "NO_TEXT", RuntimeError("boom")])

    class FakeChat:
        def __init__(self, *a, **k): pass
        def with_model(self, *a, **k): return self
        async def send_message(self, msg):
            r = next(replies)
            if isinstance(r, Exception):
                raise r
            return r
    monkeypatch.setattr(ocr, "LlmChat", FakeChat)
    out = await ocr.transcribe([ocr.prepare_image(_picture()) for _ in range(3)])
    assert out == ["Hello world", "", None]
