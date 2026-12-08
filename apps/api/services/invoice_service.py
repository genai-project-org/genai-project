"""Invoices for completed payments.

One invoice per paid `payment_transactions` row: a sequential number is assigned once (per
Indian financial year), the PDF is rendered on demand from the stored transaction (never
stored itself), and a copy is emailed when the payment is confirmed.

Seller details and tax treatment come from env so the business, not the code, decides them:
  INVOICE_SELLER_NAME, INVOICE_SELLER_ADDRESS ("line 1|line 2|..."), INVOICE_SELLER_GSTIN,
  INVOICE_SELLER_PAN, INVOICE_SELLER_EMAIL, INVOICE_PREFIX (default "IEMA"),
  INVOICE_TAX_RATE (percent, e.g. 18; the amount charged is treated as tax-INCLUSIVE),
  INVOICE_TAX_LABEL (default "GST"), INVOICE_SAC (optional HSN/SAC code),
  INVOICE_EMAILS_ENABLED ("true" to email invoices; off by default).
"""
import io
import os
import logging
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fpdf import FPDF
from pymongo import ReturnDocument

from db import db, now_iso

logger = logging.getLogger(__name__)

payment_transactions_col = db["payment_transactions"]
counters_col = db["counters"]

PAID_STATUSES = ("paid", "completed", "success")

_INK = (17, 24, 39)
_MUTED = (107, 114, 128)
_LINE = (229, 231, 235)
_ACCENT = (37, 99, 235)
_SOFT = (243, 246, 255)
_OK = (22, 130, 80)


def _env(name: str, default: str = "") -> str:
    return (os.environ.get(name) or default).strip()


def seller() -> Dict[str, Any]:
    return {
        "name": _env("INVOICE_SELLER_NAME", "IEMA.ai"),
        "address": [l.strip() for l in _env("INVOICE_SELLER_ADDRESS").split("|") if l.strip()],
        "gstin": _env("INVOICE_SELLER_GSTIN"),
        "pan": _env("INVOICE_SELLER_PAN"),
        "email": _env("INVOICE_SELLER_EMAIL", "support@iema.ai"),
        "website": "iema.ai",
        "tax_rate": float(_env("INVOICE_TAX_RATE", "0") or 0),
        "tax_label": _env("INVOICE_TAX_LABEL", "GST"),
        "sac": _env("INVOICE_SAC"),
        "prefix": _env("INVOICE_PREFIX", "IEMA"),
    }


def emails_enabled() -> bool:
    return _env("INVOICE_EMAILS_ENABLED", "false").lower() in ("1", "true", "yes")


# ------------------------------------------------------------------ numbering
def financial_year(dt: datetime) -> str:
    """Indian financial year label for a date: April 2026 to March 2027 -> '2026-27'."""
    start = dt.year if dt.month >= 4 else dt.year - 1
    return f"{start}-{str(start + 1)[-2:]}"


def _parse_dt(value: Optional[str]) -> datetime:
    try:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except Exception:
        return datetime.now(timezone.utc)


async def ensure_invoice_number(tx_doc: Dict[str, Any]) -> Dict[str, Any]:
    """Assign an invoice number to a paid transaction exactly once and return the fresh row."""
    if tx_doc.get("invoice_no"):
        return tx_doc
    if tx_doc.get("status") not in PAID_STATUSES:
        raise ValueError("Only paid transactions get an invoice")
    paid_at = _parse_dt(tx_doc.get("updated_at") or tx_doc.get("created_at"))
    fy = financial_year(paid_at)
    counter = await counters_col.find_one_and_update(
        {"_id": f"invoice:{fy}"}, {"$inc": {"seq": 1}}, upsert=True, return_document=ReturnDocument.AFTER)
    number = f"{seller()['prefix']}/{fy}/{int(counter['seq']):05d}"
    # Guarded write: if two requests race, only the first number sticks (the loser's is a gap).
    updated = await payment_transactions_col.find_one_and_update(
        {"_id": tx_doc["_id"], "invoice_no": {"$exists": False}},
        {"$set": {"invoice_no": number, "invoice_issued_at": now_iso()}},
        return_document=ReturnDocument.AFTER)
    return updated or await payment_transactions_col.find_one({"_id": tx_doc["_id"]})


# ------------------------------------------------------------------ data
def _money(amount: float, symbol: str) -> str:
    return f"{symbol}{amount:,.2f}"


def invoice_data(tx: Dict[str, Any], user: Dict[str, Any]) -> Dict[str, Any]:
    """Everything the PDF and the email show, derived from the stored transaction."""
    s = seller()
    md = tx.get("metadata") or {}
    paise = md.get("amount_paise")
    if paise:
        total, currency = round(float(paise) / 100.0, 2), "INR"
    else:
        total, currency = round(float(tx.get("amount") or 0), 2), str(tx.get("currency") or "usd").upper()
    rate = s["tax_rate"]
    taxable = round(total / (1 + rate / 100.0), 2) if rate > 0 else total
    tax = round(total - taxable, 2)

    credits = int(float(tx.get("credits") or 0))
    kind = md.get("pack_kind") or "credits"
    if md.get("kind") == "payg" or tx.get("pack_slug") == "payg":
        title, detail = "Pay-as-you-go recharge", f"{credits:,} IEMA.ai credits"
    elif kind == "interview_sessions":
        title, detail = (md.get("pack_name") or "Mock interview pack"), f"{credits:,} mock interview sessions"
    else:
        name = md.get("pack_name") or str(tx.get("pack_slug") or "Credit pack").replace("-", " ").title()
        title, detail = (name if "pack" in name.lower() else f"{name} pack"), f"{credits:,} IEMA.ai credits"

    discount = md.get("discount") or {}
    list_usd = float(tx.get("amount") or 0)
    notes: List[str] = []
    if currency == "INR" and list_usd and md.get("fx_rate"):
        notes.append(f"List price ${list_usd:,.2f} USD, charged in INR at {float(md['fx_rate']):.2f} INR per USD.")
    if discount.get("code"):
        notes.append(f"Discount code {discount['code']} applied (${float(discount.get('discount_usd') or 0):,.2f} off).")

    paid_at = _parse_dt(tx.get("updated_at") or tx.get("created_at"))
    return {
        "seller": s,
        "document_title": "TAX INVOICE" if s["gstin"] else "INVOICE",
        "invoice_no": tx.get("invoice_no") or "DRAFT",
        "invoice_date": paid_at.strftime("%d %b %Y"),
        "customer_name": (user or {}).get("name") or ((user or {}).get("email") or "").split("@")[0] or "Customer",
        "customer_email": (user or {}).get("email") or "",
        "item_title": title, "item_detail": detail,
        "currency": currency, "symbol_text": "Rs. " if currency == "INR" else "$",
        "symbol": "₹" if currency == "INR" else "$",
        "taxable": taxable, "tax": tax, "tax_rate": rate, "total": total,
        "payment_method": "Razorpay" if tx.get("provider") == "razorpay" else str(tx.get("provider") or "Online").title(),
        "payment_ref": tx.get("payment_id") or md.get("reference_id") or tx.get("order_id") or "",
        "paid_on": paid_at.strftime("%d %b %Y, %H:%M UTC"),
        "notes": notes,
    }


# ------------------------------------------------------------------ PDF
def _fonts() -> Optional[Dict[str, str]]:
    from services.contest_service import _FONT_CANDIDATES_REGULAR, _FONT_CANDIDATES_BOLD
    reg = next((p for p in _FONT_CANDIDATES_REGULAR if os.path.exists(p)), None)
    bold = next((p for p in _FONT_CANDIDATES_BOLD if os.path.exists(p)), None)
    return {"regular": reg, "bold": bold or reg} if reg else None


def _has_glyph(font_path: str, ch: str) -> bool:
    """Many system fonts (Arial) lack the rupee sign; fall back to 'Rs.' rather than a blank box."""
    try:
        from fontTools.ttLib import TTFont
        return ord(ch) in (TTFont(font_path, lazy=True).getBestCmap() or {})
    except Exception:
        return False


def build_invoice_pdf(d: Dict[str, Any]) -> bytes:
    """Render one A4 invoice. Pure: no DB or network."""
    pdf = FPDF(format="A4", unit="mm")
    pdf.set_auto_page_break(True, margin=18)
    pdf.set_margins(18, 16, 18)
    pdf.add_page()
    fonts = _fonts()
    if fonts:
        pdf.add_font("Inv", "", fonts["regular"])
        pdf.add_font("Inv", "B", fonts["bold"])
        fam = "Inv"
        sym = d["symbol"] if _has_glyph(fonts["regular"], d["symbol"]) else d["symbol_text"]
    else:  # core Helvetica has no rupee glyph
        fam, sym = "Helvetica", d["symbol_text"]
    money = lambda v: _money(v, sym)
    s = d["seller"]
    W = pdf.w - 36  # printable width

    def text(x, y, txt, size=9.5, bold=False, color=_INK, w=0, align="L"):
        pdf.set_xy(x, y)
        pdf.set_font(fam, "B" if bold else "", size)
        pdf.set_text_color(*color)
        pdf.cell(w, 5, txt, align=align)

    # --- header band
    pdf.set_fill_color(*_ACCENT)
    pdf.rect(0, 0, pdf.w, 3, "F")
    pdf.set_xy(18, 15)
    pdf.set_font(fam, "B", 20)
    pdf.set_text_color(*_INK)
    pdf.cell(pdf.get_string_width("IEMA"), 9, "IEMA")
    pdf.set_text_color(*_ACCENT)
    pdf.cell(pdf.get_string_width("."), 9, ".")
    pdf.set_text_color(*_INK)
    pdf.cell(20, 9, "ai")
    text(18, 25, "One AI to learn, build a career, and grow.", 8.5, color=_MUTED)

    text(18 + W - 70, 14, d["document_title"], 15, bold=True, w=70, align="R")
    text(18 + W - 70, 23, f"No. {d['invoice_no']}", 9.5, w=70, align="R")
    text(18 + W - 70, 28, f"Date: {d['invoice_date']}", 9.5, color=_MUTED, w=70, align="R")
    # PAID pill
    pdf.set_fill_color(232, 247, 238)
    pdf.set_draw_color(*_OK)
    pdf.set_line_width(0.3)
    pdf.rect(18 + W - 22, 35, 22, 7, "DF", round_corners=True, corner_radius=2)
    text(18 + W - 22, 36, "PAID", 9, bold=True, color=_OK, w=22, align="C")

    # --- seller / customer
    y = 50
    pdf.set_draw_color(*_LINE)
    pdf.line(18, y - 4, 18 + W, y - 4)
    text(18, y, "FROM", 7.5, bold=True, color=_MUTED)
    text(18 + W / 2 + 4, y, "BILLED TO", 7.5, bold=True, color=_MUTED)
    ly = y + 6
    text(18, ly, s["name"], 10.5, bold=True)
    ry = ly
    text(18 + W / 2 + 4, ry, d["customer_name"], 10.5, bold=True)
    ly += 5.5
    for line in s["address"]:
        text(18, ly, line, 9, color=_MUTED); ly += 4.6
    if s["gstin"]:
        text(18, ly, f"GSTIN: {s['gstin']}", 9, color=_MUTED); ly += 4.6
    if s["pan"]:
        text(18, ly, f"PAN: {s['pan']}", 9, color=_MUTED); ly += 4.6
    text(18, ly, f"{s['email']}  |  {s['website']}", 9, color=_MUTED); ly += 4.6
    ry += 5.5
    if d["customer_email"]:
        text(18 + W / 2 + 4, ry, d["customer_email"], 9, color=_MUTED); ry += 4.6

    # --- items table
    y = max(ly, ry) + 9
    cols = [("DESCRIPTION", W - 84, "L"), ("QTY", 16, "C"), ("UNIT PRICE", 34, "R"), ("AMOUNT", 34, "R")]
    pdf.set_fill_color(*_SOFT)
    pdf.rect(18, y, W, 8.5, "F")
    x = 18
    for label, w, align in cols:
        text(x + (2.5 if align == "L" else 0), y + 1.8, label, 7.5, bold=True, color=_MUTED,
             w=w - (2.5 if align != "C" else 0), align=align)
        x += w
    y += 12
    text(20.5, y, d["item_title"], 10.5, bold=True)
    text(20.5, y + 5.5, d["item_detail"], 9, color=_MUTED)
    if s["sac"]:
        text(20.5, y + 10.2, f"HSN/SAC: {s['sac']}", 8, color=_MUTED)
    x = 18 + cols[0][1]
    text(x, y, "1", 10, w=cols[1][1], align="C")
    text(x + cols[1][1], y, money(d["taxable"]), 10, w=cols[2][1] - 2.5, align="R")
    text(x + cols[1][1] + cols[2][1], y, money(d["taxable"]), 10, w=cols[3][1] - 2.5, align="R")
    y += 17 if s["sac"] else 13
    pdf.line(18, y, 18 + W, y)

    # --- totals
    y += 5
    tx0, tw = 18 + W - 84, 84

    def total_row(label, value, bold=False, size=9.5, color=_MUTED):
        nonlocal y
        text(tx0, y, label, size, bold=bold, color=color if not bold else _INK, w=tw - 36)
        text(tx0 + tw - 36, y, value, size, bold=bold, w=36 - 2.5, align="R")
        y += 6.2

    total_row("Subtotal" if d["tax_rate"] <= 0 else "Taxable value", money(d["taxable"]))
    if d["tax_rate"] > 0:
        total_row(f"{s['tax_label']} @ {d['tax_rate']:g}%", money(d["tax"]))
    pdf.set_fill_color(*_SOFT)
    pdf.rect(tx0 - 2, y, tw + 2, 10, "F")
    y += 2.4
    total_row(f"Total paid ({d['currency']})", money(d["total"]), bold=True, size=11)
    y += 4

    # --- payment + notes
    text(18, y, "PAYMENT", 7.5, bold=True, color=_MUTED); y += 6
    for label, value in (("Method", d["payment_method"]), ("Reference", d["payment_ref"] or "-"), ("Paid on", d["paid_on"])):
        text(18, y, label, 9, color=_MUTED, w=24)
        text(42, y, str(value), 9)
        y += 5
    y += 4
    if d["notes"]:
        text(18, y, "NOTES", 7.5, bold=True, color=_MUTED); y += 6
        for n in d["notes"]:
            pdf.set_xy(18, y)
            pdf.set_font(fam, "", 9)
            pdf.set_text_color(*_MUTED)
            pdf.multi_cell(W, 4.6, n)
            y = pdf.get_y() + 1

    # --- footer
    fy = pdf.h - 30
    pdf.line(18, fy, 18 + W, fy)
    pdf.set_xy(18, fy + 3)
    pdf.set_font(fam, "", 8)
    pdf.set_text_color(*_MUTED)
    pdf.multi_cell(W, 4.2,
                   "Credits are added to your IEMA.ai wallet and do not expire. "
                   "This is a computer-generated document and does not need a signature. "
                   f"Questions about this payment? Write to {s['email']} and quote the invoice number.",
                   align="C")
    out = pdf.output()
    return bytes(out)


# ------------------------------------------------------------------ email
def invoice_email_html(d: Dict[str, Any]) -> str:
    money = lambda v: _money(v, d["symbol"])
    return f"""<!doctype html><html><body style="margin:0;background:#f4f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;color:#111827">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:24px auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden">
  <tr><td style="height:4px;background:#2563eb"></td></tr>
  <tr><td style="padding:24px 28px 8px">
    <div style="font-size:20px;font-weight:700;letter-spacing:-0.02em">IEMA<span style="color:#2563eb">.</span>ai</div>
  </td></tr>
  <tr><td style="padding:8px 28px 0">
    <h1 style="margin:0 0 6px;font-size:20px">Payment received. Thank you, {d['customer_name']}.</h1>
    <p style="margin:0;color:#6b7280;font-size:14px;line-height:1.6">Your invoice <strong style="color:#111827">{d['invoice_no']}</strong> is attached as a PDF. You can also download it any time from Billing in your dashboard.</p>
  </td></tr>
  <tr><td style="padding:20px 28px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e5e7eb;border-radius:10px;font-size:14px">
      <tr><td style="padding:12px 14px;color:#6b7280">Item</td><td style="padding:12px 14px;text-align:right"><strong>{d['item_title']}</strong><br><span style="color:#6b7280">{d['item_detail']}</span></td></tr>
      <tr><td style="padding:12px 14px;color:#6b7280;border-top:1px solid #e5e7eb">Date</td><td style="padding:12px 14px;text-align:right;border-top:1px solid #e5e7eb">{d['invoice_date']}</td></tr>
      <tr><td style="padding:12px 14px;color:#6b7280;border-top:1px solid #e5e7eb">Paid with</td><td style="padding:12px 14px;text-align:right;border-top:1px solid #e5e7eb">{d['payment_method']}</td></tr>
      <tr><td style="padding:12px 14px;border-top:1px solid #e5e7eb;background:#f3f6ff"><strong>Total paid</strong></td><td style="padding:12px 14px;text-align:right;border-top:1px solid #e5e7eb;background:#f3f6ff"><strong>{money(d['total'])}</strong></td></tr>
    </table>
  </td></tr>
  <tr><td style="padding:0 28px 26px">
    <a href="https://iema.ai/billing" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:11px 18px;border-radius:8px">View in your dashboard</a>
  </td></tr>
  <tr><td style="padding:16px 28px;border-top:1px solid #e5e7eb;color:#6b7280;font-size:12px;line-height:1.6">
    {d['seller']['name']} · Questions about this payment? Reply to this email or write to {d['seller']['email']}.
  </td></tr>
</table></body></html>"""


# ------------------------------------------------------------------ issue + send
async def _load_user(user_id: str) -> Dict[str, Any]:
    from bson import ObjectId
    try:
        return await db["users"].find_one({"_id": ObjectId(user_id)}, {"name": 1, "email": 1}) or {}
    except Exception:
        return {}


async def render_for_transaction(tx_doc: Dict[str, Any]) -> Dict[str, Any]:
    """Number (if needed) and render the invoice for one paid transaction."""
    tx_doc = await ensure_invoice_number(tx_doc)
    data = invoice_data(tx_doc, await _load_user(tx_doc.get("user_id")))
    return {"tx": tx_doc, "data": data, "pdf": build_invoice_pdf(data),
            "filename": f"IEMA-invoice-{data['invoice_no'].replace('/', '-')}.pdf"}


async def issue_and_email(tx_doc: Dict[str, Any], force: bool = False) -> Dict[str, Any]:
    """Called right after a payment is confirmed. Always numbers the invoice; emails it once
    (when INVOICE_EMAILS_ENABLED, or `force` for an admin backfill). Never raises: a failed
    email must not undo or block a successful payment."""
    try:
        out = await render_for_transaction(tx_doc)
        tx, d = out["tx"], out["data"]
        if tx.get("invoice_emailed_at") and not force:
            return {"invoice_no": d["invoice_no"], "emailed": False, "reason": "already sent"}
        if not (emails_enabled() or force):
            return {"invoice_no": d["invoice_no"], "emailed": False, "reason": "emails disabled"}
        if not d["customer_email"]:
            return {"invoice_no": d["invoice_no"], "emailed": False, "reason": "no email on account"}
        from services.email_service import send_email
        res = await send_email(d["customer_email"], f"Your IEMA.ai invoice {d['invoice_no']}",
                               invoice_email_html(d), attachments=[{"filename": out["filename"], "content": out["pdf"]}])
        ok = res.get("status") in ("sent", "dev_mode")
        if ok:
            await payment_transactions_col.update_one({"_id": tx["_id"]}, {"$set": {"invoice_emailed_at": now_iso()}})
        return {"invoice_no": d["invoice_no"], "emailed": ok, "reason": res.get("error") or res.get("status")}
    except Exception as e:
        logger.exception("invoice_service: could not issue/email invoice")
        return {"invoice_no": None, "emailed": False, "reason": str(e)[:200]}
