"""Issue (and optionally email) invoices for payments made before invoicing existed.

  python scripts/send_past_invoices.py            # dry run: lists what would be sent, sends nothing
  python scripts/send_past_invoices.py --send     # numbers every paid purchase and emails each invoice once

Safe to re-run: a purchase that already had its invoice emailed is skipped.
"""
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from dotenv import load_dotenv  # noqa: E402

load_dotenv(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".env"))

from db import db  # noqa: E402
from services import invoice_service as inv  # noqa: E402


async def main(send: bool) -> None:
    col = db["payment_transactions"]
    rows = await col.find({"status": {"$in": list(inv.PAID_STATUSES)}}).sort("created_at", 1).to_list(None)
    print(f"{len(rows)} paid purchase(s) found. Mode: {'SEND' if send else 'DRY RUN (nothing is sent)'}")
    sent = skipped = failed = 0
    for tx in rows:
        user = await inv._load_user(tx.get("user_id"))
        d = inv.invoice_data(tx, user)
        label = f"{d['invoice_date']}  {d['item_title']:<28} {d['symbol_text']}{d['total']:>10,.2f}  -> {d['customer_email'] or '(no email)'}"
        if tx.get("invoice_emailed_at"):
            skipped += 1
            print("already sent  ", tx.get("invoice_no"), label)
            continue
        if not send:
            print("would send    ", tx.get("invoice_no") or "(number on send)", label)
            continue
        out = await inv.issue_and_email(tx, force=True)
        if out["emailed"]:
            sent += 1
            print("sent          ", out["invoice_no"], label)
        else:
            failed += 1
            print("NOT sent      ", out["invoice_no"], label, "| reason:", out["reason"])
    if send:
        print(f"Done. sent={sent} already-sent={skipped} failed={failed}")


if __name__ == "__main__":
    asyncio.run(main("--send" in sys.argv))
