"""Find files that may belong to the same person. This only warns: staff decide whether to reuse, create or merge."""
from collections import defaultdict
import re

from sqlalchemy import func, or_

from models import Client
from security.scope import client_scope_conditions
from utils.client_field_search import PHONE_COLUMNS, israeli_id_check_digit_valid, normalize_phone_search

# Shorter numbers are placeholders ("0", "-", "123"), not something two people share by being one person.
MIN_PHONE_DIGITS = 7
MIN_ID_DIGITS = 5
MAX_MATCHES = 20
REASON_WEIGHT = {"national_id": 4, "email": 2, "name": 2, "phone": 1}
SUMMARY_FIELDS = ("id", "clinic_id", "first_name", "last_name", "national_id", "date_of_birth", *PHONE_COLUMNS,
                  "email", "family_id", "file_creation_date")


def normalize_name(*parts) -> str:
    return " ".join(" ".join(part or "" for part in parts).split()).lower()


def normalize_phone(value) -> str:
    digits = normalize_phone_search(value or "")
    return digits if len(digits) >= MIN_PHONE_DIGITS else ""


def normalize_national_id(value) -> str:
    digits = re.sub(r"[^0-9]", "", value or "").lstrip("0")
    return digits if len(digits) >= MIN_ID_DIGITS else ""


def normalize_email(value) -> str:
    return (value or "").strip().lower()


def _name_keys(client) -> set:
    """Staff often type the family name first."""
    keys = {normalize_name(client.first_name, client.last_name), normalize_name(client.last_name, client.first_name)}
    return keys - {""}


def _phone_keys(client) -> set:
    return {normalize_phone(getattr(client, column, None)) for column in PHONE_COLUMNS} - {""}


def _id_keys(value) -> set:
    number = normalize_national_id(value)
    if not number:
        return set()
    # Older imports hold Israeli IDs without their check digit.
    short = number[:-1] if len(number) >= 6 and israeli_id_check_digit_valid(number) else ""
    return {number, short} - {""}


def _sql(db, name, normalize, fallback):
    """SQLite, used by the tests, has no regular expressions."""
    if db.get_bind().dialect.name != "sqlite":
        return fallback
    db.connection().connection.driver_connection.create_function(name, 1, normalize, deterministic=True)
    return lambda column: getattr(func, name)(column)


def find_duplicates(db, user, candidate, exclude_client_id=None) -> list[dict]:
    """Clients anywhere in the user's company that share the candidate's name, a phone, ID number or email."""
    digits = _sql(db, "prysm_digits", lambda value: re.sub(r"[^0-9]", "", value or ""),
                  lambda column: func.regexp_replace(func.coalesce(column, ""), "[^0-9]", "", "g"))
    words = _sql(db, "prysm_words", normalize_name,
                 lambda column: func.lower(func.btrim(func.regexp_replace(column, r"\s+", " ", "g"))))
    names, phones, ids = _name_keys(candidate), _phone_keys(candidate), _id_keys(candidate.national_id)
    email = normalize_email(candidate.email)
    conditions = []
    if names:
        full_name = func.coalesce(Client.first_name, "") + " " + func.coalesce(Client.last_name, "")
        conditions.append(words(full_name).in_(names))
    if phones:
        # The same number is stored as 054…, 54…, +97254… or +972054….
        stored = [prefix + phone for phone in phones for prefix in ("", "972", "9720")]
        conditions += [func.ltrim(digits(getattr(Client, column)), "0").in_(stored) for column in PHONE_COLUMNS]
    if ids:
        conditions.append(func.ltrim(digits(Client.national_id), "0").in_(ids))
    if email:
        conditions.append(func.lower(func.trim(Client.email)) == email)
    if not conditions:
        return []
    query = db.query(Client).filter(*client_scope_conditions(db, user), or_(*conditions))
    if exclude_client_id is not None:
        query = query.filter(Client.id != exclude_client_id)
    matches = []
    for client in query.order_by(Client.id.desc()).limit(100):
        stored_id = normalize_national_id(client.national_id)
        reasons = [reason for reason, matched in (
            ("national_id", bool(stored_id) and stored_id in ids), ("name", bool(names & _name_keys(client))),
            ("phone", bool(phones & _phone_keys(client))), ("email", bool(email) and normalize_email(client.email) == email),
        ) if matched]
        if reasons:
            matches.append({**client_summary(client), "matched_on": reasons})
    matches.sort(key=lambda match: -sum(REASON_WEIGHT[reason] for reason in match["matched_on"]))
    return matches[:MAX_MATCHES]


def client_summary(client) -> dict:
    return {field: getattr(client, field) for field in SUMMARY_FIELDS}


def duplicate_groups(db, user, limit=20, offset=0) -> dict:
    """Existing files that share a name, phone or ID number, strongest evidence first. Nothing is merged."""
    rows = {row.id: row for row in db.query(*(getattr(Client, field) for field in SUMMARY_FIELDS)).filter(
        *client_scope_conditions(db, user))}
    keys_by_reason = {"name": _name_keys, "phone": _phone_keys, "national_id": lambda row: _id_keys(row.national_id)}
    keys = {client_id: {reason: find(row) for reason, find in keys_by_reason.items()} for client_id, row in rows.items()}
    buckets = defaultdict(set)
    for client_id, found in keys.items():
        for reason, values in found.items():
            for value in values:
                buckets[(reason, value)].add(client_id)
    groups = {}
    for ids in {frozenset(ids) for ids in buckets.values() if len(ids) > 1}:
        reasons = {reason for reason in keys_by_reason if set.intersection(*(keys[client_id][reason] for client_id in ids))}
        families = {rows[client_id].family_id for client_id in ids}
        if reasons == {"phone"} and len(families) == 1 and None not in families:
            continue  # Relatives already linked as one family normally share a phone.
        groups[ids] = reasons
    ordered = sorted(groups.items(), key=lambda item: (-sum(REASON_WEIGHT[reason] for reason in item[1]), -max(item[0])))
    return {"total": len(ordered), "has_more": len(ordered) > offset + limit, "items": [
        {"matched_on": sorted(reasons, key=lambda reason: -REASON_WEIGHT[reason]),
         "clients": [{field: getattr(rows[client_id], field) for field in SUMMARY_FIELDS} for client_id in sorted(ids)]}
        for ids, reasons in ordered[offset:offset + limit]]}
