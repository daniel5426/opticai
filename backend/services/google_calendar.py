"""Calendar writes belong to the API, with durable, repeat-safe owner mappings."""
import hashlib
from urllib.parse import quote
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import requests
from sqlalchemy import or_
from auth import decrypt_secret, encrypt_secret
from config import settings
from models import Appointment, Client, Clinic, GoogleCalendarSync, User

BASE = 'https://www.googleapis.com/calendar/v3/calendars/primary/events'
CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar'


def now():
    return datetime.now(timezone.utc)


class CalendarError(Exception):
    def __init__(self, code, reconnect=False, retry=True):
        self.code, self.reconnect, self.retry = code, reconnect, retry
        super().__init__(code)


def token_key_id():
    # A non-secret routing fingerprint; tokens remain encrypted. Local/staging
    # APIs can share a DB without consuming credentials encrypted by another key.
    return hashlib.sha256(('prysm-calendar-key:' + (settings.TOKEN_ENCRYPTION_KEY or settings.SECRET_KEY)).encode()).hexdigest()


def credentials(kind):
    prefix = 'GOOGLE_DESKTOP' if kind == 'desktop' else 'GOOGLE_WEB'
    client_id = getattr(settings, prefix + '_CLIENT_ID')
    secret = getattr(settings, prefix + '_CLIENT_SECRET')
    return {'client_id': client_id, 'client_secret': secret} if client_id and secret else None


def refresh(owner):
    token = decrypt_secret(owner.google_refresh_token)
    if not token:
        raise CalendarError('reconnect', reconnect=True)
    # Pre-rollout tokens have no provenance. Try only this project's configured
    # clients, then remember the successful audience. Never discard old secrets.
    kinds = [owner.google_oauth_client_type] if owner.google_oauth_client_type else ['web', 'desktop']
    configured = False
    for kind in kinds:
        config = credentials(kind)
        if not config:
            continue
        configured = True
        response = requests.post('https://oauth2.googleapis.com/token', data={**config,
            'grant_type': 'refresh_token', 'refresh_token': token}, timeout=10)
        if response.ok:
            data = response.json()
            if not data.get('access_token'):
                raise CalendarError('provider_unavailable')
            owner.google_access_token = encrypt_secret(data['access_token'])
            if data.get('refresh_token'):
                owner.google_refresh_token = encrypt_secret(data['refresh_token'])
            owner.google_oauth_client_type = kind
            owner.google_token_expiry = now() + timedelta(seconds=int(data.get('expires_in', 3600)))
            return data['access_token']
        error = response.json().get('error', '')
        if response.status_code == 429 or response.status_code >= 500:
            raise CalendarError('provider_unavailable')
        if error not in ('invalid_grant', 'invalid_client', 'unauthorized_client'):
            raise CalendarError('provider_rejected', retry=False)
    if not configured:
        raise CalendarError('not_configured', retry=False)
    raise CalendarError('reconnect', reconnect=True)


def calendar_request(owner, method, url, **kwargs):
    if not owner or not owner.is_active or not owner.google_account_connected:
        raise CalendarError('reconnect', reconnect=True)
    expiry = owner.google_token_expiry
    if expiry and expiry.tzinfo is None:
        expiry = expiry.replace(tzinfo=timezone.utc)
    token = decrypt_secret(owner.google_access_token)
    # Legacy tokens remain usable until Google rejects them; their real expiry
    # must not be invented. Known expired tokens refresh before the API call.
    if not token or expiry and expiry <= now() + timedelta(seconds=60):
        token = refresh(owner)
    params = kwargs.pop('params', {'sendUpdates': 'none'} if method != 'GET' and '/events' in url else {})
    headers = kwargs.pop('headers', {})

    def send(access):
        return requests.request(method, url, headers={**headers, 'Authorization': 'Bearer ' + access},
            params=params, timeout=15, **kwargs)
    response = send(token)
    if response.status_code == 401:
        response = send(refresh(owner))
    if response.status_code == 401:
        raise CalendarError('reconnect', reconnect=True)
    if response.status_code == 403:
        reasons = [e.get('reason') for e in response.json().get('error', {}).get('errors', [])]
        if set(reasons) & {'rateLimitExceeded', 'userRateLimitExceeded', 'quotaExceeded'}:
            raise CalendarError('provider_unavailable')
        raise CalendarError('permission', reconnect=True)
    if response.status_code == 429 or response.status_code >= 500:
        raise CalendarError('provider_unavailable')
    return response


def event_id(appointment_id, owner_id, generation):
    return hashlib.sha256(f'prysm:{appointment_id}:{owner_id}:{generation}'.encode()).hexdigest()


def events_url(calendar_id='primary'):
    return 'https://www.googleapis.com/calendar/v3/calendars/' + quote(calendar_id, safe='') + '/events'


def route_for(owner, clinic_id):
    return (owner.google_calendar_routes or {}).get(str(clinic_id), {})


def branch_enabled(owner, clinic_id):
    """Per-branch connections sync only branches given a calendar; older ones sync all."""
    route = route_for(owner, clinic_id)
    if 'enabled' in route:
        return bool(route['enabled'])
    return bool(route.get('calendar_id')) or not owner.google_calendar_per_branch


def dedicated_calendars(owner):
    """Branch calendars (never the primary one) that belong to exactly one enabled branch."""
    if not owner.google_calendar_per_branch:
        return {}  # Older connections never chose to receive entries from their calendars.
    owners = {}
    for clinic_id, route in (owner.google_calendar_routes or {}).items():
        calendar_id = route.get('calendar_id')
        if calendar_id and calendar_id != 'primary' and branch_enabled(owner, clinic_id):
            owners.setdefault(calendar_id, set()).add(int(clinic_id))
    return {calendar_id: clinics.pop() for calendar_id, clinics in owners.items() if len(clinics) == 1}


def eligible(owner, appointment):
    if not owner.is_active or owner.company_id != appointment.company_id:
        return False
    if not branch_enabled(owner, appointment.clinic_id):
        return False
    if appointment.user_id == owner.id:
        return True
    route = route_for(owner, appointment.clinic_id)
    return owner.role_level >= 4 and appointment.user_id is not None and (route.get('all_workers', False) or appointment.user_id in route.get('workers', []))


def enqueue(db, appointment, previous_owner_id=None, previous_event_id=None, *, force=False, receiver_id=None, skip_receiver_id=None):
    """Caller commits queue intent atomically with the appointment mutation."""
    db.flush()
    # Serialize the mapping lookup, including first creation, on its parent row.
    db.query(Appointment).filter_by(id=appointment.id).with_for_update().execution_options(include_deleted=True).first()
    owners = {value for value in (appointment.user_id, previous_owner_id) if value}
    owners.update(r.user_id for r in db.query(GoogleCalendarSync).filter_by(appointment_id=appointment.id).all())
    owners.update(u.id for u in db.query(User).filter_by(company_id=appointment.company_id, is_active=True).filter(User.role_level >= 4).all()
                  if eligible(u, appointment) and u.google_account_connected)
    if receiver_id is not None:
        owners = {receiver_id}
    owners.discard(skip_receiver_id)
    for owner_id in sorted(owners):
        owner = db.get(User, owner_id)
        if not owner or owner.company_id != appointment.company_id:
            continue
        row = db.query(GoogleCalendarSync).filter_by(appointment_id=appointment.id, user_id=owner_id).with_for_update().first()
        deleting = bool(appointment.deleted_at or not eligible(owner, appointment))
        if owner_id != appointment.user_id and owner_id != previous_owner_id:
            legacy_id = None
        elif owner_id == previous_owner_id:
            legacy_id = previous_event_id
        elif previous_owner_id is not None or previous_event_id is not None:
            legacy_id = None  # An event ID belongs to its previous examiner/account.
        else:
            legacy_id = appointment.google_calendar_event_id
        if not row:
            if not legacy_id and (deleting or not owner.google_account_connected or not (force or owner.google_calendar_sync_enabled)):
                continue
            row = GoogleCalendarSync(appointment_id=appointment.id, user_id=owner_id,
                account_email=owner.google_account_email, event_id=legacy_id or event_id(appointment.id, owner_id, 0), generation=0,
                calendar_id='primary' if legacy_id else route_for(owner, appointment.clinic_id).get('calendar_id', 'primary'))
            db.add(row)
        if not deleting and not force and not owner.google_calendar_sync_enabled:
            continue
        target = route_for(owner, appointment.clinic_id).get('calendar_id', 'primary')
        if not deleting and (row.calendar_id or 'primary') != target:
            row.retired_events = [*(row.retired_events or []), {'calendar_id': row.calendar_id or 'primary', 'event_id': row.event_id}]
            row.generation += 1
            row.event_id = event_id(appointment.id, owner_id, row.generation)
            row.calendar_id = target
            row.remote_etag = None
        if row.status == 'deleted' and not deleting:
            row.generation += 1
            row.event_id = event_id(appointment.id, owner_id, row.generation)
        row.action = 'delete' if deleting else 'upsert'
        row.status, row.attempts, row.available_at, row.error_code = 'pending', 0, now(), None
    if previous_owner_id and previous_owner_id != appointment.user_id:
        appointment.google_calendar_event_id = None
    appointment.calendar_sync_owned = True


def push_entry(db, entry, *, delete=False, changed_title=None):
    """Attempt a provider write for an entry mirrored from an active branch route."""
    if not entry.google_event_id or not entry.google_user_id or not entry.google_calendar_id:
        return False
    # Preference and connection changes lock this same row.
    owner = db.query(User).filter_by(id=entry.google_user_id).populate_existing().with_for_update().first()
    if (not owner or not owner.is_active or not owner.google_account_connected
            or not owner.google_calendar_sync_enabled or owner.company_id != entry.company_id
            or (owner.role_level < 4 and owner.clinic_id != entry.clinic_id)
            or owner.google_token_key_id != token_key_id()
            or dedicated_calendars(owner).get(entry.google_calendar_id) != entry.clinic_id):
        return False
    url = events_url(entry.google_calendar_id) + '/' + quote(entry.google_event_id, safe='')
    try:
        if delete:
            response = calendar_request(owner, 'DELETE', url)
            ok = response.status_code in (200, 204, 404, 410)
        else:
            start = datetime.combine(entry.date, datetime.strptime(entry.time, '%H:%M').time()).replace(tzinfo=ZoneInfo('Asia/Jerusalem'))
            end = start + timedelta(minutes=entry.duration or 30)
            body = {'start': {'dateTime': start.isoformat(), 'timeZone': 'Asia/Jerusalem'},
                    'end': {'dateTime': end.isoformat(), 'timeZone': 'Asia/Jerusalem'}}
            if changed_title is not None:
                body['summary'] = changed_title
            response = calendar_request(owner, 'PATCH', url, json=body)
            ok = response.ok
    except (CalendarError, requests.RequestException, ValueError):
        ok = False
    db.commit()  # Keep any access-token refresh.
    return ok


def payload(db, appointment):
    start = datetime.combine(appointment.date, datetime.strptime(str(appointment.time)[:5], '%H:%M').time()).replace(tzinfo=ZoneInfo('Asia/Jerusalem'))
    client = db.get(Client, appointment.client_id)
    clinic = db.get(Clinic, appointment.clinic_id)
    name = ' '.join(filter(None, (client.first_name, client.last_name))) if client else ''
    return {'summary': ' — '.join(filter(None, (name, appointment.exam_name))) or 'Prysm',
        'description': appointment.note or '', 'location': clinic.name if clinic else '',
        'start': {'dateTime': start.isoformat(), 'timeZone': 'Asia/Jerusalem'},
        'end': {'dateTime': (start + timedelta(minutes=appointment.duration or 30)).isoformat(), 'timeZone': 'Asia/Jerusalem'},
        'extendedProperties': {'private': {'prysmAppointmentId': str(appointment.id)}},
        'visibility': 'private'}


def process(db, row):
    appointment = db.query(Appointment).filter_by(id=row.appointment_id).execution_options(include_deleted=True).with_for_update().first()
    owner = db.query(User).filter_by(id=row.user_id).with_for_update().first()
    if owner and owner.google_token_key_id and owner.google_token_key_id != token_key_id():
        raise CalendarError('wrong_worker_key')
    if owner and owner.google_token_key_id is None and owner.google_account_connected:
        if (owner.google_access_token or owner.google_refresh_token) and not (decrypt_secret(owner.google_access_token) or decrypt_secret(owner.google_refresh_token)):
            raise CalendarError('wrong_worker_key')
        owner.google_token_key_id = token_key_id()
    if not appointment or not owner or appointment.company_id != owner.company_id:
        raise CalendarError('scope', retry=False)
    if row.account_email and row.account_email != owner.google_account_email:
        # Never apply an old account's event IDs to a newly connected account.
        raise CalendarError('account_changed', retry=False)
    deleting = row.action == 'delete' or appointment.deleted_at or not eligible(owner, appointment)
    for retired in row.retired_events or []:
        old = calendar_request(owner, 'DELETE', events_url(retired['calendar_id']) + '/' + quote(retired['event_id'], safe=''))
        if old.status_code not in (200, 204, 404, 410):
            raise CalendarError('calendar_unavailable', retry=False)
    row.retired_events = []
    base = events_url(row.calendar_id or 'primary')
    if deleting:
        response = calendar_request(owner, 'DELETE', f'{base}/{quote(row.event_id, safe="")}')
        if response.status_code not in (200, 204, 404, 410):
            raise CalendarError('provider_rejected', retry=False)
        row.status = 'deleted'
        row.remote_etag = None
        if appointment.user_id == owner.id and appointment.google_calendar_event_id == row.event_id:
            appointment.google_calendar_event_id = None
    else:
        if not appointment.date or not appointment.time:
            raise CalendarError('invalid_appointment', retry=False)
        body = payload(db, appointment)
        if appointment.user_id != owner.id:
            examiner = db.get(User, appointment.user_id)
            if examiner:
                body['summary'] += ' — ' + (examiner.full_name or examiner.username)
        response = calendar_request(owner, 'PUT', f'{base}/{quote(row.event_id, safe="")}', json=body)
        if response.status_code in (404, 410):
            # A deleted event ID cannot be reused. Only rotate after a confirmed
            # tombstone; uncertain inserts always retry the SAME deterministic ID.
            if response.status_code == 410:
                row.generation += 1
                row.event_id = event_id(appointment.id, owner.id, row.generation)
            response = calendar_request(owner, 'POST', base, json={**body, 'id': row.event_id})
            if response.status_code == 409:
                response = calendar_request(owner, 'PUT', f'{base}/{quote(row.event_id, safe="")}', json=body)
        if response.status_code not in (200, 201):
            raise CalendarError('provider_rejected', retry=False)
        row.remote_etag = response.json().get('etag')
        if appointment.user_id == owner.id:
            appointment.google_calendar_event_id = row.event_id
        row.account_email = owner.google_account_email
        row.status = 'synced'
    row.synced_at, row.error_code = now(), None


def run_once(db):
    # Parent then mapping then user locks: same order as enqueues and concurrent
    # mutations. One network operation group per transaction, skip busy records.
    candidates = db.query(GoogleCalendarSync.appointment_id, User.google_token_key_id,
        User.google_access_token, User.google_refresh_token, User.google_account_connected).join(
        User, GoogleCalendarSync.user_id == User.id).filter(
        GoogleCalendarSync.status == 'pending', GoogleCalendarSync.available_at <= now(),
        or_(User.google_token_key_id == token_key_id(), User.google_token_key_id.is_(None))).order_by(
        GoogleCalendarSync.available_at, GoogleCalendarSync.id).limit(50).all()
    parent = None
    for appointment_id, key_id, access, refresh_token, connected in candidates:
        if key_id is None and connected and (access or refresh_token) and not (decrypt_secret(access) or decrypt_secret(refresh_token)):
            continue  # An older token owned by another encryption realm.
        parent = db.query(Appointment).filter_by(id=appointment_id).execution_options(
            include_deleted=True).with_for_update(skip_locked=True).first()
        if parent:
            break
    if not parent:
        db.rollback()
        return False
    row = db.query(GoogleCalendarSync).join(User, GoogleCalendarSync.user_id == User.id).filter(
        GoogleCalendarSync.appointment_id == parent.id, GoogleCalendarSync.status == 'pending',
        GoogleCalendarSync.available_at <= now(), or_(User.google_token_key_id == token_key_id(), User.google_token_key_id.is_(None))).order_by(
        GoogleCalendarSync.id).with_for_update(of=GoogleCalendarSync, skip_locked=True).first()
    if not row:
        db.rollback()
        return False
    row.attempts += 1
    try:
        process(db, row)
    except (CalendarError, requests.RequestException, ValueError) as error:
        if not isinstance(error, CalendarError):
            error = CalendarError('provider_unavailable')
        if error.code == 'wrong_worker_key':
            db.rollback()
            return False
        row.error_code = error.code
        row.status = 'reconnect' if error.reconnect else ('pending' if error.retry and row.attempts < 10 else 'failed')
        row.available_at = now() + timedelta(seconds=min(3600, 15 * 2 ** min(row.attempts, 8)))
    db.commit()
    return True
