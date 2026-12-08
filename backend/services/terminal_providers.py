"""PayPlus and SUMIT wire formats. Keep provider responses out of logs and API errors."""
import base64
from dataclasses import dataclass
from datetime import datetime
from zoneinfo import ZoneInfo
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import hashlib
import hmac
import json
from uuid import UUID

import httpx

from auth import decrypt_secret
from config import settings


PAYPLUS_URL = {
    "staging": "https://restapidev.payplus.co.il/api/v1.0",
    "production": "https://restapi.payplus.co.il/api/v1.0",
}
SUMIT_URL = "https://api.sumit.co.il"


class ProviderError(Exception):
    def __init__(self, *, rejected=False):
        self.rejected = rejected


def credentials(connection):
    value = decrypt_secret(connection.encrypted_credentials)
    if not value:
        raise ProviderError()
    return json.loads(value)


def request(method, url, **kwargs):
    try:
        response = httpx.request(method, url, **kwargs)
        result = response.json()
    except (httpx.HTTPError, ValueError) as exc:
        raise ProviderError() from exc
    if not isinstance(result, (dict, list)) or response.status_code >= 500:
        raise ProviderError()
    if response.status_code in (401, 403, 422):
        raise ProviderError(rejected=True)
    return result


def payplus(connection, path, *, method="POST", payload=None, params=None, timeout=12):
    key = credentials(connection)
    return request(method, PAYPLUS_URL[connection.environment] + path, params=params, json=payload,
                   headers={"api-key": key["key"], "secret-key": key["secret"]}, timeout=timeout)


def sumit(connection, path, payload=None):
    result = request("POST", SUMIT_URL + path, timeout=15,
                     json={"Credentials": credentials(connection), **(payload or {})})
    if isinstance(result, dict) and result.get("Status") == 0 and isinstance(result.get("Data"), dict):
        return result["Data"]
    raise ProviderError(rejected=isinstance(result, dict) and result.get("Status") == 1)


def minor(value):
    try:
        number = Decimal(str(value))
        return int((number * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
    except (InvalidOperation, ValueError, OverflowError):
        return None


def uid(value):
    try:
        return str(UUID(str(value)))
    except (ValueError, TypeError):
        return None


def payplus_success(response):
    result = response.get("results") if isinstance(response, dict) else None
    return isinstance(result, dict) and str(result.get("code")) == "0" and result.get("status") == "success"


def provider_rows(value):
    """PayPlus dictionary/device responses may use an array or nested data objects."""
    if isinstance(value, list):
        for item in value:
            yield from provider_rows(item)
    elif isinstance(value, dict):
        yield value
        for value in value.values():
            if isinstance(value, (dict, list)):
                yield from provider_rows(value)


def devices(connection):
    response = payplus(connection, "/MyTerminals", method="GET")
    if not isinstance(response, list) and not payplus_success(response):
        raise ProviderError(rejected=True)
    data = response if isinstance(response, list) else response.get("data")
    terminals = {identifier for row in provider_rows(data)
                 if row.get("status") is not False
                 and (identifier := uid(row.get("terminal_uid") or row.get("uuid") or row.get("uid")))}
    result = {}
    for terminal in list(sorted(terminals))[:10]:
        try:
            found = payplus(connection, "/Device/List", method="GET", params={"terminal_uid": terminal}, timeout=4)
        except ProviderError:
            continue
        if isinstance(found, list) or payplus_success(found):
            rows = found if isinstance(found, list) else found.get("data")
            for row in provider_rows(rows):
                device = uid(row.get("device_uid"))
                if device:
                    result[device] = {"uid": device, "terminal_uid": terminal,
                                      "label": str(row.get("device_name") or row.get("name") or device)[:100]}
    return list(result.values())


def verify_device(connection, device):
    response = payplus(connection, "/Device/List", method="GET", params={"device_uid": device})
    if isinstance(response, list) or payplus_success(response):
        rows = list(provider_rows(response if isinstance(response, list) else response.get("data")))
        explicit_devices = {uid(row["device_uid"]) for row in rows if row.get("device_uid")}
        if explicit_devices and explicit_devices != {device}:
            raise ProviderError(rejected=True)
        terminal = next((value for row in rows if (value := uid(row.get("terminal_uid")))), None)
        if terminal:
            label = next((row.get("device_name") for row in rows if row.get("device_name")), None)
            return terminal, str(label or device)[:100]
    raise ProviderError(rejected=True)


def charge(connection, operation):
    callback = settings.API_PUBLIC_URL + settings.API_V1_STR + "/terminal-payments/webhook/" + operation.id
    return payplus(connection, "/Device/TransactionByDevice", timeout=100, payload={
        "device_uid": operation.device_uid,
        "charge_method": 1,
        "amount": operation.amount_minor / 100,
        "currency_code": "ILS",
        "credit_terms": 1,
        "initial_invoice": False,
        "create_token": False,
        "extra_info": operation.id,
        "callback_url": callback,
    })


def refund(connection, operation, original_uid):
    return payplus(connection, "/Transactions/RefundByTransactionUID", payload={
        "transaction_uid": original_uid, "amount": operation.amount_minor / 100,
        "more_info": operation.id, "initial_invoice": False,
    })


def cancel(connection, operation):
    return payplus(connection, "/Device/CancelEmvTransaction", params={"device_uid": operation.device_uid})


def lookup(connection, operation):
    payload = {"transaction_uid": operation.provider_uid} if operation.provider_uid else {"more_info": operation.id}
    return payplus(connection, "/Transactions/View", payload=payload)


@dataclass(frozen=True)
class Transaction:
    state: str
    uid: str
    card: dict
    occurred_at: datetime | None = None


def transaction(response, operation, *, direct=False):
    if not payplus_success(response):
        return None
    data = response.get("data")
    rows = data if isinstance(data, list) else [data]
    matches = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        value, meta = row.get("transaction"), row.get("data")
        if not isinstance(value, dict) or not isinstance(meta, dict):
            continue
        identifier = uid(value.get("transaction_uid") or value.get("uid"))
        reference = value.get("more_info")
        referenced = reference == operation.id or identifier == operation.provider_uid
        if not identifier or not (referenced or (direct and operation.original_id and not reference)):
            continue
        amount = minor(value.get("amount"))
        if (amount is None or abs(amount) != operation.amount_minor or value.get("currency") != "ILS"
                or uid(meta.get("terminal_uid")) != operation.terminal_uid):
            continue
        kind = str(value.get("transaction_type") or "").lower()
        is_refund = "refund" in kind or "credit" in kind
        if not direct and (not kind or is_refund != bool(operation.original_id)):
            continue
        if not direct and not operation.original_id and kind not in ("charge", "emv pinpad"):
            continue
        status = str(value.get("status_code") or "")
        if not status.isdecimal():
            continue
        details = meta.get("card_information") or {}
        if not isinstance(details, dict):
            details = {}
        last_four = str(details.get("four_digits") or "")
        card = {"Payments": 1}
        if len(last_four) == 4 and last_four.isascii() and last_four.isdecimal():
            card["Last4Digits"] = last_four
        state = "canceled" if value.get("transaction_is_cancelled") is True else "approved" if int(status) == 0 else "declined"
        try:
            occurred_at = datetime.fromisoformat(str(value.get("date")))
            if occurred_at.tzinfo is None:
                occurred_at = occurred_at.replace(tzinfo=ZoneInfo("Asia/Jerusalem"))
        except ValueError:
            occurred_at = None
        matches.append(Transaction(state, identifier, card, occurred_at))
    return matches[0] if len(matches) == 1 else None


def valid_callback(secret, raw, payload, signature, agent):
    if not signature or agent != "PayPlus":
        return False
    compact = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()
    return any(hmac.compare_digest(
        base64.b64encode(hmac.digest(secret.encode(), value, hashlib.sha256)).decode(), signature,
    ) for value in (raw, compact))
