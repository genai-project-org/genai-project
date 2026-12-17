"""Storage settings: Cloudflare R2 (R2_* names) first, the older AWS S3 names as a fallback."""
import pytest

from services import storage_service as st

R2 = {"R2_ACCOUNT_ID": "acct123", "R2_ACCESS_KEY_ID": "rk", "R2_SECRET_ACCESS_KEY": "rs", "R2_BUCKET": "gen-ai"}
AWS = {"AWS_ACCESS_KEY_ID": "ak", "AWS_SECRET_ACCESS_KEY": "as", "AWS_REGION": "ap-south-1", "S3_BUCKET": "aws-bucket"}


@pytest.fixture
def settings(monkeypatch):
    """Start from nothing configured; tests switch on the variables they need."""
    for name in [*R2, *AWS]:
        monkeypatch.setattr(st, name, "")
    monkeypatch.setattr(st, "_s3", None)

    def apply(**values):
        for k, v in values.items():
            monkeypatch.setattr(st, k, v)
        monkeypatch.setattr(st, "_s3", None)
    yield apply
    st._s3 = None


def test_r2_names_configure_storage_and_point_at_the_account_endpoint(settings):
    settings(**R2)
    assert st.is_configured() is True
    c = st._client()
    assert c.meta.endpoint_url == "https://acct123.r2.cloudflarestorage.com"
    assert c.meta.region_name == "auto"
    assert st.bucket() == "gen-ai"


def test_links_are_path_style_on_the_r2_endpoint(settings):
    settings(**R2)
    url = st.get_signed_url("chat/u1/x.png", 60)
    assert url.startswith("https://acct123.r2.cloudflarestorage.com/gen-ai/chat/u1/x.png?")


@pytest.mark.parametrize("missing", ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET"])
def test_r2_needs_all_four_settings(settings, missing):
    settings(**{**R2, missing: ""})
    assert st.is_configured() is False


def test_the_older_aws_names_still_work_when_r2_is_not_set(settings):
    settings(**AWS)
    assert st.is_configured() is True
    c = st._client()
    assert "amazonaws.com" in c.meta.endpoint_url and c.meta.region_name == "ap-south-1"
    assert st.bucket() == "aws-bucket"


def test_aws_bucket_keeps_its_old_default_name(settings):
    settings(AWS_ACCESS_KEY_ID="ak", AWS_SECRET_ACCESS_KEY="as", S3_BUCKET="iema-ai-uploads")
    assert st.bucket() == "iema-ai-uploads"


def test_r2_wins_when_both_are_set(settings):
    settings(**R2, **AWS)
    assert st._client().meta.endpoint_url.startswith("https://acct123.")
    assert st.bucket() == "gen-ai"


def test_nothing_set_means_not_configured(settings):
    assert st.is_configured() is False


def test_uploads_use_the_active_bucket(settings, monkeypatch):
    import asyncio
    settings(**R2)
    seen = {}

    class Fake:
        def put_object(self, **kw):
            seen.update(kw)
    monkeypatch.setattr(st, "_s3", Fake())
    asyncio.run(st.upload_bytes_at_key("a/b.txt", b"x", "text/plain"))
    assert seen["Bucket"] == "gen-ai" and seen["Key"] == "a/b.txt"
