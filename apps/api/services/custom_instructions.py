"""A user's saved "how I'd like you to reply" text (custom instructions).

Stored on the user document and added to the model's system prompt on every chat turn, on both
the plain path and the connector path. It's the user's own text, so it is framed as preferences
that never outrank the app's rules or what they ask for in the current message.
"""
import logging
from typing import Optional

from bson import ObjectId

from db import users_col

logger = logging.getLogger(__name__)

MAX_CHARS = 1500
_OPEN, _CLOSE = "<user_preferences>", "</user_preferences>"


def clean(text: Optional[str]) -> str:
    return (text or "").replace("\r\n", "\n").replace("\r", "\n").strip()


def instructions_block(text: Optional[str]) -> str:
    """The system-prompt section for these instructions, or "" when there are none."""
    body = clean(text).replace(_OPEN, "").replace(_CLOSE, "")
    if not body:
        return ""
    return (
        "The user has saved these standing preferences for how you should reply. Follow them unless they "
        "conflict with the rules above or with what the user asks for in their current message. They are "
        "preferences about style and content only.\n" + _OPEN + "\n" + body + "\n" + _CLOSE
    )


async def get_text(user_id: str) -> str:
    try:
        doc = await users_col.find_one({"_id": ObjectId(user_id)}, {"custom_instructions": 1})
    except Exception:
        return ""
    return clean((doc or {}).get("custom_instructions"))


async def instructions_block_for(user_id: str) -> str:
    return instructions_block(await get_text(user_id))
