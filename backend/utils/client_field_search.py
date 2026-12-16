"""Dedicated client search fields (first name, last name, ID number, phone) for list pages.

Every filled field must match (AND). Names match anywhere in the column, case-insensitively.
Phone and ID compare digits only, so dashes, spaces, a +972 prefix, leading zeros and a
missing or extra Israeli ID check digit do not hide a client.
"""
import re
from dataclasses import dataclass
from typing import Optional

from fastapi import Query
from sqlalchemy import false, func, or_, select
from sqlalchemy.sql.elements import ColumnElement

from models import Client

MAX_FIELD_LENGTH = 100
PHONE_COLUMNS = ("phone_mobile", "phone_home", "phone_work", "additional_phone")


@dataclass(frozen=True)
class ClientFieldSearch:
    first_name: str = ""
    last_name: str = ""
    national_id: str = ""
    phone: str = ""

    def __post_init__(self):
        for name in ("first_name", "last_name", "national_id", "phone"):
            object.__setattr__(self, name, (getattr(self, name) or "").strip()[:MAX_FIELD_LENGTH])

    def __bool__(self) -> bool:
        return any((self.first_name, self.last_name, self.national_id, self.phone))


def client_field_params(
    client_first_name: Optional[str] = Query(None, max_length=MAX_FIELD_LENGTH, description="Client first name contains"),
    client_last_name: Optional[str] = Query(None, max_length=MAX_FIELD_LENGTH, description="Client last name contains"),
    client_national_id: Optional[str] = Query(None, max_length=MAX_FIELD_LENGTH, description="Client ID number, digits only; leading zeros and check digit optional"),
    client_phone: Optional[str] = Query(None, max_length=MAX_FIELD_LENGTH, description="Any client phone, digits only"),
) -> ClientFieldSearch:
    return ClientFieldSearch(client_first_name or "", client_last_name or "", client_national_id or "", client_phone or "")


def _digits(value: str) -> str:
    return re.sub(r"[^0-9]", "", value or "")


def _like_pattern(value: str) -> str:
    escaped = value.lower().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def _digits_of(column) -> ColumnElement:
    return func.regexp_replace(func.coalesce(column, ""), "[^0-9]", "", "g")


def israeli_id_check_digit_valid(value: str) -> bool:
    """Israeli ID checksum over the number padded to 9 digits (the last digit is the check digit)."""
    digits = _digits(value)
    if not digits or len(digits) > 9:
        return False
    total = 0
    for index, character in enumerate(digits.zfill(9)):
        product = int(character) * (1 if index % 2 == 0 else 2)
        total += product - 9 if product > 9 else product
    return total % 10 == 0


def normalize_phone_search(value: str) -> str:
    """Digits a stored phone must contain: no separators, no leading 0 and no +972/00972 prefix."""
    digits = _digits(value)
    if digits.startswith("00"):
        digits = digits[2:]
    if digits.startswith("972") and len(digits) > 9:
        digits = digits[3:]
    return digits.lstrip("0")


def name_condition(column, value: str) -> ColumnElement:
    return func.lower(column).like(_like_pattern(value), escape="\\")


def national_id_condition(column, value: str) -> ColumnElement:
    digits = _digits(value)
    if not digits:
        # Passports and other foreign IDs may hold letters.
        return name_condition(column, value)
    wanted = digits.lstrip("0")
    stored = func.ltrim(_digits_of(column), "0")
    if not wanted:
        return stored == ""
    matches = [stored.like(f"%{wanted}%")]
    # A full ID typed with its check digit also finds a record stored without it (older imports).
    if len(wanted) >= 6 and israeli_id_check_digit_valid(digits):
        without_check_digit = wanted[:-1].lstrip("0")
        if without_check_digit:
            matches.append(stored == without_check_digit)
    return or_(*matches)


def phone_condition(client_model, value: str) -> ColumnElement:
    wanted = normalize_phone_search(value)
    if not wanted:
        return false()
    return or_(*[_digits_of(getattr(client_model, name)).like(f"%{wanted}%") for name in PHONE_COLUMNS])


def client_field_conditions(search: ClientFieldSearch | None, client_model=Client) -> list[ColumnElement]:
    """Conditions on the client table itself, for queries that select or join clients."""
    if not search:
        return []
    conditions = []
    if search.first_name:
        conditions.append(name_condition(client_model.first_name, search.first_name))
    if search.last_name:
        conditions.append(name_condition(client_model.last_name, search.last_name))
    if search.national_id:
        conditions.append(national_id_condition(client_model.national_id, search.national_id))
    if search.phone:
        conditions.append(phone_condition(client_model, search.phone))
    return conditions


# Up to this many matching clients are resolved once and passed as a list, so the list query
# reaches their records through the client_id indexes instead of rescanning clients per subquery.
PREFETCH_LIMIT = 2000


def matching_client_ids(search: ClientFieldSearch | None, db=None):
    """Ids of clients matching every filled field (a list or a subquery), or None when no field is filled."""
    conditions = client_field_conditions(search)
    if not conditions:
        return None
    subquery = select(Client.id).where(*conditions)
    if db is None:
        return subquery
    ids = list(db.execute(subquery.limit(PREFETCH_LIMIT + 1)).scalars())
    return ids if len(ids) <= PREFETCH_LIMIT else subquery
