"""Public, read-only view of a shared chat (no login). The owner makes and ends links in chat_routes."""
import re

from bson import ObjectId
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse

from db import conversations_col, messages_col
from middleware.security import limiter

router = APIRouter(prefix="/shared", tags=["shared"])

_TOKEN = re.compile(r"^[A-Za-z0-9_-]{16,64}$")
_MAX_MESSAGES = 1000


def _attachment_names(attachments) -> list:
    """Only a name and a kind: never a signed URL, storage key or document id."""
    out = []
    for a in attachments or []:
        name = str((a or {}).get("filename") or "").strip()[:200]
        if name:
            out.append({"name": name, "kind": "document" if (a or {}).get("kind") == "document" else "image"})
    return out


async def load_shared(token: str):
    """(conversation, messages) for a live share link, or (None, None)."""
    if not _TOKEN.match(token or ""):
        return None, None
    conv = await conversations_col.find_one({"share_token": token})
    if not conv or not conv.get("shared_at"):
        return None, None
    cid = str(conv["_id"])
    msgs = []
    cursor = messages_col.find({
        "conversation_id": cid, "role": {"$in": ["user", "assistant"]}, "created_at": {"$lte": conv["shared_at"]},
    }).sort("created_at", 1).limit(_MAX_MESSAGES)
    async for m in cursor:
        msgs.append({
            "role": m["role"], "content": m.get("content", ""), "created_at": m.get("created_at"),
            "attachments": _attachment_names(m.get("attachments")),
        })
    return conv, msgs


@router.get("/{token}")
@limiter.limit("60/minute")
async def read_shared_chat(token: str, request: Request):
    conv, msgs = await load_shared(token)
    if conv is None:
        raise HTTPException(404, "This link isn't available")
    return JSONResponse(
        {"title": conv.get("title") or "Shared chat", "shared_at": conv["shared_at"], "messages": msgs},
        headers={"Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow"},
    )
