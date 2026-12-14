"""An exam done around a client's appointment marks the appointment as arrived.

A new exam dated today counts when it is saved between two hours before the client's
appointment starts and two hours after it ends. Only an unrecorded answer changes: a
"no" someone set by hand stays, and so does any earlier answer.
"""
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import event
from sqlalchemy.orm import Session

CLINIC_TIMEZONE = ZoneInfo("Asia/Jerusalem")
MARGIN = timedelta(hours=2)
DEFAULT_DURATION = 30


def _now() -> datetime:
    return datetime.now(CLINIC_TIMEZONE)


def install_appointment_arrival():
    # Before the calendar revision listener, so the changed appointment moves the revision too.
    if not event.contains(Session, "before_flush", mark_arrivals):
        event.listen(Session, "before_flush", mark_arrivals, insert=True)


def _start(appointment) -> datetime | None:
    try:
        hours, minutes = (int(part) for part in (appointment.time or "").split(":")[:2])
    except ValueError:
        return None
    return datetime.combine(appointment.date, datetime.min.time(), CLINIC_TIMEZONE).replace(hour=hours, minute=minutes)


def arrived_window(appointment) -> tuple[datetime, datetime] | None:
    start = _start(appointment)
    if start is None:
        return None
    end = start + timedelta(minutes=appointment.duration or DEFAULT_DURATION)
    return start - MARGIN, end + MARGIN


def mark_arrivals(db, flush_context, instances):
    from models import Appointment, OpticalExam

    exams = [row for row in db.new if isinstance(row, OpticalExam) and row.client_id and not row.deleted_at]
    if not exams:
        return
    now = _now().astimezone(CLINIC_TIMEZONE)
    today = now.date()
    client_ids = set()
    for exam in exams:
        exam_date = exam.exam_date
        if isinstance(exam_date, datetime):
            exam_date = exam_date.date()
        elif isinstance(exam_date, str):
            try:
                exam_date = date.fromisoformat(exam_date[:10])
            except ValueError:
                continue
        # Without a time on the exam, only one saved today says when the client was here.
        if exam_date is None or exam_date == today:
            client_ids.add(exam.client_id)
    if not client_ids:
        return
    with db.no_autoflush:
        appointments = db.query(Appointment).filter(
            Appointment.client_id.in_(client_ids),
            Appointment.date == today,
            Appointment.arrived.is_(None),
        ).all()
    for appointment in appointments:
        window = arrived_window(appointment)
        if window and window[0] <= now <= window[1]:
            appointment.arrived = True
