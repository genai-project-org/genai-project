"""ask_user: lets the model ask the user to choose between options instead of guessing.

Used by both chat paths: the connector tool loop (services/mcp/orchestrator_service.py) and the
plain Claude chat (services/ai_service.py). Calling the tool ends the model's turn; the UI shows the
options and the user's pick comes back as their next message.
"""
from typing import Any, Dict, List, Optional

# ---- ask_user: let the model ask the user to choose, instead of guessing ----

ASK_USER_TOOL_NAME = "ask_user"   # no "__", so it can never collide with a namespaced connector tool
ASK_USER_DEFAULT_LEAD_IN = "I have a quick question before I continue."
MAX_QUESTIONS, MIN_OPTIONS, MAX_OPTIONS = 3, 2, 6
MAX_QUESTION_CHARS, MAX_OPTION_CHARS = 200, 80

ASK_USER_TOOL = {
    "name": ASK_USER_TOOL_NAME,
    "description": (
        "Ask the user to choose between concrete options when their request is ambiguous in a way that "
        "changes what you would do (which channel, repo, person, date, or several plausible readings) and "
        "you cannot settle it with a read-only lookup. Calling this ends your turn: the user picks (or types "
        "their own answer) and replies. Do not use it for things you can find out with tools, and do not "
        f"ask for confirmation of obvious steps. 1 to {MAX_QUESTIONS} questions, each with "
        f"{MIN_OPTIONS} to {MAX_OPTIONS} short options."
    ),
    "input_schema": {
        "type": "object",
        "properties": {
            "questions": {
                "type": "array", "minItems": 1, "maxItems": MAX_QUESTIONS,
                "items": {
                    "type": "object",
                    "properties": {
                        "question": {"type": "string", "description": "The question, one sentence."},
                        "options": {
                            "type": "array", "items": {"type": "string"},
                            "minItems": MIN_OPTIONS, "maxItems": MAX_OPTIONS,
                            "description": "Short, distinct choices. The user can always type their own answer too.",
                        },
                        "multi_select": {"type": "boolean", "description": "True if more than one option may be chosen."},
                    },
                    "required": ["question", "options"],
                },
            },
        },
        "required": ["questions"],
    },
}


def normalize_questions(raw: Any) -> Optional[List[Dict[str, Any]]]:
    """Clean what the model passed to ask_user into what the UI renders.

    Trims text, drops blank/duplicate options, caps counts and lengths, and drops a question that
    would have fewer than 2 options. Returns None when nothing askable is left, so the caller can
    tell the model to try again instead of showing an empty card.
    """
    items = raw.get("questions") if isinstance(raw, dict) else None
    if not isinstance(items, list):
        return None
    out: List[Dict[str, Any]] = []
    for item in items:
        if not isinstance(item, dict) or not isinstance(item.get("options"), list):
            continue
        question = str(item.get("question") or "").strip()[:MAX_QUESTION_CHARS].strip()
        options: List[str] = []
        for o in item["options"]:
            label = o.strip()[:MAX_OPTION_CHARS].strip() if isinstance(o, str) else ""
            if label and label not in options:
                options.append(label)
        options = options[:MAX_OPTIONS]
        if question and len(options) >= MIN_OPTIONS:
            out.append({"question": question, "options": options, "multi_select": item.get("multi_select") is True})
    return out[:MAX_QUESTIONS] or None


def with_ask_user(tools: List[dict]) -> List[dict]:
    return [ASK_USER_TOOL, *tools]



# For plain chats (no connectors): when to ask. Kept short and biased toward answering.
CLARIFY_RULE = """\

ASKING THE USER: if the request is too vague or underspecified to answer well — the goal is unclear, or a \
missing detail (audience, language, scope, format, which of several readings) would change your answer \
substantially — call ask_user with 1 to 3 short questions, each with 2 to 6 concrete options, instead of \
guessing. Write one short sentence first saying what you need. Do NOT ask when the request is clear enough \
to give a useful answer, when a sensible default exists (answer, and state the assumption), or for \
greetings and simple facts. Never ask for something the user already told you or answered earlier in this \
conversation. If the user answers a question you asked, proceed — don't ask again."""
