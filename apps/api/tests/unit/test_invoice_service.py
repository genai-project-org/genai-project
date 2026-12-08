"""Invoices: numbering per financial year, tax-inclusive maths, PDF output, and the
"number always, email only when enabled, never twice" rule."""
import datetime as dt

import pytest

from db import db
from services import invoice_service as inv, email_service

pytestmark = pytest.mark.anyio

TX = {"status": "paid", "provider": "razorpay", "amount": 49.99, "currency": "usd", "credits": 8630,
      "pack_slug": "turbo", "updated_at": "2026-12-08T03:58:36+00:00",
      "metadata": {"amount_paise": 480000, "fx_rate": 95.02, "pack_name": "Turbo",
                   "reference_id": "iema_ref_1", "pack_kind": "credits"}}


def test_financial_year_runs_april_to_march():
    assert inv.financial_year(dt.datetime(2026, 12, 8)) == "2026-27"
    assert inv.financial_year(dt.datetime(2027, 3, 31)) == "2026-27"
    assert inv.financial_year(dt.datetime(2027, 4, 1)) == "2027-28"


def test_invoice_data_uses_the_inr_amount_actually_charged(monkeypatch):
    monkeypatch.setenv("INVOICE_TAX_RATE", "0")
    monkeypatch.setenv("INVOICE_SELLER_GSTIN", "")
    d = inv.invoice_data(TX, {"name": "Priya", "email": "p@example.com"})
    assert (d["currency"], d["total"], d["taxable"], d["tax"]) == ("INR", 4800.0, 4800.0, 0.0)
    assert d["document_title"] == "INVOICE"
    assert d["item_title"] == "Turbo pack" and "8,630" in d["item_detail"]
    assert any("49.99" in n for n in d["notes"])


def test_tax_is_carved_out_of_the_inclusive_total(monkeypatch):
    monkeypatch.setenv("INVOICE_TAX_RATE", "18")
    monkeypatch.setenv("INVOICE_SELLER_GSTIN", "22AAAAA0000A1Z5")
    d = inv.invoice_data(TX, {})
    assert d["document_title"] == "TAX INVOICE"
    assert round(d["taxable"] + d["tax"], 2) == d["total"] == 4800.0
    assert d["taxable"] == 4067.8 and d["tax"] == 732.2


def test_pay_as_you_go_and_interview_packs_are_described(monkeypatch):
    payg = {**TX, "pack_slug": "payg", "metadata": {**TX["metadata"], "kind": "payg"}}
    assert inv.invoice_data(payg, {})["item_title"] == "Pay-as-you-go recharge"
    iv = {**TX, "credits": 5, "metadata": {**TX["metadata"], "pack_kind": "interview_sessions", "pack_name": "Interview Prep Pack"}}
    d = inv.invoice_data(iv, {})
    assert d["item_title"] == "Interview Prep Pack" and "5 mock interview sessions" in d["item_detail"]


def test_pdf_renders():
    pdf = inv.build_invoice_pdf(inv.invoice_data({**TX, "invoice_no": "IEMA/2026-27/00001"}, {"name": "Priya", "email": "p@example.com"}))
    assert pdf[:4] == b"%PDF" and len(pdf) > 2000


async def test_numbers_are_sequential_and_assigned_once():
    col = db["payment_transactions"]
    a = (await col.insert_one({**TX, "user_id": "u1"})).inserted_id
    b = (await col.insert_one({**TX, "user_id": "u1"})).inserted_id
    ta = await inv.ensure_invoice_number(await col.find_one({"_id": a}))
    tb = await inv.ensure_invoice_number(await col.find_one({"_id": b}))
    again = await inv.ensure_invoice_number(await col.find_one({"_id": a}))
    assert ta["invoice_no"].startswith("IEMA/2026-27/") and again["invoice_no"] == ta["invoice_no"]
    assert int(tb["invoice_no"].rsplit("/", 1)[1]) == int(ta["invoice_no"].rsplit("/", 1)[1]) + 1


async def test_unpaid_transactions_get_no_invoice():
    col = db["payment_transactions"]
    i = (await col.insert_one({**TX, "status": "initiated", "user_id": "u1"})).inserted_id
    with pytest.raises(ValueError):
        await inv.ensure_invoice_number(await col.find_one({"_id": i}))


async def test_email_is_off_by_default_then_sent_once_when_enabled(monkeypatch):
    from bson import ObjectId
    monkeypatch.setattr(email_service, "RESEND_API_KEY", "")
    email_service._dev_outbox.clear()
    uid = (await db["users"].insert_one({"email": "buyer@example.com", "name": "Buyer"})).inserted_id
    col = db["payment_transactions"]
    i = (await col.insert_one({**TX, "user_id": str(uid)})).inserted_id

    monkeypatch.setenv("INVOICE_EMAILS_ENABLED", "false")
    out = await inv.issue_and_email(await col.find_one({"_id": i}))
    assert out["invoice_no"] and out["emailed"] is False and email_service._dev_outbox == []

    monkeypatch.setenv("INVOICE_EMAILS_ENABLED", "true")
    out = await inv.issue_and_email(await col.find_one({"_id": i}))
    assert out["emailed"] is True
    sent = email_service._dev_outbox
    assert len(sent) == 1 and sent[0]["to"] == "buyer@example.com" and sent[0]["attachments"][0].endswith(".pdf")

    out = await inv.issue_and_email(await col.find_one({"_id": i}))
    assert out["emailed"] is False and len(email_service._dev_outbox) == 1  # never twice
