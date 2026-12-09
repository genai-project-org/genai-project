"""AI Workspace pause switch.

WORKSPACE_PAUSED=true in the environment takes the Workspace down: no new
messages, no orchestration runs, no charges. Conversations, connections and
credits are untouched, and the rest of the product keeps working. Set it back
to false (and flip the web/mobile switches in their config/features.js) to
bring the Workspace back.
"""
import os

from fastapi import HTTPException, status

WORKSPACE_PAUSED_MESSAGE = (
    "AI Workspace is taking a short break. We'll be back very soon, with more connectors and tools."
)


def workspace_paused() -> bool:
    """WORKSPACE_PAUSED=true in the environment takes the Workspace down: no new messages, no charges."""
    return os.environ.get("WORKSPACE_PAUSED", "false").strip().lower() in ("1", "true", "yes", "on")


def ensure_workspace_open() -> None:
    if workspace_paused():
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, WORKSPACE_PAUSED_MESSAGE)
