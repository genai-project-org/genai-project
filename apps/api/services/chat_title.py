"""Short, model-written titles for new conversations.

A new chat starts with the first 60 characters of its first message as a placeholder title.
After the first reply, maybe_retitle() swaps that for a real title. It never touches a title
the user chose, never raises, and costs the user nothing (one tiny Haiku call).
"""
import logging
import re
from typing import Optional

from bson import ObjectId

from db import conversations_col, now_iso
from services.llm_client import LlmChat, UserMessage

logger = logging.getLogger(__name__)

TITLE_MODEL = "claude-haiku-5-5"
MAX_TITLE_CHARS = 60
PLACEHOLDER_TITLES = ("", "New Chat")

_SYSTEM = (
    "You write short titles for chat conversations. Reply with ONLY the title: 3 to 6 words, "
    "no quotes, no trailing punctuation, in the same language as the user's message."
)


def clean_title(raw: Optional[str]) -> Optional[str]:
    """First line of the model's reply, without quotes/labels/trailing punctuation, capped; None if empty."""
    first = next((ln.strip() for ln in (raw or "").splitlines() if ln.strip()), "")
    first = re.sub(r"^(title|conversation title)\s*:\s*", "", first, flags=re.I)
    first = first.strip(" \t\"'`*#").rstrip(".!?:;,").strip()
    return first[:MAX_TITLE_CHARS].strip() or None


async def maybe_retitle(conversation_id: str, user_text: str, assistant_text: str) -> Optional[str]:
    """Replace a placeholder title with a generated one. Returns the new title, or None if unchanged."""
    try:
        oid = ObjectId(conversation_id)
    except Exception:
        return None
    try:
        conv = await conversations_col.find_one({"_id": oid}, {"title": 1})
        if not conv:
            return None
        current = conv.get("title") or ""
        if current not in PLACEHOLDER_TITLES and current != (user_text or "")[:MAX_TITLE_CHARS]:
            return None  # the user renamed it (or it was titled already)

        prompt = f"User: {(user_text or '')[:600]}\n\nAssistant: {(assistant_text or '')[:600]}\n\nTitle:"
        chat = LlmChat(system_message=_SYSTEM).with_model("anthropic", TITLE_MODEL, max_tokens=30)
        title = clean_title(await chat.send_message(UserMessage(text=prompt)))
        if not title:
            return None
        # Only if the title is still what we read: a rename that lands meanwhile wins.
        done = await conversations_col.update_one({"_id": oid, "title": current}, {"$set": {"title": title, "updated_at": now_iso()}})
        return title if done.modified_count else None
    except Exception:
        logger.warning("Could not generate a title for conversation %s", conversation_id, exc_info=True)
        return None
