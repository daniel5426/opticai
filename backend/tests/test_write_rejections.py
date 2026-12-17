"""Refused writes are reported by route and field, never by value."""
import logging
from types import SimpleNamespace

import pytest

from services import write_rejections


@pytest.fixture(autouse=True)
def clean():
    write_rejections._recent.clear()
    write_rejections._last_alert[0] = float("-inf")
    write_rejections._last_email[0] = float("-inf")
    # Alembic's logging setup, run by migration tests, switches off loggers that already exist.
    write_rejections.logger.disabled = False


def request(method="PATCH"):
    return SimpleNamespace(method=method, scope={"route": SimpleNamespace(path="/api/v1/exams/{exam_id}/workspace")})


def test_reports_route_code_and_field_names_without_values(caplog):
    with caplog.at_level(logging.WARNING):
        write_rejections.report_rejected_write(request(), 409, {"code": "field_conflict", "fields": {"notes": "private text"}})
        write_rejections.report_rejected_write(request(), 422, [{"loc": ("body", "line_items", 0, "price"), "input": "private text", "msg": "bad"}])
        write_rejections.report_rejected_write(request(), 400, "Client Private Name already exists")
    assert "code=field_conflict fields=notes" in caplog.text
    assert "code=validation fields=line_items.price" in caplog.text
    assert "rivate" not in caplog.text
    assert "/exams/{exam_id}/workspace" in caplog.text


def test_reads_and_sign_in_refusals_are_not_write_rejections(caplog):
    with caplog.at_level(logging.WARNING):
        write_rejections.report_rejected_write(request("GET"), 404, "x")
        write_rejections.report_rejected_write(request(), 401, "x")
    assert caplog.text == ""


def test_a_burst_raises_one_alert_per_window(caplog):
    with caplog.at_level(logging.ERROR):
        for second in range(30):
            write_rejections.report_rejected_write(request(), 409, "exam_save_conflict", now=second)
        assert caplog.text.count("write_rejections_high") == 1
        for second in range(12):
            write_rejections.report_rejected_write(request(), 409, "exam_save_conflict", now=700 + second)
    assert caplog.text.count("write_rejections_high") == 2


def test_the_owner_gets_one_email_with_routes_and_counts(monkeypatch):
    sent = []
    monkeypatch.setattr(write_rejections, "_email_owners", sent.append)
    monkeypatch.setattr(write_rejections, "Thread", lambda target, args, daemon: SimpleNamespace(start=lambda: target(*args)))
    monkeypatch.setattr(write_rejections.settings, "RESEND_API_KEY", "x")
    monkeypatch.setattr(write_rejections.settings, "OWNER_USER_IDS", "1")
    for second in range(2000):
        write_rejections.report_rejected_write(request(), 409, "exam_save.conflict", now=second)
    assert sent == [[("PATCH /api/v1/exams/{exam_id}/workspace 409 exam_save.conflict", 10)]]


def test_the_api_reports_through_its_error_handlers(caplog):
    from fastapi.testclient import TestClient
    from main import app
    with caplog.at_level(logging.WARNING):
        response = TestClient(app, raise_server_exceptions=False).post("/api/v1/auth/refresh", json={})
    assert response.status_code == 422
    assert "write_rejected method=POST route=/api/v1/auth/refresh status=422 code=validation fields=refresh_token" in caplog.text
