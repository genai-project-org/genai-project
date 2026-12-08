"""Model catalogue rules: per-model credit weights, and premium models unlocking for anyone
who has paid (packs / pay as you go), not only for legacy subscription plans."""
import pytest

from db import db, users_col, wallets_col
from services import ai_service, credit_service, pricing_engine

pytestmark = pytest.mark.anyio


async def _user(plan="free"):
    res = await users_col.insert_one({"email": f"{plan}-models@example.com", "plan": plan})
    return str(res.inserted_id)


def test_every_catalog_model_has_a_sane_credit_weight():
    for m in ai_service.MODEL_CATALOG:
        assert ai_service.model_credit_weight(m["id"]) >= 1
    # heavier models cost more than the default everyday model
    assert ai_service.model_credit_weight("gpt-5.5") > ai_service.model_credit_weight("gpt-5-mini")
    assert ai_service.model_credit_weight("claude-opus-5") > ai_service.model_credit_weight("claude-haiku-4-5-20251001")
    assert ai_service.model_credit_weight("not-a-model") == 1
    assert ai_service.model_credit_weight(None) == 1


def test_catalog_ids_are_unique_and_only_one_default():
    ids = [m["id"] for m in ai_service.MODEL_CATALOG]
    assert len(ids) == len(set(ids))
    assert sum(1 for m in ai_service.MODEL_CATALOG if m.get("default")) == 1
    # the default must never be a locked (premium) model
    assert not next(m for m in ai_service.MODEL_CATALOG if m.get("default")).get("premium")


async def test_free_user_without_payment_cannot_use_premium_models():
    uid = await _user()
    assert await ai_service.user_allows_premium(uid, "user") is False
    with pytest.raises(Exception) as exc:
        await ai_service.ensure_model_allowed(uid, "user", "gpt-5.5")
    assert getattr(exc.value, "status_code", None) == 403
    await ai_service.ensure_model_allowed(uid, "user", "gpt-5-mini")  # everyday model: allowed


async def test_a_completed_payment_unlocks_every_model():
    uid = await _user()
    await db["payment_transactions"].insert_one({"user_id": uid, "provider": "razorpay", "status": "initiated"})
    assert await ai_service.user_allows_premium(uid, "user") is False  # an unpaid link does not count
    await db["payment_transactions"].insert_one({"user_id": uid, "provider": "razorpay", "status": "paid"})
    assert await ai_service.user_allows_premium(uid, "user") is True
    for m in ai_service.MODEL_CATALOG:
        await ai_service.ensure_model_allowed(uid, "user", m["id"])


async def test_purchased_credits_in_the_wallet_also_count_as_paying():
    uid = await _user()
    await credit_service.get_or_create_wallet(uid)
    await wallets_col.update_one({"user_id": uid}, {"$set": {"purchased_credits": 500}})
    assert await ai_service.user_allows_premium(uid, "user") is True


async def test_spend_multiplier_scales_the_charge():
    await pricing_engine.pricing_col.update_one(
        {"_id": "chat_message"}, {"$set": {"credit_cost": 1, "provider": "openai", "category": "chat"}}, upsert=True)
    await pricing_engine.plans_col.update_one(
        {"_id": "free"}, {"$set": {"name": "Free", "monthly_credits": 25, "window_hours": 4,
                                   "window_credits": 1000, "is_free": True, "one_time": True, "priority": 1}}, upsert=True)
    uid = await _user()
    await credit_service.get_or_create_wallet(uid)
    await wallets_col.update_one({"user_id": uid}, {"$set": {"purchased_credits": 100}})
    before = (await credit_service.get_or_create_wallet(uid)).total
    out = await pricing_engine.spend(uid, "chat_message", multiplier=ai_service.model_credit_weight("gpt-5.5"))
    assert out["credits_used"] == ai_service.model_credit_weight("gpt-5.5")
    after = (await credit_service.get_or_create_wallet(uid)).total
    assert before - after == ai_service.model_credit_weight("gpt-5.5")
