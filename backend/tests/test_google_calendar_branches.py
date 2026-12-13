"""Per-branch Google calendars: connection defaults, branch opt-in and entries added in Google."""
from datetime import datetime, timedelta
from unittest.mock import Mock

import pytest
from fastapi import HTTPException

from models import CalendarEvent, GoogleCalendarSync
from services import google_calendar as calendar
from services import google_calendar_pull as pull
from backend.tests.test_company_client_records import scope  # noqa: F401
from backend.tests.test_google_calendar import appointment, mock_connection, queued, response, setup  # noqa: F401

BRANCH_CALENDAR = 'branch-a@group.calendar.google.com'


def new_connection(s, monkeypatch):
    s.user.google_account_connected = False
    s.user.google_account_email = None
    s.user.google_calendar_sync_enabled = False
    s.db.commit()
    mock_connection(monkeypatch)
    result = s.http.post('/google/calendar/connect', json={'access_token': 'marker', 'refresh_token': 'refresh-marker'})
    assert result.status_code == 200, result.text
    return result.json()


def test_new_connection_turns_on_both_directions_but_syncs_no_branch_yet(setup, monkeypatch):
    s = setup
    status = new_connection(s, monkeypatch)
    assert status['enabled'] is True and status['import_enabled'] is True
    assert status['per_branch'] is True and status['synced_branches'] == 0
    appt = appointment(s)
    calendar.enqueue(s.db, appt)
    s.db.commit()
    assert s.db.query(GoogleCalendarSync).count() == 0
    routing = s.http.get('/google/calendar/routing').json()
    assert routing['per_branch'] is True and all(not clinic['synced'] for clinic in routing['clinics'])


def test_each_branch_syncs_only_once_given_a_calendar_and_stops_when_turned_off(setup, monkeypatch):
    s = setup
    new_connection(s, monkeypatch)
    in_a = appointment(s)
    s.db.commit()
    s.network.return_value = response(data={'items': [{'id': BRANCH_CALENDAR, 'summary': 'A', 'accessRole': 'owner'}]})
    saved = s.http.put('/google/calendar/routing', json={'clinic_id': s.a.id, 'calendar_id': BRANCH_CALENDAR})
    assert saved.status_code == 200, saved.text
    rows = s.db.query(GoogleCalendarSync).all()
    assert [(row.appointment_id, row.calendar_id) for row in rows] == [(in_a.id, BRANCH_CALENDAR)]
    assert s.http.get('/google/calendar/status').json()['synced_branches'] == 1
    off = s.http.put('/google/calendar/routing', json={'clinic_id': s.a.id, 'enabled': False})
    assert off.status_code == 200 and not next(c for c in off.json()['clinics'] if c['id'] == s.a.id)['synced']
    assert rows[0].action == 'delete' and rows[0].status == 'pending'


def test_created_branch_calendar_turns_the_branch_on(setup, monkeypatch):
    s = setup
    new_connection(s, monkeypatch)
    appt = appointment(s)
    s.db.commit()
    s.network.return_value = response(data={'id': BRANCH_CALENDAR})
    created = s.http.post('/google/calendar/calendars', json={'clinic_id': s.a.id})
    assert created.status_code == 200, created.text
    route = created.json()['routes'][str(s.a.id)]
    assert route['calendar_id'] == BRANCH_CALENDAR and route['enabled'] is True and 'creation_pending' not in route
    assert s.db.query(GoogleCalendarSync).filter_by(appointment_id=appt.id).one().calendar_id == BRANCH_CALENDAR


def test_older_connections_keep_primary_until_they_switch_to_branches(setup):
    s = setup
    appt, row = queued(s)
    assert s.user.google_calendar_per_branch is False and row.calendar_id == 'primary'
    calendar.run_once(s.db)
    assert row.status == 'synced'
    switched = s.http.post('/google/calendar/preferences', json={'per_branch': True})
    assert switched.status_code == 200 and switched.json()['per_branch'] is True
    assert row.action == 'delete' and row.status == 'pending'
    assert s.http.post('/google/calendar/preferences', json={'per_branch': False}).status_code == 409


def phone_event(event_id='phone-1', summary='Lens delivery', at='09:00', **fields):
    starts = datetime.combine(datetime.now(pull.CLINIC_TIME).date() + timedelta(days=1),
        datetime.strptime(at, '%H:%M').time(), pull.CLINIC_TIME)
    return {'id': event_id, 'etag': f'{event_id}-{at}', 'status': 'confirmed', 'summary': summary,
        'updated': calendar.now().isoformat(), 'start': {'dateTime': starts.isoformat()},
        'end': {'dateTime': (starts + timedelta(minutes=20)).isoformat()}, **fields}


def pull_items(s, *items):
    s.user.google_calendar_pull_at = calendar.now() - timedelta(seconds=1)
    s.db.commit()
    s.network.reset_mock()
    s.network.side_effect = None
    s.network.return_value = response(data={'items': list(items)})
    assert pull.run_pull_once(s.db)


def test_entries_added_in_a_branch_calendar_appear_in_that_branch(setup, monkeypatch):
    s = setup
    new_connection(s, monkeypatch)
    s.user.google_token_key_id = calendar.token_key_id()
    s.user.google_calendar_routes = {str(s.a.id): {'calendar_id': BRANCH_CALENDAR, 'enabled': True}}
    ours = phone_event('prysm-written', extendedProperties={'private': {'prysmAppointmentId': '7'}})
    pull_items(s, phone_event(), ours)
    assert BRANCH_CALENDAR.replace('@', '%40') in s.network.call_args.args[1]
    assert s.network.call_args.kwargs['params']['showDeleted'] == 'true'
    entry = s.db.query(CalendarEvent).one()
    assert (entry.clinic_id, entry.user_id, entry.text, entry.time, entry.duration) == (s.a.id, s.user.id, 'Lens delivery', '09:00', 20)
    pull_items(s, phone_event(at='11:30', summary='Lens delivery (moved)'))
    entry = s.db.query(CalendarEvent).one()
    assert (entry.time, entry.text) == ('11:30', 'Lens delivery (moved)')
    pull_items(s, phone_event(status='cancelled'))
    assert s.db.query(CalendarEvent).count() == 0


def test_google_cancellation_waits_until_workspace_is_writable(setup, monkeypatch):
    s = setup
    new_connection(s, monkeypatch)
    s.user.google_token_key_id = calendar.token_key_id()
    s.user.google_calendar_routes = {str(s.a.id): {'calendar_id': BRANCH_CALENDAR, 'enabled': True}}
    pull_items(s, phone_event())
    denied = Mock(side_effect=HTTPException(status_code=403))
    with monkeypatch.context() as read_only:
        read_only.setattr(pull, 'enforce_workspace', denied)
        pull_items(s, phone_event(status='cancelled'))
        denied.assert_called_once_with(s.db, s.user.company_id, write=True)
        assert s.db.query(CalendarEvent).count() == 1
        assert s.user.google_calendar_pull_error == 'failed'
    pull_items(s, phone_event(status='cancelled'))
    assert s.db.query(CalendarEvent).count() == 0


def test_primary_or_shared_calendars_and_older_connections_never_import(setup, monkeypatch):
    s = setup
    s.user.google_token_key_id = calendar.token_key_id()
    s.user.google_calendar_routes = {str(s.a.id): {'calendar_id': BRANCH_CALENDAR}}
    assert calendar.dedicated_calendars(s.user) == {}
    s.user.google_calendar_per_branch = True
    s.user.google_calendar_routes = {str(s.a.id): {'calendar_id': 'primary'}, str(s.b.id): {'calendar_id': 'shared'},
        '99': {'calendar_id': 'shared'}}
    assert calendar.dedicated_calendars(s.user) == {}
    s.user.google_calendar_routes = {str(s.a.id): {'calendar_id': BRANCH_CALENDAR, 'enabled': False}}
    assert calendar.dedicated_calendars(s.user) == {}


def phone_entry(s, text='Lens delivery'):
    from EndPoints import calendar_events
    s.http.app.include_router(calendar_events.router)
    s.user.google_calendar_per_branch = True
    s.user.google_token_key_id = calendar.token_key_id()
    s.user.google_calendar_routes = {str(s.b.id): {'calendar_id': BRANCH_CALENDAR, 'enabled': True}}
    entry = CalendarEvent(company_id=s.user.company_id, clinic_id=s.b.id, user_id=s.user.id,
        date=datetime.now(pull.CLINIC_TIME).date() + timedelta(days=1), time='09:00', duration=20, text=text,
        google_user_id=s.user.id, google_calendar_id=BRANCH_CALENDAR, google_event_id='phone-1')
    s.db.add(entry)
    s.db.commit()
    s.network.reset_mock()
    s.network.return_value = response(data={'etag': 'moved'})
    return entry


def test_moving_a_phone_entry_in_prysm_moves_it_in_google(setup):
    s = setup
    entry = phone_entry(s, text='')
    listed = s.http.get('/calendar-events', params={'clinic_id': s.b.id}).json()
    assert listed[0]['from_google'] is True
    body = {'date': entry.date.isoformat(), 'time': '10:30', 'duration': 45, 'text': ''}
    moved = s.http.put(f'/calendar-events/{entry.id}', json=body)
    assert moved.status_code == 200, moved.text
    method, url = s.network.call_args.args[:2]
    sent = s.network.call_args.kwargs['json']
    assert method == 'PATCH' and url.endswith('/phone-1') and BRANCH_CALENDAR.replace('@', '%40') in url
    assert sent['start']['dateTime'][10:19] == 'T10:30:00' and sent['end']['dateTime'][10:19] == 'T11:15:00'
    assert 'summary' not in sent
    # Prysm's own entries still need a title.
    assert s.http.post('/calendar-events', json={**body, 'clinic_id': s.b.id}).status_code == 422


def test_deleting_a_phone_entry_in_prysm_removes_it_from_google(setup):
    s = setup
    entry = phone_entry(s)
    assert s.http.delete(f'/calendar-events/{entry.id}').status_code == 200
    assert s.network.call_args.args[0] == 'DELETE'
    assert s.db.query(CalendarEvent).count() == 0


def test_moving_a_titled_entry_only_sends_summary_if_the_title_changed(setup):
    s = setup
    entry = phone_entry(s)
    body = {'date': entry.date.isoformat(), 'time': '10:30', 'duration': 30, 'text': entry.text}
    assert s.http.put(f'/calendar-events/{entry.id}', json=body).status_code == 200
    assert 'summary' not in s.network.call_args.kwargs['json']

    assert s.http.put(f'/calendar-events/{entry.id}', json={**body, 'text': ''}).status_code == 200
    assert s.network.call_args.kwargs['json']['summary'] == ''


@pytest.mark.parametrize('disabled', ['paused', 'detached', 'rerouted', 'other_key'])
def test_edit_and_delete_stay_local_without_a_current_google_route(setup, disabled):
    s = setup
    entry = phone_entry(s)
    if disabled == 'paused':
        s.user.google_calendar_sync_enabled = False
    elif disabled == 'other_key':
        s.user.google_token_key_id = 'different-environment'
    else:
        s.user.google_calendar_routes = {str(s.b.id): {
            'calendar_id': BRANCH_CALENDAR if disabled == 'detached' else 'other-calendar',
            'enabled': disabled != 'detached',
        }}
    s.db.commit()

    body = {'date': entry.date.isoformat(), 'time': '10:30', 'duration': 30, 'text': entry.text}
    moved = s.http.put(f'/calendar-events/{entry.id}', json=body)
    assert moved.status_code == 200
    assert moved.json()['time'] == '10:30'
    assert s.http.delete(f'/calendar-events/{entry.id}').status_code == 200
    s.network.assert_not_called()
