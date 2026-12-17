"""Decide which values the surviving file holds after a merge, so nothing from the other file disappears unnoticed."""
from fastapi import HTTPException
from fastapi.encoders import jsonable_encoder

from services.client_duplicates import normalize_phone
from utils.client_field_search import PHONE_COLUMNS

NOTES = ("notes", "hidden_note")
# Kept or replaced together: a street belongs to its city, a status to its health fund, a role to its family.
GROUPS = {
    "address": ("address_city", "address_street", "address_number", "postal_code"),
    "health_fund": ("health_fund", "status"),
    "family": ("family_id", "family_role"),
}
SINGLE_FIELDS = (
    "first_name", "last_name", "gender", "national_id", "date_of_birth", *PHONE_COLUMNS, "fax", "email",
    "service_center", "membership_end", "service_end", "price_list", "discount_percent", "blocked_checks",
    "blocked_credit", "sorting_group", "referring_party", "file_location", "occupation", *NOTES, "profile_picture",
)
CONSENT = ("send_notifications", "marketing_asked_at", "marketing_asked_by_user_id")
BOTH = "both"


def _empty(value):
    return value is None or isinstance(value, str) and not value.strip()


def _phone(value):
    return normalize_phone(value) or (value or "").strip()


def _comparable(field, value):
    if field in PHONE_COLUMNS or field == "fax":
        return _phone(value)
    if field == "national_id":
        return "".join(str(value).split()).lstrip("0").lower()
    if field == "gender":
        from EndPoints.clients import GENDER_SYNONYMS
        text = value.strip().lower()
        return next((name for name, words in GENDER_SYNONYMS.items() if text in words), text)
    return " ".join(value.split()).lower() if isinstance(value, str) else value


def _group_values(client, fields):
    return {field: getattr(client, field) for field in fields if not _empty(getattr(client, field))}


def _compatible(kept, other):
    """True when the other file only adds to the kept one."""
    return all(field not in kept or _comparable(field, kept[field]) == _comparable(field, value) for field, value in other.items())


def _consent_answer(client):
    """True or False when the client was asked, None when the switch was never an answer."""
    return bool(client.send_notifications) if client.marketing_asked_at else None


def plan_merge(canonical, duplicates, choices=None) -> dict:
    """`values` to write on the surviving file, and the `conflicts` only staff can settle.

    `choices` maps a conflicting field to the client id whose value to keep, or to "both" for notes and phones.
    """
    choices = choices or {}
    clients = [canonical, *duplicates]
    by_id = {client.id: client for client in clients}
    values, filled, conflicts = {}, [], []

    def chosen(field, allowed_both):
        choice = choices.get(field)
        if choice is None:
            return None
        if choice == BOTH and allowed_both:
            return BOTH
        if choice not in by_id:
            raise HTTPException(422, {"code": "invalid_merge_choice", "fields": {field: choice}})
        return by_id[choice]

    def conflict(field, options, both=False):
        conflicts.append({"field": field, "both": both, "options": options, "resolved": choices.get(field) is not None})

    kept_phones = {_phone(getattr(canonical, column)) for column in PHONE_COLUMNS} - {""}
    for field in SINGLE_FIELDS:
        options, seen = [], set()
        for client in clients:
            value = getattr(client, field)
            if _empty(value) or _comparable(field, value) in seen:
                continue
            if client is not canonical and field in PHONE_COLUMNS and _comparable(field, value) in kept_phones:
                continue  # The surviving file already has this number, possibly under another phone type.
            seen.add(_comparable(field, value))
            options.append({"client_id": client.id, "value": value})
        if not options:
            continue
        if len(options) > 1:
            both = field in NOTES or field in PHONE_COLUMNS
            conflict(field, options, both)
            choice = chosen(field, both)
            if choice not in (None, BOTH):
                if choice is not canonical:
                    values[field] = getattr(choice, field)
                continue
        if _empty(getattr(canonical, field)):
            values[field] = options[0]["value"]
            if len(options) == 1:
                filled.append({"field": field, **options[0]})

    for group, fields in GROUPS.items():
        kept = _group_values(canonical, fields)
        options = [{"client_id": canonical.id, "value": kept}] if kept else []
        for client in duplicates:
            other = _group_values(client, fields)
            if not other or any(other.keys() <= option["value"].keys() and _compatible(option["value"], other) for option in options):
                continue
            if options and _compatible(options[0]["value"], other):
                options[0]["value"] = {**other, **options[0]["value"]}
                source = client
                continue
            if not options:
                source = client
            options.append({"client_id": client.id, "value": other})
        if not options:
            continue
        combined = options[0]["value"]
        if combined != kept:
            values.update(combined)
            filled.append({"field": group, "client_id": source.id,
                           "value": {key: value for key, value in combined.items() if key not in kept}})
        if len(options) > 1:
            conflict(group, options)
            choice = chosen(group, False)
            if choice is not None and choice is not canonical:
                picked = next((option["value"] for option in options if option["client_id"] == choice.id), _group_values(choice, fields))
                values.update({field: picked.get(field) for field in fields})

    # The client has been with the clinic since the older file.
    created = [(client.file_creation_date, client.id) for client in clients if client.file_creation_date]
    if created and min(created)[0] != canonical.file_creation_date:
        values["file_creation_date"] = min(created)[0]
        filled.append({"field": "file_creation_date", "client_id": min(created)[1], "value": min(created)[0]})

    _plan_consent(canonical, clients, values, filled, conflict, chosen)
    _keep_both(canonical, values, [item for item in conflicts if item["both"] and choices.get(item["field"]) in (None, BOTH)])
    return {"values": values, "filled": filled, "conflicts": conflicts}


def _plan_consent(canonical, clients, values, filled, conflict, chosen):
    """Only an explicit answer replaces a missing one, and a "no" becomes "yes" only when staff choose it."""
    field = "send_notifications"
    answers = [client for client in clients if _consent_answer(client) is not None]
    option = lambda client: {"client_id": client.id, "value": bool(client.send_notifications),
                             "asked_at": client.marketing_asked_at}
    if answers:
        # The surviving file's own answer is listed first, then the newest one.
        answers.sort(key=lambda client: (client is not canonical, -client.marketing_asked_at.timestamp()))
        if len({_consent_answer(client) for client in answers}) == 1:
            if answers[0] is not canonical:
                values.update({name: getattr(answers[0], name) for name in CONSENT})
                if bool(canonical.send_notifications) != bool(answers[0].send_notifications):
                    filled.append({"field": field, **option(answers[0])})
            return
        options = []
        for client in answers:
            if all(item["value"] != bool(client.send_notifications) for item in options):
                options.append(option(client))
    else:
        others = [client for client in clients if client.send_notifications]
        if canonical.send_notifications or not others:
            return
        options = [option(canonical), option(others[0])]
    conflict(field, options)
    choice = chosen(field, False)
    if choice is None:
        # Published desktops cannot ask, so the cautious answer stays.
        choice = next(client for item in options for client in clients if client.id == item["client_id"] and not item["value"])
    if choice is not canonical:
        values.update({name: getattr(choice, name) for name in CONSENT})


def _keep_both(canonical, values, conflicts) -> None:
    """Different notes and phones all stay when staff asked for both, or when a published desktop could not ask."""
    current = lambda field: values.get(field, getattr(canonical, field))
    for item in sorted(conflicts, key=lambda item: item["field"] not in NOTES):
        if item["field"] in NOTES:
            values[item["field"]] = "\n".join(option["value"].strip() for option in item["options"])
            continue
        for option in item["options"]:
            if _phone(option["value"]) in {_phone(current(column)) for column in PHONE_COLUMNS}:
                continue
            free = next((column for column in ("additional_phone", *PHONE_COLUMNS) if _empty(current(column))), None)
            if free:
                values[free] = option["value"]
            else:
                values["notes"] = "\n".join(filter(None, [(current("notes") or "").strip(), f"☎ {option['value'].strip()}"]))


def unresolved(plan) -> dict:
    return {item["field"]: None for item in plan["conflicts"] if not item["resolved"]}


def replaced_values(canonical, values) -> dict:
    return jsonable_encoder({field: {"before": getattr(canonical, field), "after": value}
                             for field, value in values.items() if getattr(canonical, field) != value})
