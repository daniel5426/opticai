"""Report writes the API refused. Staff see these as "could not save"; without a log they are found only by accident.

Never log values: request bodies hold patient data. Only the route, status, error code and field names are written.
"""
from collections import Counter, deque
import logging
import re
from threading import Thread
from time import monotonic

from config import settings

logger = logging.getLogger("write_rejections")
ALERT_COUNT = 10
ALERT_WINDOW = 600
EMAIL_INTERVAL = 6 * 3600
_recent: deque = deque()
_last_alert = [float("-inf")]
_last_email = [float("-inf")]


def _code_and_fields(detail):
    if isinstance(detail, dict):
        fields = detail.get("fields")
        return detail.get("code"), sorted(fields) if isinstance(fields, dict) else []
    if isinstance(detail, list):  # Request validation errors.
        names = {".".join(str(part) for part in error.get("loc", ())[1:] if not isinstance(part, int)) for error in detail}
        return "validation", sorted(name for name in names if name)
    # Free text can quote what the user typed; only stable codes are safe.
    return (detail if isinstance(detail, str) and re.fullmatch(r"[A-Za-z0-9]+([._][A-Za-z0-9]+)+", detail) else None), []


def report_rejected_write(request, status, detail, now=None):
    if request.method in {"GET", "HEAD", "OPTIONS"} or status in {401, 402} or status < 400:
        return
    route = getattr(request.scope.get("route"), "path", None) or "unmatched"
    code, fields = _code_and_fields(detail)
    logger.warning("write_rejected method=%s route=%s status=%s code=%s fields=%s",
                   request.method, route, status, code or "-", ",".join(fields) or "-")
    if status not in {409, 422, 500, 503}:
        return
    now = monotonic() if now is None else now
    _recent.append((now, f"{request.method} {route} {status} {code or ''}".strip()))
    while _recent and _recent[0][0] < now - ALERT_WINDOW:
        _recent.popleft()
    if len(_recent) >= ALERT_COUNT and now - _last_alert[0] >= ALERT_WINDOW:
        _last_alert[0] = now
        logger.error("write_rejections_high count=%s window_seconds=%s", len(_recent), ALERT_WINDOW)
        if now - _last_email[0] >= EMAIL_INTERVAL and settings.RESEND_API_KEY and settings.OWNER_USER_IDS.strip():
            _last_email[0] = now
            summary = Counter(line for _, line in _recent).most_common(10)
            Thread(target=_email_owners, args=(summary,), daemon=True).start()


def _email_owners(summary):
    """Counts per route only, so the message holds no clinic or patient data."""
    from database import SessionLocal
    from models import User
    from services.transactional_email import send_email
    try:
        ids = [int(value) for value in settings.OWNER_USER_IDS.split(",") if value.strip().isdigit()]
        with SessionLocal() as db:
            emails = [email for (email,) in db.query(User.email).filter(User.id.in_(ids)) if email]
        rows = "".join(f"<li>{count} × {line}</li>" for line, count in summary)
        for email in emails:
            send_email(to=email, subject="Prysm: many saves are being refused",
                       html=f"<p>In the last {ALERT_WINDOW // 60} minutes:</p><ul>{rows}</ul>")
    except Exception:
        logger.exception("write_rejections_email_failed")
