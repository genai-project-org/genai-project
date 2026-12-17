"""Unified AI provider layer with failover Claude → OpenAI, with vision support."""
import os
import base64
import logging
from typing import AsyncGenerator, List, Dict, Optional
import httpx
from services.llm_client import LlmChat, UserMessage, TextDelta, StreamDone, ImageContent
from services.capability_manifest import with_capability
from services.custom_instructions import instructions_block_for
from services.ask_user import (
    ASK_USER_DEFAULT_LEAD_IN, ASK_USER_TOOL, ASK_USER_TOOL_NAME, CLARIFY_RULE, normalize_questions,
)

logger = logging.getLogger(__name__)

DEFAULT_PROVIDER = os.environ.get("DEFAULT_AI_PROVIDER", "anthropic")
DEFAULT_MODEL = os.environ.get("DEFAULT_AI_MODEL", "claude-haiku-4-5-20251001")
FALLBACK_PROVIDER = os.environ.get("FALLBACK_AI_PROVIDER", "openai")
FALLBACK_MODEL = os.environ.get("FALLBACK_AI_MODEL", "gpt-5-mini")

# User-facing model catalog. provider=None ("iema") means auto-route via the default path.
# max_tokens: Claude 5 / Sonnet 5 run adaptive thinking by default, and thinking
# shares the max_tokens budget with the answer — the 4096 default truncates them.
# `credits` = credits charged per chat message on that model (multiplies the admin-editable
# `chat_message` base price, default 1). Heavier models cost us more per call, so they cost
# more credits. `premium` models are open to anyone who has ever paid (see user_allows_premium).
MODEL_CATALOG = [
    {"id": "iema",                       "provider": None,        "name": "IEMA Knowledge Engine", "label": "Recommended", "description": "Smart auto-routing (recommended)", "credits": 1},
    # Anthropic
    {"id": "claude-haiku-4-5-20251001",  "provider": "anthropic", "name": "Claude Haiku 4.5",      "label": "Fast",     "description": "Quick everyday answers", "default": True, "credits": 1},
    {"id": "claude-haiku-5-5",           "provider": "anthropic", "name": "Claude Haiku 5.5",      "label": "Fast",     "description": "Newest fast Claude model", "credits": 1},
    {"id": "claude-sonnet-4-6",          "provider": "anthropic", "name": "Claude Sonnet 4.6",     "label": "Balanced", "description": "Deeper reasoning, still snappy", "premium": True, "credits": 3},
    {"id": "claude-sonnet-5",            "provider": "anthropic", "name": "Claude Sonnet 5",       "label": "Smart",    "description": "Near-flagship quality, Sonnet speed", "max_tokens": 32000, "premium": True, "credits": 5},
    {"id": "claude-sonnet-5-5",          "provider": "anthropic", "name": "Claude Sonnet 5.5",     "label": "Smart",    "description": "Newest Sonnet: strong and quick", "max_tokens": 32000, "premium": True, "credits": 5},
    {"id": "claude-opus-5",              "provider": "anthropic", "name": "Claude Opus 5",         "label": "Flagship", "description": "Deepest reasoning & long context", "max_tokens": 32000, "premium": True, "credits": 10},
    {"id": "claude-opus-5-5",            "provider": "anthropic", "name": "Claude Opus 5.5",       "label": "Flagship", "description": "Newest Opus for the hardest work", "max_tokens": 32000, "premium": True, "credits": 10},
    {"id": "claude-fable-5-2",           "provider": "anthropic", "name": "Claude Fable 5.2",      "label": "Flagship", "description": "Anthropic's newest top model", "max_tokens": 32000, "premium": True, "credits": 10},
    # OpenAI
    {"id": "gpt-5.5",                    "provider": "openai",    "name": "GPT-5.5",               "label": "Flagship", "description": "OpenAI's most capable model", "premium": True, "credits": 10},
    {"id": "gpt-5.4",                    "provider": "openai",    "name": "GPT-5.4",               "label": "Smart",    "description": "Strong reasoning for complex work", "premium": True, "credits": 5},
    {"id": "gpt-5.2",                    "provider": "openai",    "name": "GPT-5.2",               "label": "Smart",    "description": "Reliable all-round reasoning", "premium": True, "credits": 5},
    {"id": "gpt-5.1",                    "provider": "openai",    "name": "GPT-5.1",               "label": "Balanced", "description": "Good quality at a lower cost", "premium": True, "credits": 3},
    {"id": "gpt-5",                      "provider": "openai",    "name": "GPT-5",                 "label": "Powerful", "description": "Hardest tasks & long context", "premium": True, "credits": 5},
    {"id": "o3",                         "provider": "openai",    "name": "OpenAI o3",             "label": "Reasoning", "description": "Step-by-step reasoning for maths and logic", "premium": True, "credits": 5},
    {"id": "gpt-4.1",                    "provider": "openai",    "name": "GPT-4.1",               "label": "Balanced", "description": "Fast, strong at code and long documents", "premium": True, "credits": 3},
    {"id": "gpt-4o",                     "provider": "openai",    "name": "GPT-4o",                "label": "Balanced", "description": "Fast multimodal model", "premium": True, "credits": 3},
    {"id": "gpt-5.4-mini",               "provider": "openai",    "name": "GPT-5.4 mini",          "label": "Quick",    "description": "Newer lightweight model", "credits": 1},
    {"id": "gpt-5-mini",                 "provider": "openai",    "name": "GPT-5 mini",            "label": "Quick",    "description": "Lightweight versatile model", "credits": 1},
    {"id": "gpt-5.4-nano",               "provider": "openai",    "name": "GPT-5.4 nano",          "label": "Cheapest", "description": "Simple tasks at the lowest cost", "max_tokens": 16000, "credits": 1},
    {"id": "gpt-5-nano",                 "provider": "openai",    "name": "GPT-5 nano",            "label": "Cheapest", "description": "Simple tasks at the lowest cost", "max_tokens": 16000, "credits": 1},
    {"id": "gpt-4.1-mini",               "provider": "openai",    "name": "GPT-4.1 mini",          "label": "Snappy",   "description": "Fast replies, no reasoning delay", "credits": 1},
    {"id": "gpt-4o-mini",                "provider": "openai",    "name": "GPT-4o mini",           "label": "Snappy",   "description": "Fast, low-cost multimodal model", "credits": 1},
    # Google
    {"id": "gemini-2.5-pro",             "provider": "google",    "name": "Gemini 2.5 Pro",        "label": "Smart",    "description": "Google's deep-reasoning model", "premium": True, "credits": 5},
    {"id": "gemini-3.8-flash",           "provider": "google",    "name": "Gemini 3.8 Flash",      "label": "Balanced", "description": "Google's newest fast model", "premium": True, "credits": 2},
    {"id": "gemini-3.7-flash",           "provider": "google",    "name": "Gemini 3.7 Flash",      "label": "Versatile", "description": "Fast multimodal model", "credits": 1},
    {"id": "gemini-3.6-flash",           "provider": "google",    "name": "Gemini 3.6 Flash",      "label": "Versatile", "description": "Google's fast multimodal model", "credits": 1},
    {"id": "gemini-3.5-flash",           "provider": "google",    "name": "Gemini 3.5 Flash",      "label": "Versatile", "description": "Dependable fast model", "credits": 1},
    {"id": "gemini-2.5-flash",           "provider": "google",    "name": "Gemini 2.5 Flash",      "label": "Economy",  "description": "Low-cost general model", "credits": 1},
    {"id": "gemini-3.5-flash-lite",      "provider": "google",    "name": "Gemini 3.5 Flash Lite", "label": "Economy",  "description": "Lowest-cost Google model", "credits": 1},
    {"id": "gemini-3.1-flash-lite",      "provider": "google",    "name": "Gemini 3.1 Flash Lite", "label": "Economy",  "description": "Lightweight Google model", "credits": 1},
]
_MODEL_BY_ID = {m["id"]: m for m in MODEL_CATALOG}


def resolve_provider_model(model_id: Optional[str]):
    """Map a catalog model id to (provider, model). Returns None for auto-route (iema/unknown)."""
    sel = _MODEL_BY_ID.get(model_id)
    if sel and sel["provider"]:
        return sel["provider"], sel["id"]
    return None


def model_credit_weight(model_id: Optional[str]) -> float:
    """Credits-per-message multiplier for a model id (1 for unknown ids and auto-routing)."""
    sel = _MODEL_BY_ID.get(model_id or "")
    try:
        return max(1.0, float(sel.get("credits", 1))) if sel else 1.0
    except (TypeError, ValueError):
        return 1.0


def max_tokens_for(model: str) -> Optional[int]:
    """Per-model output budget, or None to use the client default."""
    sel = _MODEL_BY_ID.get(model)
    return sel.get("max_tokens") if sel else None


# The Settings page's ai_provider preference decides which catalog row the model pickers
# preselect. All four pickers (web Chat/Studio, mobile Chat/Studio) key off the `default`
# flag served by GET /chat/models, so resolving it here covers every one of them with no
# client change.
_PREF_PROVIDER = {"claude": "anthropic", "openai": "openai"}


def default_model_id(ai_provider: Optional[str]) -> Optional[str]:
    """Catalog id to preselect for this preference, or None to keep the static default.

    Only non-premium rows are eligible: a free user must never be preselected onto a locked
    option, and the mobile pickers don't filter `locked` at all.
    """
    want = _PREF_PROVIDER.get(ai_provider or "")
    if not want:
        return None  # iema / auto / unset → the catalog's own default
    return next((m["id"] for m in MODEL_CATALOG
                 if m.get("provider") == want and not m.get("premium")), None)


# ---- premium (paid-plan-only) models -------------------------------------
# The high-cost models burn several times the tokens of Haiku/mini for the same
# flat credit price, so they are reserved for paid plans and admins.
PREMIUM_MODEL_IDS = frozenset(m["id"] for m in MODEL_CATALOG if m.get("premium"))


def is_premium_model(model_id: Optional[str]) -> bool:
    return model_id in PREMIUM_MODEL_IDS


def plan_allows_premium(plan: dict, role: Optional[str] = None) -> bool:
    """Paid plans and admins only. Unknown/missing plan is treated as free."""
    if role == "admin":
        return True
    return not bool((plan or {}).get("is_free", True))


async def user_has_paid(user_id: str) -> bool:
    """True once the user has paid for anything: a completed payment (Razorpay or store), or
    purchased credits in their wallet. Packs and pay-as-you-go are the only things sold, so
    this, not the legacy subscription plan, is what "paying user" means."""
    from db import db
    if await db["payment_transactions"].find_one(
            {"user_id": user_id, "status": {"$in": ["paid", "completed", "success"]}}, {"_id": 1}):
        return True
    if await db["iap_receipts"].find_one({"user_id": user_id}, {"_id": 1}):
        return True
    wallet = await db["wallets"].find_one({"user_id": user_id}, {"purchased_credits": 1})
    return bool(wallet and float(wallet.get("purchased_credits") or 0) > 0)


async def user_allows_premium(user_id: str, role: Optional[str] = None) -> bool:
    """Every listed model is open to admins, paid-plan users, and anyone who has ever paid."""
    if role == "admin":       # skip the DB read for admins
        return True
    from services.pricing_engine import get_user_plan
    if plan_allows_premium(await get_user_plan(user_id), role):
        return True
    return await user_has_paid(user_id)


async def ensure_premium_access(user_id: str, role: Optional[str],
                                premium: bool, name: str) -> None:
    """Raise 403 when a free-plan user reaches for a premium chat/image/video model.

    The one place the paid boundary is enforced. Pickers also grey these out, but
    that is cosmetic — this is what actually stops the spend.
    """
    if not premium:
        return
    if await user_allows_premium(user_id, role):
        return
    from fastapi import HTTPException
    raise HTTPException(403, f"{name} unlocks with your first purchase. Add credits (any pack or pay as you go) to use every model.")


async def ensure_model_allowed(user_id: str, role: Optional[str], model_id: Optional[str]) -> None:
    """Chat-catalog wrapper around ensure_premium_access()."""
    await ensure_premium_access(
        user_id, role, is_premium_model(model_id),
        (_MODEL_BY_ID.get(model_id) or {}).get("name", model_id),
    )

SYSTEM_PROMPT = (
    "You are IEMA.ai, a premium AI assistant. Be concise, helpful, and precise. "
    "Format responses in markdown when useful. Use fenced code blocks with language for code."
)


async def _connector_hint_block(user_id: str) -> str:
    """Tells the model what third-party services the user *could* connect.

    Only called on the no-tools chat path (routers/chat_routes.py only takes
    this path when the user has zero enabled connectors — see
    services.mcp.orchestrator_service.user_has_enabled_connectors), so a user
    with tools active never sees this; they get the tool-loop's own
    connector-aware prompt instead (services/mcp/orchestrator_service.py).
    """
    from db import mcp_connections_col
    from services.mcp.registry import connector_catalog_summary
    connected_ids = {
        d["connector_id"] async for d in
        mcp_connections_col.find({"user_id": user_id, "enabled": {"$ne": False}}, {"connector_id": 1})
    }
    catalog = connector_catalog_summary(connected_ids)
    return (
        "CONNECTABLE THIRD-PARTY SERVICES — this conversation currently has no active tool access. If the "
        "user asks for something one of these services would do (send a Slack message, check Gmail, create "
        "a Jira ticket, etc.), tell them plainly to connect it, and give them a markdown link to the "
        "Connectors page exactly like this: [Connectors page](/connectors) — don't pretend to do it, refuse "
        "vaguely, or ignore the request:\n" + catalog
    )


async def _build_chat(session_id: str, provider: str, model: str, user_id: Optional[str] = None,
                      can_ask: bool = False) -> LlmChat:
    system = with_capability(SYSTEM_PROMPT)
    if can_ask:
        system += CLARIFY_RULE
    if user_id:
        try:
            if block := await instructions_block_for(user_id):
                system += "\n\n" + block
        except Exception:
            logger.warning("Failed to load custom instructions", exc_info=True)
        try:
            system += "\n\n" + await _connector_hint_block(user_id)
        except Exception:
            logger.warning("Failed to build connector hint block", exc_info=True)
    chat = LlmChat(
        session_id=session_id,
        system_message=system,
    ).with_model(provider, model, max_tokens=max_tokens_for(model))
    return chat


async def _url_to_base64(url: str) -> Optional[str]:
    """Fetch an image URL and return base64-encoded content."""
    try:
        async with httpx.AsyncClient(timeout=15) as http:
            r = await http.get(url)
            if r.status_code == 200:
                return base64.b64encode(r.content).decode("ascii")
    except Exception as e:
        logger.warning(f"Failed fetching image {url}: {e}")
    return None


async def _stream_with_questions(chat: LlmChat, prompt: str, provider: str, model: str) -> AsyncGenerator[Dict, None]:
    """One streamed Claude reply that may end in an ask_user call: the text streams as usual, and a
    valid question becomes a "question" event (the reply then reads as a lead-in to the options)."""
    resp = None
    streamed = ""
    async for kind, payload in chat.stream_with_tools([{"role": "user", "content": prompt}], [ASK_USER_TOOL]):
        if kind == "delta":
            streamed += payload
            yield {"type": "delta", "content": payload}
        else:
            resp = payload
    blocks = list(getattr(resp, "content", None) or [])
    text = streamed or "\n".join(b.text for b in blocks if getattr(b, "type", None) == "text").strip()
    asked = next(((b, qs) for b in blocks
                  if getattr(b, "type", None) == "tool_use" and b.name == ASK_USER_TOOL_NAME
                  and (qs := normalize_questions(b.input))), None)
    if not text:
        text = ASK_USER_DEFAULT_LEAD_IN if asked else "I wasn't able to produce a response — please try rephrasing your request."
    if not streamed:
        yield {"type": "delta", "content": text}
    if asked:
        yield {"type": "question", "id": asked[0].id, "questions": asked[1]}
    yield {"type": "done", "content": text, "provider": provider, "model": model}


async def stream_ai_response(
    session_id: str,
    user_message: str,
    history: List[Dict],
    model_override: Optional[str] = None,
    attachments: Optional[List[Dict]] = None,
    user_id: Optional[str] = None,
) -> AsyncGenerator[Dict, None]:
    """
    Stream tokens from AI. Yields dicts: {"type": "meta"|"delta"|"done"|"error", ...}
    attachments: list of {"url": ..., "content_type": "image/png"} — fetched and passed as base64.
    user_id: when given, the system prompt gets a connector-aware hint block (see
    _connector_hint_block) — optional so other callers of stream_ai_response are unaffected.
    """
    tried = []
    primary = resolve_provider_model(model_override) or (DEFAULT_PROVIDER, DEFAULT_MODEL)
    providers_to_try = [primary]
    if (FALLBACK_PROVIDER, FALLBACK_MODEL) != primary:  # dedupe when user picked the fallback
        providers_to_try.append((FALLBACK_PROVIDER, FALLBACK_MODEL))

    # Preload attachments to base64 once
    image_contents = []
    if attachments:
        for att in attachments:
            if not att.get("content_type", "").startswith("image/"):
                continue
            b64 = await _url_to_base64(att["url"]) if att.get("url") else None
            if b64:
                image_contents.append(ImageContent(image_base64=b64))

    for provider, model in providers_to_try:
        tried.append(f"{provider}:{model}")
        try:
            # Claude (without images, which the tool call can't carry) may ask the user to choose
            # when a request is too vague; everything else takes the original single-call path.
            can_ask = provider == "anthropic" and not image_contents
            chat = await _build_chat(session_id, provider, model, user_id=user_id, can_ask=can_ask)
            prefix = _history_prefix(history)
            final_text = (prefix + "\n\nUser: " + user_message) if prefix else user_message
            yield {"type": "meta", "provider": provider, "model": model}
            if can_ask:
                async for evt in _stream_with_questions(chat, final_text, provider, model):
                    yield evt
                return
            um = UserMessage(text=final_text, file_contents=image_contents or None)
            full_text = ""
            async for event in chat.stream_message(um):
                if isinstance(event, TextDelta):
                    full_text += event.content
                    yield {"type": "delta", "content": event.content}
                elif isinstance(event, StreamDone):
                    break
            yield {"type": "done", "content": full_text, "provider": provider, "model": model}
            return
        except Exception as e:
            logger.exception(f"AI provider {provider} failed: {e}")
            yield {"type": "warn", "message": f"Provider {provider} failed, switching..."}
            continue

    yield {"type": "error", "message": f"All AI providers failed. Tried: {', '.join(tried)}"}


def _history_prefix(history: List[Dict], max_msgs: int = 10) -> str:
    if not history:
        return ""
    recent = history[-max_msgs:]
    lines = []
    for m in recent:
        role = "User" if m.get("role") == "user" else "Assistant"
        lines.append(f"{role}: {m.get('content', '')}")
    return "Previous conversation:\n" + "\n".join(lines)


def demo() -> None:
    """Offline self-check: python -m services.ai_service"""
    # Preference → preselected catalog row
    assert default_model_id("claude") == "claude-haiku-4-5-20251001"
    assert default_model_id("openai") == "gpt-5-mini"
    # iema / auto / unset / junk all fall through to the catalog's own `default` flag
    for pref in ("iema", "auto", "", None, "garbage"):
        assert default_model_id(pref) is None, pref

    # Whatever a preference resolves to must be a real, usable row — this is the assertion
    # that catches a phantom id like gpt-4o-mini, which is not in the catalog at all.
    for pref in ("claude", "openai"):
        mid = default_model_id(pref)
        row = _MODEL_BY_ID.get(mid)
        assert row is not None, f"{pref} → {mid} is not in MODEL_CATALOG"
        assert not row.get("premium"), f"{pref} → {mid} is premium; free users would be locked out"
        assert resolve_provider_model(mid) == (row["provider"], mid), mid

    # Exactly one static default, so the fall-through case is unambiguous
    assert sum(1 for m in MODEL_CATALOG if m.get("default")) == 1

    print("ai_service demo OK")


if __name__ == "__main__":
    demo()
