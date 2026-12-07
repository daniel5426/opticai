"""Order numbers that continue an old system's numbering in a clinic that imported from it.

An order imported from OptiTech keeps the number it had there (legacy_source.legacy_order_id,
one sequence for glasses and contact-lens orders). A new order in a clinic that has such
numbers takes the next one, stored in order_data.details.order_number, so the clinic's
numbering carries on from its last imported order. Clinics with no numbered orders are left
as they are, and their orders go by their id.
"""
from __future__ import annotations

import re
import zlib
from typing import Any, Optional

from sqlalchemy import String, and_, cast, event, false, func, or_, text
from sqlalchemy.orm import Session

_NUMBER = re.compile(r"^\d+$")


def _number(value: Any) -> Optional[int]:
    text_value = str(value).strip() if value is not None else ""
    return int(text_value) if _NUMBER.match(text_value) else None


def order_number_of(order_data: Any) -> Optional[int]:
    """The order's own number: the one it was given here, else the one it had in the old system."""
    if not isinstance(order_data, dict):
        return None
    details = order_data.get("details") if isinstance(order_data.get("details"), dict) else {}
    legacy = order_data.get("legacy_source") if isinstance(order_data.get("legacy_source"), dict) else {}
    return _number(details.get("order_number")) or _number(legacy.get("legacy_order_id"))


def order_number_column(model):
    """SQL for an order's number (text), or NULL when it has none."""
    return func.coalesce(
        func.json_extract_path_text(model.order_data, "details", "order_number"),
        func.json_extract_path_text(model.order_data, "legacy_source", "legacy_order_id"),
    )


def _clinic_max_number(db: Session, clinic_id: int) -> Optional[int]:
    from models import ContactLensOrder, Order

    best: Optional[int] = None
    bind = db.get_bind()
    for model in (Order, ContactLensOrder):
        if bind.dialect.name == "postgresql":
            table = model.__table__.name
            value = db.execute(
                text(
                    f"""
                    select max(n) from (
                      select (order_data::jsonb #>> '{{details,order_number}}') as v1,
                             (order_data::jsonb #>> '{{legacy_source,legacy_order_id}}') as v2
                      from {table} where clinic_id = :clinic_id
                    ) s, lateral (values
                      (case when v1 ~ '^[0-9]+$' then v1::bigint end),
                      (case when v2 ~ '^[0-9]+$' then v2::bigint end)
                    ) as x(n)
                    """
                ),
                {"clinic_id": clinic_id},
            ).scalar()
        else:
            value = max(
                (n for (data,) in db.query(model.order_data).filter(model.clinic_id == clinic_id) if (n := order_number_of(data))),
                default=None,
            )
        if value is not None and (best is None or value > best):
            best = int(value)
    return best


def _is_imported(order_data: Any) -> bool:
    return isinstance(order_data, dict) and bool(order_data.get("legacy_source"))


def assign_order_numbers(db: Session, _context=None, _instances=None) -> None:
    """Give each new order in a numbered clinic the clinic's next order number."""
    from models import ContactLensOrder, Order

    new_orders = [row for row in db.new if isinstance(row, (Order, ContactLensOrder)) and row.clinic_id]
    pending = [
        row for row in new_orders
        if not _is_imported(row.order_data) and order_number_of(row.order_data) is None
    ]
    if not pending:
        return
    next_numbers: dict[int, Optional[int]] = {}
    for row in pending:
        clinic_id = row.clinic_id
        if clinic_id not in next_numbers:
            if db.get_bind().dialect.name == "postgresql":
                # One order at a time per clinic, until this transaction ends, so two orders never share a number.
                db.execute(text("select pg_advisory_xact_lock(:key)"), {"key": zlib.crc32(f"order-number:{clinic_id}".encode())})
            current = _clinic_max_number(db, clinic_id)
            next_numbers[clinic_id] = None if current is None else current + 1
        number = next_numbers[clinic_id]
        if number is None:
            continue
        data = dict(row.order_data) if isinstance(row.order_data, dict) else {}
        details = dict(data.get("details") or {})
        details["order_number"] = str(number)
        data["details"] = details
        row.order_data = data
        next_numbers[clinic_id] = number + 1


def install_order_numbers() -> None:
    if not event.contains(Session, "before_flush", assign_order_numbers):
        event.listen(Session, "before_flush", assign_order_numbers)


def order_number_matches(model, query: str):
    """SQL: the order goes by this number (a search for digits only); false for any other search."""
    number = (query or "").strip()
    if not _NUMBER.match(number):
        return false()
    own = cast(model.order_data["details"]["order_number"].as_string(), String)
    legacy = cast(model.order_data["legacy_source"]["legacy_order_id"].as_string(), String)
    return or_(
        own == number,
        and_(own.is_(None), legacy == number),
        and_(own.is_(None), legacy.is_(None), model.id == int(number)),
    )


def order_number_expression(model):
    """SQL for the number an order goes by (text): its clinic number, its old system's, else its id."""
    return func.coalesce(
        cast(model.order_data["details"]["order_number"].as_string(), String),
        cast(model.order_data["legacy_source"]["legacy_order_id"].as_string(), String),
        cast(model.id, String),
    )
