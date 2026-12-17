"""Chat/AI Workspace routes with streaming."""
import os
import asyncio
import secrets
import json
import logging
from typing import Optional
from fastapi import APIRouter, HTTPException, Depends, Request, status
from fastapi.responses import StreamingResponse
from bson import ObjectId
from auth import get_current_user
from db import conversations_col, messages_col, ai_requests_col, chat_documents_col, users_col, now_iso
from models import (
    SendMessageRequest, RenameConversationRequest, MessageFeedbackRequest, CustomInstructionsRequest, Conversation, Message, User
)
from services.credit_service import has_credits, deduct_credits
from services.documents import build_document_block
from services.pricing_engine import spend, resolve_cost
from services.ai_service import (
    stream_ai_response, MODEL_CATALOG, ensure_model_allowed, is_premium_model,
    user_allows_premium, default_model_id, model_credit_weight,
)
from services.mcp.orchestrator_service import stream_prompt_with_tools, user_has_enabled_connectors
from services.workspace_status import ensure_workspace_open
from services.chat_title import maybe_retitle
from services import custom_instructions as ci

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/chat", tags=["chat"])

# Strong references to fire-and-forget tasks, so they aren't garbage-collected mid-run.
_background_tasks: set = set()


def _run_in_background(coro) -> None:
    task = asyncio.create_task(coro)
    _background_tasks.add(task)
    task.add_done_callback(_background_tasks.discard)


def _pick_response_stream(user: User, conv_id: str, req: SendMessageRequest, history: list, has_tools: bool):
    """Routes to the MCP tool-loop when the user has any enabled connector,
    otherwise the plain single-call path — both yield the same event shape
    ({"type": "meta"/"delta"/"done"/"error", ...}), so everything below
    (persistence, billing, conversation/ai_requests logging) needs no change
    regardless of which one actually ran.
    """
    if has_tools:
        return stream_prompt_with_tools(user.id, conv_id, req.content, history, model=req.model, mentions=req.mentions)
    return stream_ai_response(conv_id, req.content, history, req.model, attachments=req.attachments, user_id=user.id)

async def _with_documents(req: SendMessageRequest, user_id: str, history_docs: list) -> SendMessageRequest:
    """The request as the MODEL should see it: the text of every PDF/text file attached anywhere in
    this conversation goes in front of the user's message, so follow-up questions still have it.
    Only the model's copy changes; what is saved and shown stays exactly what the user typed."""
    ids: list = []
    for d in history_docs:
        for a in d.get("attachments") or []:
            if a.get("doc_id") and a["doc_id"] not in ids:
                ids.append(a["doc_id"])
    oids = []
    for i in ids:
        try:
            oids.append(ObjectId(i))
        except Exception:
            continue          # a made-up id: ignore it
    if not oids:
        return req
    found = {str(d["_id"]): d async for d in chat_documents_col.find({"_id": {"$in": oids}, "user_id": user_id})}
    block = build_document_block([found[str(o)] for o in oids if str(o) in found])
    return req.model_copy(update={"content": block + req.content}) if block else req


def _history_item(doc: dict) -> dict:
    """A stored message as the model sees it. A reply that asked the user to choose carries its
    question as structured data, not text, so spell it out; otherwise the user's answer ("Web")
    would arrive with no hint of what it answers."""
    content = doc["content"]
    asked = (doc.get("question") or {}).get("questions") or []
    if asked:
        lines = [f"- {q['question']} (options: {', '.join(q['options'])})" for q in asked]
        content = f"{content}\n\n[I asked the user to choose:]\n" + "\n".join(lines)
    return {"role": doc["role"], "content": content}


CREDIT_COST_MESSAGE = float(os.environ.get("CREDIT_COST_MESSAGE", "1"))


@router.get("/models")
async def list_models(user: User = Depends(get_current_user)):
    # `locked` is per-caller so the picker can grey out what this plan cannot use.
    may_use_premium = await user_allows_premium(user.id, user.role)
    # `default` follows the user's Settings → AI provider choice, so the picker preselects a
    # model from the provider they asked for. None (iema/auto) keeps the catalog's own flag.
    pref_id = default_model_id(user.ai_provider)
    return {"items": [{
        "id": m["id"], "name": m["name"], "label": m["label"],
        "description": m["description"],
        "default": (m["id"] == pref_id) if pref_id else m.get("default", False),
        "premium": bool(m.get("premium")),
        "locked": bool(m.get("premium")) and not may_use_premium,
    } for m in MODEL_CATALOG]}


@router.get("/conversations")
async def list_conversations(user: User = Depends(get_current_user), limit: int = 100, skip: int = 0):
    cursor = conversations_col.find({"user_id": user.id}).sort([("pinned", -1), ("updated_at", -1)]).skip(skip).limit(limit)
    items = []
    async for doc in cursor:
        doc["id"] = str(doc.pop("_id"))
        items.append(doc)
    return {"items": items}


@router.post("/conversations")
async def create_conversation(user: User = Depends(get_current_user)):
    conv = Conversation(user_id=user.id, title="New Chat")
    result = await conversations_col.insert_one(conv.to_mongo())
    conv.id = str(result.inserted_id)
    return conv.model_dump()


@router.get("/conversations/{conv_id}")
async def get_conversation(conv_id: str, user: User = Depends(get_current_user)):
    try:
        doc = await conversations_col.find_one({"_id": ObjectId(conv_id), "user_id": user.id})
    except Exception:
        doc = None
    if not doc:
        raise HTTPException(404, "Conversation not found")
    doc["id"] = str(doc.pop("_id"))
    # fetch messages
    msg_cursor = messages_col.find({"conversation_id": conv_id}).sort("created_at", 1)
    msgs = []
    async for m in msg_cursor:
        m["id"] = str(m.pop("_id"))
        msgs.append(m)
    return {"conversation": doc, "messages": msgs}


@router.patch("/conversations/{conv_id}")
async def rename_conversation(conv_id: str, req: RenameConversationRequest, user: User = Depends(get_current_user)):
    try:
        result = await conversations_col.update_one(
            {"_id": ObjectId(conv_id), "user_id": user.id},
            {"$set": {"title": req.title, "updated_at": now_iso()}},
        )
    except Exception:
        raise HTTPException(400, "Invalid conversation id")
    if result.matched_count == 0:
        raise HTTPException(404, "Not found")
    return {"ok": True}


async def _own_conversation(conv_id: str, user: User) -> dict:
    try:
        doc = await conversations_col.find_one({"_id": ObjectId(conv_id), "user_id": user.id})
    except Exception:
        doc = None
    if not doc:
        raise HTTPException(404, "Conversation not found")
    return doc


def _share_state(doc: dict) -> dict:
    token = doc.get("share_token")
    if not token or not doc.get("shared_at"):
        return {"shared": False}
    return {"shared": True, "token": token, "path": f"/s/{token}", "shared_at": doc["shared_at"]}


@router.get("/conversations/{conv_id}/share")
async def get_share(conv_id: str, user: User = Depends(get_current_user)):
    return _share_state(await _own_conversation(conv_id, user))


@router.post("/conversations/{conv_id}/share")
async def make_or_update_share(conv_id: str, user: User = Depends(get_current_user)):
    """Create a read-only public link, or (if one exists) move its snapshot up to now. The address stays."""
    doc = await _own_conversation(conv_id, user)
    if not await messages_col.find_one({"conversation_id": conv_id, "role": {"$in": ["user", "assistant"]}}):
        raise HTTPException(400, "There's nothing to share yet — send a message first")
    token = doc.get("share_token") or secrets.token_urlsafe(16)
    shared_at = now_iso()
    await conversations_col.update_one({"_id": doc["_id"]}, {"$set": {"share_token": token, "shared_at": shared_at}})
    return _share_state({"share_token": token, "shared_at": shared_at})


@router.delete("/conversations/{conv_id}/share")
async def stop_sharing(conv_id: str, user: User = Depends(get_current_user)):
    doc = await _own_conversation(conv_id, user)
    await conversations_col.update_one({"_id": doc["_id"]}, {"$unset": {"share_token": "", "shared_at": ""}})
    return {"shared": False}


@router.post("/conversations/{conv_id}/pin")
async def toggle_pin(conv_id: str, user: User = Depends(get_current_user)):
    doc = await conversations_col.find_one({"_id": ObjectId(conv_id), "user_id": user.id})
    if not doc:
        raise HTTPException(404, "Not found")
    new_pinned = not doc.get("pinned", False)
    await conversations_col.update_one({"_id": ObjectId(conv_id)}, {"$set": {"pinned": new_pinned, "updated_at": now_iso()}})
    return {"pinned": new_pinned}


@router.delete("/conversations/{conv_id}")
async def delete_conversation(conv_id: str, user: User = Depends(get_current_user)):
    await conversations_col.delete_one({"_id": ObjectId(conv_id), "user_id": user.id})
    await messages_col.delete_many({"conversation_id": conv_id})
    return {"ok": True}


@router.get("/instructions")
async def get_custom_instructions(user: User = Depends(get_current_user)):
    return {"text": await ci.get_text(user.id), "max_chars": ci.MAX_CHARS}


@router.put("/instructions")
async def set_custom_instructions(req: CustomInstructionsRequest, user: User = Depends(get_current_user)):
    text = ci.clean(req.text)
    await users_col.update_one({"_id": ObjectId(user.id)}, {"$set": {"custom_instructions": text, "updated_at": now_iso()}})
    return {"text": text, "max_chars": ci.MAX_CHARS}


@router.post("/messages/{message_id}/flag")
async def toggle_message_flag(message_id: str, user: User = Depends(get_current_user)):
    """Toggle a personal bookmark on one of the user's own messages."""
    try:
        msg = await messages_col.find_one({"_id": ObjectId(message_id), "user_id": user.id})
    except Exception:
        raise HTTPException(400, "Invalid message id")
    if not msg:
        raise HTTPException(404, "Message not found")
    flagged = not msg.get("flagged", False)
    await messages_col.update_one({"_id": msg["_id"]}, {"$set": {"flagged": flagged}})
    return {"flagged": flagged}


@router.post("/messages/{message_id}/feedback")
async def set_message_feedback(message_id: str, req: MessageFeedbackRequest, user: User = Depends(get_current_user)):
    """Thumbs up/down on one of the user's own assistant replies; null clears it."""
    try:
        msg = await messages_col.find_one({"_id": ObjectId(message_id), "user_id": user.id})
    except Exception:
        raise HTTPException(400, "Invalid message id")
    if not msg:
        raise HTTPException(404, "Message not found")
    if msg.get("role") != "assistant":
        raise HTTPException(400, "Only assistant replies can be rated")
    await messages_col.update_one({"_id": msg["_id"]}, {"$set": {"feedback": req.value}})
    return {"feedback": req.value}


@router.get("/flagged")
async def list_flagged(limit: int = 50, user: User = Depends(get_current_user)):
    """The user's flagged prompts, newest first — backs the Flagged Prompts sidebar list.

    ponytail: unindexed find on `messages`; add a {user_id, flagged} compound index if the
    collection grows enough for this to show up in profiling.
    """
    cursor = messages_col.find({"user_id": user.id, "flagged": True}).sort("created_at", -1).limit(min(limit, 200))
    items = [{
        "id": str(d["_id"]), "conversation_id": d.get("conversation_id"),
        "role": d.get("role"), "content": d.get("content", ""),
        "created_at": d.get("created_at"),
    } async for d in cursor]
    return {"items": items}


@router.delete("/conversations/{conv_id}/messages/{message_id}")
async def delete_from_message(conv_id: str, message_id: str, user: User = Depends(get_current_user)):
    """Delete `message_id` and every message after it in the conversation.

    Backs "edit prompt": the client truncates here, then re-sends the edited text through
    /chat/stream, which appends a fresh exchange. That keeps editing on the normal send path,
    so streaming, billing and history need no special cases.
    """
    try:
        conv = await conversations_col.find_one({"_id": ObjectId(conv_id), "user_id": user.id})
        msg = await messages_col.find_one({"_id": ObjectId(message_id), "conversation_id": conv_id})
    except Exception:
        raise HTTPException(400, "Invalid conversation or message id")
    if not conv:
        raise HTTPException(404, "Conversation not found")
    if not msg:
        raise HTTPException(404, "Message not found")

    # created_at is an ISO-8601 UTC string with microseconds (db.now_iso), which sorts
    # lexicographically the same way it sorts chronologically — the same ordering
    # get_conversation already relies on.
    result = await messages_col.delete_many({
        "conversation_id": conv_id,
        "created_at": {"$gte": msg["created_at"]},
    })
    await conversations_col.update_one({"_id": ObjectId(conv_id)}, {"$set": {"updated_at": now_iso()}})
    return {"deleted": result.deleted_count}


@router.post("/stream")
async def stream_message(req: SendMessageRequest, user: User = Depends(get_current_user)):
    """SSE streaming endpoint for chat messages."""
    ensure_workspace_open()
    # Gate before anything is charged or streamed — a 403 mid-SSE is unreadable.
    await ensure_model_allowed(user.id, user.role, req.model)
    # Resolve cost dynamically via pricing engine
    msg_price = await resolve_cost("chat_message")
    img_price = await resolve_cost("chat_message_image")
    image_count = 0
    if req.attachments:
        image_count = sum(1 for a in req.attachments if (a.get("content_type") or "").startswith("image/"))
    total_cost = msg_price["credit_cost"] * model_credit_weight(req.model) + image_count * img_price["credit_cost"]
    if not await has_credits(user.id, total_cost):
        raise HTTPException(status.HTTP_402_PAYMENT_REQUIRED, "Insufficient credits. Please recharge your wallet.")

    # Get or create conversation
    conv_id = req.conversation_id
    if not conv_id:
        conv = Conversation(user_id=user.id, title=req.content[:60] or "New Chat")
        result = await conversations_col.insert_one(conv.to_mongo())
        conv_id = str(result.inserted_id)
    else:
        try:
            existing = await conversations_col.find_one({"_id": ObjectId(conv_id), "user_id": user.id})
        except Exception:
            existing = None
        if not existing:
            raise HTTPException(404, "Conversation not found")

    # Save user message
    user_msg = Message(
        conversation_id=conv_id,
        user_id=user.id,
        role="user",
        content=req.content,
        attachments=req.attachments or [],
    )
    user_result = await messages_col.insert_one(user_msg.to_mongo())
    user_msg.id = str(user_result.inserted_id)

    # Load history
    history_docs = await messages_col.find({"conversation_id": conv_id}).sort("created_at", 1).to_list(50)
    history = [_history_item(d) for d in history_docs[:-1]]  # exclude the just-inserted user msg from prefix
    has_tools = bool(req.mentions) or await user_has_enabled_connectors(user.id)
    model_req = await _with_documents(req, user.id, history_docs)

    async def event_stream():
        yield f"data: {json.dumps({'type': 'conversation', 'conversation_id': conv_id, 'user_message_id': user_msg.id})}\n\n"
        provider = None
        model = None
        full_text = ""
        plan_evt = None
        question_evt = None
        steps_by_id = {}
        try:
            async for evt in _pick_response_stream(user, conv_id, model_req, history, has_tools):
                if evt["type"] == "meta":
                    provider = evt["provider"]
                    model = evt["model"]
                    yield f"data: {json.dumps(evt)}\n\n"
                elif evt["type"] == "delta":
                    full_text += evt["content"]
                    yield f"data: {json.dumps(evt)}\n\n"
                elif evt["type"] == "done":
                    full_text = evt.get("content", full_text) or full_text
                    yield f"data: {json.dumps({'type': 'done'})}\n\n"
                    break
                elif evt["type"] in ("tool_status", "plan", "step"):
                    # Orchestration timeline events: forwarded live, and plan/steps are kept so the
                    # saved reply can re-render its timeline when the conversation is reopened.
                    if evt["type"] == "plan":
                        plan_evt = {"text": evt["text"], "items": evt["items"]}
                    elif evt["type"] == "step":
                        steps_by_id[evt["id"]] = {k: v for k, v in evt.items() if k != "type"}
                    yield f"data: {json.dumps(evt)}\n\n"
                elif evt["type"] == "question":
                    # The model asked the user to choose: forwarded live and kept on the saved reply,
                    # so reopening the conversation re-renders the card.
                    question_evt = {"questions": evt["questions"]}
                    yield f"data: {json.dumps(evt)}\n\n"
                elif evt["type"] == "warn":
                    yield f"data: {json.dumps(evt)}\n\n"
                elif evt["type"] == "error":
                    yield f"data: {json.dumps(evt)}\n\n"
                    break

            if full_text:
                # Save assistant message
                asst_msg = Message(
                    conversation_id=conv_id,
                    user_id=user.id,
                    role="assistant",
                    content=full_text,
                    provider=provider,
                    model=model,
                    credits_used=total_cost,
                    plan=plan_evt,
                    question=question_evt,
                    steps=[s for s in steps_by_id.values() if s["status"] in ("done", "failed", "needs_connect", "awaiting_confirm")],
                )
                asst_res = await messages_col.insert_one(asst_msg.to_mongo())
                # Central spend (window + wallet + provider tracking)
                # Carry the post-charge balance out to the `saved` event below: this endpoint
                # is consumed by raw fetch, so it bypasses the axios interceptor that keeps
                # the wallet counter fresh everywhere else. Stays None if the spend is
                # swallowed, and keeps the last good value if an image spend trips the window.
                balance = None
                try:
                    billing = await spend(user.id, "chat_message", provider_override=provider,
                                          description=f"Chat message ({model})", ref_id=conv_id,
                                          multiplier=model_credit_weight(model))
                    balance = billing["balance"]
                    if image_count:
                        for _ in range(image_count):
                            billing = await spend(user.id, "chat_message_image", provider_override=provider,
                                                  description=f"Chat image ({model})", ref_id=conv_id)
                            balance = billing["balance"]
                except HTTPException:
                    # rate-limit — already deducted via primary msg; ignore silently for chat
                    pass
                # Update conversation
                await conversations_col.update_one(
                    {"_id": ObjectId(conv_id)},
                    {"$set": {"updated_at": now_iso(), "provider_used": provider, "model_used": model}},
                )
                # Log AI request
                await ai_requests_col.insert_one({
                    "user_id": user.id,
                    "conversation_id": conv_id,
                    "provider": provider,
                    "model": model,
                    "credits_used": total_cost,
                    "created_at": now_iso(),
                })
                yield f"data: {json.dumps({'type': 'saved', 'assistant_message_id': str(asst_res.inserted_id), 'credits_used': total_cost, 'balance': balance})}\n\n"
                # Give a new chat a real title (no-op when it already has one the user chose).
                _run_in_background(maybe_retitle(conv_id, req.content, full_text))
        except Exception as e:
            logger.exception("Chat stream error")
            yield f"data: {json.dumps({'type': 'error', 'message': str(e)})}\n\n"
        yield "data: [DONE]\n\n"

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no", "Connection": "keep-alive"},
    )

@router.post("")
async def send_message(
    req: SendMessageRequest,
    request: Request,
    user: User = Depends(get_current_user),
):
    ensure_workspace_open()
    await ensure_model_allowed(user.id, user.role, req.model)
    msg_price = await resolve_cost("chat_message")
    img_price = await resolve_cost("chat_message_image")

    image_count = 0
    if req.attachments:
        image_count = sum(
            1
            for a in req.attachments
            if (a.get("content_type") or "").startswith("image/")
        )

    total_cost = msg_price["credit_cost"] * model_credit_weight(req.model) + image_count * img_price["credit_cost"]

    if not await has_credits(user.id, total_cost):
        raise HTTPException(
            status.HTTP_402_PAYMENT_REQUIRED,
            "Insufficient credits. Please recharge your wallet."
        )

    conv_id = req.conversation_id

    if not conv_id:
        conv = Conversation(
            user_id=user.id,
            title=req.content[:60] or "New Chat"
        )
        result = await conversations_col.insert_one(conv.to_mongo())
        conv_id = str(result.inserted_id)
    else:
        existing = await conversations_col.find_one(
            {
                "_id": ObjectId(conv_id),
                "user_id": user.id,
            }
        )

        if not existing:
            raise HTTPException(404, "Conversation not found")

    user_msg = Message(
        conversation_id=conv_id,
        user_id=user.id,
        role="user",
        content=req.content,
        attachments=req.attachments or [],
    )

    user_result = await messages_col.insert_one(user_msg.to_mongo())
    user_msg.id = str(user_result.inserted_id)

    history_docs = (
        await messages_col
        .find({"conversation_id": conv_id})
        .sort("created_at", 1)
        .to_list(50)
    )

    history = [_history_item(d) for d in history_docs[:-1]]

    provider = None
    model = None
    full_text = ""
    has_tools = bool(req.mentions) or await user_has_enabled_connectors(user.id)
    model_req = await _with_documents(req, user.id, history_docs)

    async for evt in _pick_response_stream(user, conv_id, model_req, history, has_tools):
        # Client tapped Stop (or otherwise dropped the connection) — bail out
        # without saving an assistant message or spending credits, instead of
        # finishing the generation server-side regardless and having it
        # reappear next time the conversation loads.
        if await request.is_disconnected():
            return {"stopped": True}

        if evt["type"] == "meta":
            provider = evt["provider"]
            model = evt["model"]

        elif evt["type"] == "delta":
            full_text += evt["content"]

        elif evt["type"] == "done":
            full_text = evt.get("content", full_text) or full_text
            break

        elif evt["type"] == "error":
            raise HTTPException(500, evt["message"])

    assistant = Message(
        conversation_id=conv_id,
        user_id=user.id,
        role="assistant",
        content=full_text,
        provider=provider,
        model=model,
        credits_used=total_cost,
    )

    result = await messages_col.insert_one(assistant.to_mongo())

    billing = await spend(
        user.id,
        "chat_message",
        provider_override=provider,
        description=f"Chat message ({model})",
        ref_id=conv_id,
        multiplier=model_credit_weight(model),
    )

    if image_count:
        for _ in range(image_count):
            billing = await spend(
                user.id,
                "chat_message_image",
                provider_override=provider,
                description=f"Chat image ({model})",
                ref_id=conv_id,
            )

    await conversations_col.update_one(
        {"_id": ObjectId(conv_id)},
        {
            "$set": {
                "updated_at": now_iso(),
                "provider_used": provider,
                "model_used": model,
            }
        },
    )

    await ai_requests_col.insert_one(
        {
            "user_id": user.id,
            "conversation_id": conv_id,
            "provider": provider,
            "model": model,
            "credits_used": total_cost,
            "created_at": now_iso(),
        }
    )

    return {
        "conversation_id": conv_id,
        "assistant_message_id": str(result.inserted_id),
        "content": full_text,
        "provider": provider,
        "model": model,
        "credits_used": total_cost,
        "balance": billing["balance"],
    }