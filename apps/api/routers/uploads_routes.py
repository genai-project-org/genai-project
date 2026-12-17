"""File upload routes."""
import os
import logging
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File
from auth import get_current_user
from models import User
from services.storage_service import upload_bytes, get_signed_url, is_configured
from services.documents import DocumentError, MAX_UPLOAD_BYTES as MAX_DOC_BYTES, read_document
from db import chat_documents_col
from db import now_utc

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/uploads", tags=["uploads"])

MAX_SIZE = 8 * 1024 * 1024  # 8 MB
ALLOWED_IMAGE_TYPES = {"image/png", "image/jpeg", "image/webp", "image/gif"}


@router.post("/image")
async def upload_image(file: UploadFile = File(...), user: User = Depends(get_current_user)):
    if not is_configured():
        raise HTTPException(500, "Storage not configured")
    if file.content_type not in ALLOWED_IMAGE_TYPES:
        raise HTTPException(400, "Unsupported image type. Use PNG, JPEG, WEBP or GIF.")
    # Read up to MAX_SIZE+1 to detect oversize files without buffering entire hostile upload
    data = await file.read(MAX_SIZE + 1)
    if len(data) > MAX_SIZE:
        raise HTTPException(400, "File too large. Max 8MB.")
    if len(data) == 0:
        raise HTTPException(400, "Empty file")
    key = await upload_bytes(data, file.filename or "image.png", file.content_type, folder=f"chat/{user.id}")
    url = get_signed_url(key, expires_in=60 * 60 * 24)  # 24h
    return {
        "key": key,
        "url": url,
        "content_type": file.content_type,
        "size": len(data),
        "filename": file.filename,
    }


@router.post("/document")
async def upload_document(file: UploadFile = File(...), user: User = Depends(get_current_user)):
    """A PDF, Word/PowerPoint/Excel or text/code file for the chat. Its text is extracted now (text in
    scanned pages and embedded pictures is read with OCR) and kept in Mongo, so this
    needs no file storage; the chat later shows the text to the model."""
    data = await file.read(MAX_DOC_BYTES + 1)
    if len(data) > MAX_DOC_BYTES:
        raise HTTPException(400, "File too large. Max 8MB.")
    try:
        text, truncated, pictures = await read_document(file.filename or "", file.content_type or "", data)
    except DocumentError as e:
        raise HTTPException(400, str(e))
    filename = (file.filename or "document")[:200]
    res = await chat_documents_col.insert_one({
        "user_id": user.id, "filename": filename, "content_type": file.content_type or "",
        "text": text, "truncated": truncated, "chars": len(text), "created_at": now_utc().isoformat(),
    })
    return {
        "doc_id": str(res.inserted_id), "kind": "document", "filename": filename,
        "content_type": file.content_type or "", "chars": len(text), "truncated": truncated,
        "ocr_pictures": pictures,   # how many pictures/scanned pages had their text read
        "preview": text[:300],   # a snippet for the attach card; the full text stays on the server
    }
