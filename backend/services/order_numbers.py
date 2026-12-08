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

from sqlalchemy import BigInteger, Boolean, String, and_, cast, event, false, func, or_, text
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.sql.functions import FunctionElement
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


# The number an order goes by, as the index on it (migration 0079_order_number_indexes) spells it:
# its clinic number, else its old system's number. Postgres uses that index only for this exact
# expression, so every query below builds it through number_key().
_NUMBER_PATTERN = "^[0-9]{1,18}$"


class number_key(FunctionElement):
    """SQL: an order's number as text (NULL when it has none)."""

    type = String()
    inherit_cache = True
    name = "order_number_key"


@compiles(number_key, "postgresql")
def _number_key_postgres(element, compiler, **kw):
    (column,) = element.clauses
    data = compiler.process(column, **kw)
    return f"COALESCE(({data} -> 'details') ->> 'order_number', ({data} -> 'legacy_source') ->> 'legacy_order_id')"


@compiles(number_key)
def _number_key_default(element, compiler, **kw):
    (column,) = element.clauses
    data = compiler.process(column, **kw)
    return (
        f"COALESCE(CAST(json_extract({data}, '$.details.order_number') AS TEXT), "
        f"CAST(json_extract({data}, '$.legacy_source.legacy_order_id') AS TEXT))"
    )


class is_number(FunctionElement):
    """SQL: the text is a whole number of 1 to 18 digits (the index's predicate)."""

    type = Boolean()
    inherit_cache = True
    name = "order_number_is_number"


@compiles(is_number, "postgresql")
def _is_number_postgres(element, compiler, **kw):
    (value,) = element.clauses
    return f"({compiler.process(value, **kw)} ~ '{_NUMBER_PATTERN}')"


@compiles(is_number)
def _is_number_default(element, compiler, **kw):
    (value,) = element.clauses
    sql = compiler.process(value, **kw)
    return f"({sql} <> '' AND length({sql}) <= 18 AND trim({sql}, '0123456789') = '')"


class number_value(FunctionElement):
    """SQL: an order's number as an integer, NULL when it has none or it is not a whole number.

    A CASE, so the cast only ever sees digits (Postgres does not promise to test AND clauses
    in order); the index is built on this same expression.
    """

    type = BigInteger()
    inherit_cache = True
    name = "order_number_value"


@compiles(number_value)
def _number_value(element, compiler, **kw):
    (key,) = element.clauses
    return f"(CASE WHEN {compiler.process(is_number(key), **kw)} THEN CAST({compiler.process(key, **kw)} AS BIGINT) END)"


def order_number_column(model):
    """SQL for an order's number (text), or NULL when it has none."""
    return number_key(model.order_data)


def _clinic_max_number(db: Session, clinic_id: int) -> Optional[int]:
    from models import ContactLensOrder, Order

    best: Optional[int] = None
    for model in (Order, ContactLensOrder):
        key = number_key(model.order_data)
        # Read from the end of the clinic's numeric index, not by scanning its orders.
        value = db.query(func.max(number_value(key))).filter(model.clinic_id == clinic_id, is_number(key)).scalar()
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
    if not _NUMBER.match(number) or len(number) > 18:
        return false()
    key = number_key(model.order_data)
    return or_(
        and_(is_number(key), number_value(key) == int(number)),
        # An order with no number of its own goes by its id.
        and_(key.is_(None), model.id == int(number)),
    )


def order_number_expression(model):
    """SQL for the number an order goes by (text): its clinic number, its old system's, else its id."""
    return func.coalesce(number_key(model.order_data), cast(model.id, String))
