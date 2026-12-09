import pytest
from fastapi import HTTPException

from services import workspace_status


def test_open_by_default(monkeypatch):
    monkeypatch.delenv("WORKSPACE_PAUSED", raising=False)
    assert workspace_status.workspace_paused() is False
    workspace_status.ensure_workspace_open()


@pytest.mark.parametrize("value", ["true", "TRUE", "1", "yes", " on "])
def test_paused_refuses_with_notice(monkeypatch, value):
    monkeypatch.setenv("WORKSPACE_PAUSED", value)
    with pytest.raises(HTTPException) as exc:
        workspace_status.ensure_workspace_open()
    assert exc.value.status_code == 503
    assert "back very soon" in exc.value.detail
    assert "connectors and tools" in exc.value.detail


def test_false_keeps_it_open(monkeypatch):
    monkeypatch.setenv("WORKSPACE_PAUSED", "false")
    workspace_status.ensure_workspace_open()
