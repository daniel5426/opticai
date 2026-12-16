"""Order updates, reminders, ready-made campaigns and advertising rules against a real database state."""
import json
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo
import pytest
from fastapi import HTTPException
from auth import get_current_user
from campaign_models import CampaignContactClaim, CampaignDelivery, CampaignDetails, CampaignRun, MessagingClinic, MessagingLedger, MessagingSuppression, now
from config import settings
from EndPoints import client_messages, clients, settings as settings_endpoints
from models import Appointment, Campaign, Client, Clinic, ContactLensOrder, OpticalExam, Order, Settings, User
from services import campaign_engine as engine, campaign_filters, campaign_providers as providers, campaign_templates, messaging_billing as money, service_messages as service
from tests.test_campaign_messaging import state, quote_run  # noqa: F401  (shared fixture)
from workers.campaign_worker import deliver_once, schedule_once

ZONE = ZoneInfo('Asia/Jerusalem')


class Sms:
    name = 'fake'
    sent = []
    def billing(self, text):
        if len(text) > 134: raise ValueError('sms_tariff_not_configured')
        return 1, {'provider': 'fake'}
    def ready(self): return True
    def send(self, **message):
        self.sent.append(message)
        return providers.Outcome('submitted', 'sms-' + str(len(self.sent)))


@pytest.fixture
def app(state, monkeypatch):
    s = state
    monkeypatch.setattr(settings, 'SERVICE_MESSAGES_ENABLED', True)
    monkeypatch.setattr(settings, 'CAMPAIGN_PUBLIC_URL', 'https://api.prysm.co.il')
    s.sms = Sms(); s.sms.sent = []
    monkeypatch.setattr(providers, '_sms', s.sms)
    s.emails = []
    monkeypatch.setattr(providers, 'send_email', lambda *args: s.emails.append(args) or providers.Outcome('submitted', 'email-%d' % len(s.emails)))
    s.http.app.include_router(client_messages.router)
    s.http.app.include_router(clients.router)
    s.http.app.include_router(settings_endpoints.router)
    s.order = Order(client_id=s.a.id, company_id=s.company.id, clinic_id=s.clinic.id, order_date=date.today(), order_data={'details': {'order_status': service.READY}})
    s.lenses = ContactLensOrder(client_id=s.a.id, company_id=s.company.id, clinic_id=s.clinic.id, order_status='בביצוע', order_data={})
    s.db.add_all([s.order, s.lenses]); s.db.commit()
    s.path = f'/client-messages/orders/regular/{s.order.id}'
    s.payload = {'channel': 'sms', 'destination': '+972501234567', 'content': 'ההזמנה מוכנה', 'request_key': 'click-0001', 'expected_cost': 100000}
    return s


def rows(s, **scope):
    s.db.expire_all()
    return s.db.query(CampaignDelivery).filter_by(**scope).all()


def drain(s):
    while deliver_once(s.sessions): pass


# --- order updates

def test_order_update_is_sent_once_without_marketing_consent_or_link(app):
    s = app
    s.a.send_notifications = False
    s.db.add(MessagingSuppression(scope=s.company.id, channel='sms', destination='+972501234567', reason='unsubscribe')); s.db.commit()
    context = s.http.get(s.path).json()
    assert context['text'].startswith('שלום A, ההזמנה שלך מוכנה') and 'A, 03-5555555' in context['text']
    assert [c['destination'] for c in context['contacts']] == ['+972501234567', 'a@example.com']
    first, second = s.http.post(s.path + '/send', json=s.payload), s.http.post(s.path + '/send', json=s.payload)
    assert first.status_code == second.status_code == 200 and first.json()['id'] == second.json()['id']
    drain(s)
    assert [m['content'] for m in s.sms.sent] == ['ההזמנה מוכנה']
    row, = rows(s)
    assert row.status == 'submitted' and row.purpose == 'order' and row.campaign_id is None and row.settled
    s.db.refresh(s.acct); assert s.acct.balance == 100_000_000 - 100_000 and s.acct.reserved == 0
    history = s.http.get(s.path).json()['history']
    assert history[0]['state'] == 'sent' and history[0]['content'] == 'ההזמנה מוכנה'
    latest = s.http.post('/client-messages/orders/latest', json={'orders': [s.order.id], 'contact_lens_orders': [s.lenses.id]}).json()
    assert latest['orders'][str(s.order.id)]['state'] == 'sent' and latest['contact_lens_orders'] == {}


def test_order_email_has_no_advertising_parts(app):
    s = app
    assert s.http.post(s.path + '/send', json={**s.payload, 'channel': 'email', 'destination': 'a@example.com'}).status_code == 200
    drain(s)
    (delivery, reply_to, unsubscribe, _), = s.emails
    assert unsubscribe is None and reply_to == 'clinic@example.com' and 'פרסומת' not in delivery.subject


def test_email_provider_payload_only_offers_unsubscribe_on_advertising(monkeypatch):
    sent = []
    monkeypatch.setattr(providers, 'email_ready', lambda: True)
    monkeypatch.setattr(settings, 'CAMPAIGN_EMAIL_FROM', 'Prysm <mail@example.com>')
    monkeypatch.setattr(providers.httpx, 'post', lambda url, json, **_: sent.append(json) or providers.httpx.Response(200, json={'id': 'x'}))
    row = CampaignDelivery(id='a' * 32, destination='a@example.com', subject='s', content='שלום')
    providers.send_email(row, None, None, 'Clinic'); providers.send_email(row, None, 'https://u', 'Clinic')
    assert 'headers' not in sent[0] and 'https://u' not in json.dumps(sent[0])
    assert sent[1]['headers']['List-Unsubscribe'] == '<https://u>' and 'https://u' in sent[1]['html']


def test_imported_status_starts_with_an_empty_message_and_requested_status_wins(app):
    s = app
    path = f'/client-messages/orders/contact/{s.lenses.id}'
    assert s.http.get(path).json()['text'] == ''
    assert 'מוכנה' in s.http.get(path, params={'status': service.READY}).json()['text']


def test_order_message_can_go_to_a_family_member_but_nowhere_else(app):
    s = app
    from models import Family
    family = Family(name='F', company_id=s.company.id, clinic_id=s.clinic.id); s.db.add(family); s.db.flush()
    s.a.phone_mobile, s.a.family_id = None, family.id
    s.db.add(Client(company_id=s.company.id, clinic_id=s.clinic.id, first_name='Parent', phone_mobile='052-7654321', family_id=family.id)); s.db.commit()
    contact = next(c for c in s.http.get(s.path).json()['contacts'] if c['channel'] == 'sms')
    assert contact == {'channel': 'sms', 'destination': '+972527654321', 'own': False, 'name': 'Parent'}
    assert s.http.post(s.path + '/send', json=s.payload).json()['detail']['code'] == 'contact_changed'
    assert s.http.post(s.path + '/send', json={**s.payload, 'destination': contact['destination']}).status_code == 200


@pytest.mark.parametrize('change,code', [('balance', 'insufficient_balance'), ('cost', 'quote_stale'), ('empty', 'empty_sms'),
    ('long', 'sms_too_long'), ('off', 'sending_disabled'), ('bounced', 'suppressed'), ('owner', 'sms_paused_by_owner')])
def test_order_update_is_refused_with_a_clear_reason_and_costs_nothing(app, monkeypatch, change, code):
    s, payload = app, dict(app.payload)
    if change == 'balance': s.acct.balance = 10
    if change == 'cost': payload['expected_cost'] = 0
    if change == 'empty': payload['content'] = '   '
    if change == 'long': payload['content'] = 'a' * 200
    if change == 'off': monkeypatch.setattr(settings, 'SERVICE_MESSAGES_ENABLED', False)
    if change == 'owner': s.acct.sms_sending_enabled = False
    if change == 'bounced': s.db.add(MessagingSuppression(scope=0, channel='sms', destination='+972501234567', reason='bounced'))
    s.db.commit()
    response = s.http.post(s.path + '/send', json=payload)
    assert response.status_code in (402, 409) and response.json()['detail']['code'] == code
    s.db.refresh(s.acct); assert s.acct.reserved == 0 and not rows(s)


@pytest.mark.parametrize('change,code', [('phone', 'contact_changed'), ('order', 'order_removed'), ('client', 'client_removed')])
def test_queued_order_update_is_rechecked_and_refunded(app, change, code):
    s = app
    s.http.post(s.path + '/send', json=s.payload)
    if change == 'phone': s.a.phone_mobile = '0529999999'
    if change == 'order': s.order.deleted_at = now()
    if change == 'client': s.a.deleted_at = now()
    s.db.commit(); drain(s)
    row, = rows(s)
    assert (row.status, row.error) == ('suppressed', code) and not s.sms.sent
    s.db.refresh(s.acct); assert s.acct.reserved == 0 and s.acct.balance == 100_000_000


def test_other_companies_cannot_read_or_message_an_order(app):
    s = app
    s.http.app.dependency_overrides[get_current_user] = lambda: User(id=99, company_id=s.other.company_id, clinic_id=s.other.id, role_level=4, is_active=True)
    assert s.http.get(s.path).status_code == 403
    assert s.http.post(s.path + '/send', json=s.payload).status_code == 403
    assert s.http.post('/client-messages/orders/latest', json={'orders': [s.order.id]}).json()['orders'] == {}
    assert s.http.get('/client-messages/settings', params={'clinic_id': s.clinic.id}).status_code == 403


def test_service_messages_go_before_a_campaign_and_work_without_the_campaigns_module(app, monkeypatch):
    s = app
    quote_run(s)
    s.http.post(s.path + '/send', json=s.payload)
    s.sub.campaigns_enabled = False; s.db.commit()
    assert deliver_once(s.sessions) and len(s.sms.sent) == 1 and not s.emails
    monkeypatch.setattr(settings, 'CAMPAIGN_SENDING_ENABLED', False)
    assert not deliver_once(s.sessions)  # The campaign waits for its own switch.
    monkeypatch.setattr(settings, 'SERVICE_MESSAGES_ENABLED', False)
    monkeypatch.setattr(settings, 'CAMPAIGN_SENDING_ENABLED', True)
    assert deliver_once(s.sessions)


def test_provider_callback_for_an_order_update_has_no_campaign_to_update(app):
    s = app
    s.http.post(s.path + '/send', json=s.payload); drain(s)
    engine.provider_event(s.db, {'key': 'e1', 'provider_id': 'sms-1', 'type': 'sms.delivered'}, 'fake')
    assert rows(s)[0].status == 'delivered'


# --- reminders

def at(day, hour, minute=0): return datetime(day.year, day.month, day.day, hour, minute, tzinfo=ZONE)


@pytest.fixture
def reminders(app):
    s = app
    s.today = date(2026, 12, 15)  # Tuesday
    s.config = s.db.get(MessagingClinic, s.clinic.id); s.config.reminder_enabled = True
    s.appointment = Appointment(client_id=s.a.id, company_id=s.company.id, clinic_id=s.clinic.id, date=s.today + timedelta(days=1), time='09:30')
    s.db.add(s.appointment); s.db.commit()
    return s


def test_reminder_goes_out_once_at_the_chosen_local_time(reminders):
    s = reminders
    assert service.queue_reminders(s.sessions, at(s.today, 9, 59)) == 0
    assert service.queue_reminders(s.sessions, at(s.today, 10, 0)) == 1
    assert service.queue_reminders(s.sessions, at(s.today, 10, 1)) == 0
    row, = rows(s)
    assert row.purpose == 'reminder' and row.content == 'שלום A, תזכורת לתור שלך ביום רביעי 16/12 בשעה 09:30. A, לשינוי: 03-5555555'
    assert len(row.content) <= 134


def test_reminder_missed_by_hours_is_not_sent_late(reminders):
    assert service.queue_reminders(reminders.sessions, at(reminders.today, 12, 1)) == 0


def test_reminder_window_does_not_follow_utc_midnight(reminders):
    s = reminders
    s.config.reminder_time = '00:30'; s.db.commit()
    assert service.queue_reminders(s.sessions, at(s.today, 0, 31)) == 1


def test_sunday_reminder_goes_out_on_friday_before_noon(reminders):
    s = reminders
    s.config.reminder_time = '18:00'; s.appointment.date = date(2026, 12, 20); s.db.commit()
    assert service.queue_reminders(s.sessions, at(date(2026, 12, 19), 18, 0)) == 0
    assert service.queue_reminders(s.sessions, at(date(2026, 12, 18), 12, 5)) == 1


def test_moved_appointment_cancels_the_old_reminder_and_gets_a_new_one(reminders, monkeypatch):
    s = reminders
    monkeypatch.setattr(service, 'now', lambda: at(s.today, 10, 5))
    service.queue_reminders(s.sessions, at(s.today, 10, 0))
    s.appointment.date = s.today + timedelta(days=3); s.db.commit(); drain(s)
    assert rows(s)[0].error == 'appointment_moved' and not s.sms.sent
    assert service.queue_reminders(s.sessions, at(s.today + timedelta(days=2), 10, 0)) == 1


@pytest.mark.parametrize('change,code', [('deleted', 'appointment_removed'), ('arrived', 'appointment_passed'), ('off', 'reminders_off')])
def test_queued_reminder_is_rechecked(reminders, monkeypatch, change, code):
    s = reminders
    monkeypatch.setattr(service, 'now', lambda: at(s.today, 10, 5))
    service.queue_reminders(s.sessions, at(s.today, 10, 0))
    if change == 'deleted': s.appointment.deleted_at = now()
    if change == 'arrived': s.appointment.arrived = True
    if change == 'off': s.config.reminder_enabled = False
    s.db.commit(); drain(s)
    assert rows(s)[0].error == code and not s.sms.sent


def test_reminder_falls_back_to_email_and_reports_missing_contacts(reminders):
    s = reminders
    path, body = '/client-messages/appointments', {'ids': [s.appointment.id]}
    s.appointment.date = now().astimezone(ZONE).date() + timedelta(days=9)
    s.a.phone_mobile = '03-5551234'; s.db.commit()
    assert s.http.post(path, json=body).json()[str(s.appointment.id)]['channel'] == 'email'
    s.a.email = None; s.db.commit()
    assert s.http.post(path, json=body).json()[str(s.appointment.id)]['error'] == 'no_contact'


def test_family_sharing_a_phone_gets_one_reminder_each(reminders):
    s = reminders
    child = Client(company_id=s.company.id, clinic_id=s.clinic.id, first_name='Child', phone_mobile='0501234567'); s.db.add(child); s.db.flush()
    s.db.add(Appointment(client_id=child.id, company_id=s.company.id, clinic_id=s.clinic.id, date=s.today + timedelta(days=1), time='10:00')); s.db.commit()
    assert service.queue_reminders(s.sessions, at(s.today, 10, 0)) == 2
    assert len({row.content for row in rows(s)}) == 2


def test_reminders_report_an_empty_balance_and_recover(reminders):
    s = reminders
    s.acct.balance = 0; s.db.commit()
    assert service.queue_reminders(s.sessions, at(s.today, 10, 0)) == 0
    s.db.expire_all(); assert s.db.get(MessagingClinic, s.clinic.id).reminder_error == 'insufficient_balance'
    s.acct.balance = 10_000_000; s.db.commit()
    assert service.queue_reminders(s.sessions, at(s.today, 10, 1)) == 1
    s.db.expire_all(); assert s.db.get(MessagingClinic, s.clinic.id).reminder_error is None


def test_reminders_are_off_until_the_clinic_turns_them_on(app):
    s = app
    path = f'/client-messages/settings?clinic_id={s.clinic.id}'
    current = s.http.get(path).json()
    assert current['reminder_enabled'] is False
    values = {key: current[key] for key in client_messages.SETTINGS}
    values['reminder_enabled'] = True
    values['reminder_text'] = current['defaults']['he']['reminder_text']
    saved = s.http.put(path, json=values).json()
    assert saved['reminder_enabled'] and saved['reminder_text'] is None  # The built-in text is not frozen.
    assert s.http.put(path, json={**values, 'reminder_text': 'א' * 200}).json()['detail']['code'] == 'sms_too_long'
    assert s.http.put(path, json={**values, 'reminder_text': '{unknown}'}).json()['detail']['code'] == 'invalid_placeholder'
    assert s.http.put(path, json={**values, 'reminder_days': 3}).status_code == 422
    s.user.role_level = 2
    assert s.http.put(path, json=values).status_code == 403


def together(*jobs):
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=len(jobs)) as pool: return [f.result() for f in [pool.submit(job) for job in jobs]]


def needs_postgres(s):
    if s.db.get_bind().dialect.name != 'postgresql': pytest.skip('Requires disposable PostgreSQL')


def test_postgres_double_click_sends_one_order_update(app):
    s = app; needs_postgres(s)
    responses = together(*[lambda: s.http.post(s.path + '/send', json=s.payload)] * 4)
    assert {r.status_code for r in responses} == {200} and len({r.json()['id'] for r in responses}) == 1
    together(*[lambda: deliver_once(s.sessions)] * 3)
    assert len(s.sms.sent) == 1 and len(rows(s)) == 1


def test_postgres_two_servers_queue_one_reminder(reminders):
    s = reminders; needs_postgres(s)
    assert sum(together(*[lambda: service.queue_reminders(s.sessions, at(s.today, 10, 0))] * 3)) == 1
    assert len(rows(s)) == 1


def test_postgres_two_people_opening_campaigns_create_one_set(app):
    s = app; needs_postgres(s)
    together(*[lambda: s.http.get('/campaigns/')] * 3)
    assert s.db.query(CampaignDetails).filter(CampaignDetails.template_key.is_not(None)).count() == 8


def test_postgres_emptying_the_trash_is_not_blocked_by_messages(app):
    s = app; needs_postgres(s)
    quote_run(s); s.http.post(s.path + '/send', json=s.payload); drain(s)
    s.db.query(Order).filter_by(client_id=s.a.id).delete(); s.db.query(ContactLensOrder).filter_by(client_id=s.a.id).delete()
    s.db.query(Client).filter_by(id=s.a.id).delete(); s.db.commit()
    assert all(r.client_id is None and r.order_id is None for r in rows(s)) and len(rows(s)) == 2


# --- advertising rules

def test_advertising_email_is_labelled_and_names_the_clinic(app):
    s = app
    sample = engine.preview(s.db, s.c, s.user)['sample'][0]
    assert sample['subject'] == 'פרסומת: Hello'
    assert sample['content'].endswith('--\nA\nMain 1, Haifa\n03-5555555')


def test_advertising_is_blocked_without_clinic_details(app):
    s = app
    s.clinic.clinic_address = None; s.db.commit()
    quote = engine.preview(s.db, s.c, s.user)
    assert 'clinic_details_required' in quote['errors']
    s.c.email_enabled, s.c.sms_enabled, s.c.sms_content = False, True, 'Hi {clinic_phone}'; s.clinic.phone_number = None; s.db.commit()
    assert 'clinic_details_required' in engine.preview(s.db, s.c, s.user)['errors']


def test_advertising_sms_always_names_the_clinic(app):
    s = app
    s.clinic.clinic_name = 'Optica'; s.c.email_enabled, s.c.sms_enabled, s.c.sms_content = False, True, 'Hi {first_name}'; s.db.commit()
    assert engine.preview(s.db, s.c, s.user)['sample'][0]['content'].startswith('Optica: Hi A\nhttps://')


def test_one_marketing_message_per_client_per_month_across_campaigns(app):
    s = app
    quote_run(s); drain(s)
    second = Campaign(name='Other', clinic_id=s.clinic.id, filters='[]', email_enabled=True, email_content='x', sms_enabled=True, sms_content='x'); s.db.add(second); s.db.flush()
    d = CampaignDetails(campaign_id=second.id, revision=1, subject='x', locale='he', all_clients=True, status='draft', schedule={}); s.db.add(d); s.db.commit()
    quote = engine.preview(s.db, second, s.user)
    assert quote['excluded']['recently_contacted'] == 2 and quote['errors'] == ['no_recipients']
    s.db.query(CampaignDelivery).update({'created_at': now() - timedelta(days=28)}); s.db.commit()
    assert engine.preview(s.db, second, s.user)['emails'] == 1


def test_order_updates_do_not_use_up_the_monthly_marketing_message(app):
    s = app
    s.http.post(s.path + '/send', json={**s.payload, 'channel': 'email', 'destination': 'a@example.com'}); drain(s)
    assert engine.preview(s.db, s.c, s.user)['emails'] == 1


def test_campaign_repeats_only_after_the_chosen_period(app):
    s = app
    s.c.execute_once_per_client, s.d.repeat_days = False, 365; s.db.commit()
    quote_run(s); drain(s)
    s.db.query(CampaignDelivery).update({'created_at': now() - timedelta(days=100)}); s.db.commit()
    assert engine.preview(s.db, s.c, s.user)['excluded']['already_contacted'] == 1
    s.db.query(CampaignDelivery).update({'created_at': now() - timedelta(days=366)}); s.db.commit()
    assert engine.preview(s.db, s.c, s.user)['emails'] == 1


def test_repeating_campaign_with_nobody_to_write_to_waits_for_its_next_date(app):
    s = app
    s.a.send_notifications = False
    s.d.status, s.d.actor_id, s.d.approved_catalog, s.d.max_cost = 'scheduled', s.user.id, 1, 10_000_000
    s.d.schedule = {'kind': 'monthly', 'start': (now() - timedelta(days=1)).isoformat()}; s.d.next_run = now() - timedelta(minutes=1); s.db.commit()
    assert schedule_once(s.sessions)
    s.db.expire_all()
    assert s.d.status == 'scheduled' and s.d.next_run and not s.d.last_error and s.db.query(CampaignRun).count() == 0


def test_one_overlong_name_does_not_stop_the_others(app):
    s = app
    s.db.add(Client(company_id=s.company.id, clinic_id=s.clinic.id, first_name='N' * 90, phone_mobile='0521111111', send_notifications=True))
    s.c.email_enabled, s.c.sms_enabled, s.c.sms_content = False, True, 'Hi {first_name}'; s.db.commit()
    quote = engine.preview(s.db, s.c, s.user)
    assert quote['sms'] == 1 and quote['excluded']['sms_too_long'] == 1 and not quote['errors']


# --- ready-made campaigns and audiences

def test_ready_made_campaigns_are_created_once_and_stay_deleted(app):
    s = app
    path = f'/campaigns/?clinic_id={s.clinic.id}&locale=he'
    made = [c for c in s.http.get(path).json() if c['template_key']]
    assert [c['template_key'] for c in made] == [t['key'] for t in campaign_templates.TEMPLATES]
    assert all(c['status'] == 'draft' and not c['active'] and not c['next_run'] for c in made)
    s.http.delete(f"/campaigns/{made[0]['id']}")
    again = [c for c in s.http.get(path).json() if c['template_key']]
    assert len(again) == 8 and sum(c['status'] == 'archived' for c in again) == 1


def test_clinics_without_the_module_do_not_get_campaigns(app):
    s = app
    s.sub.campaigns_enabled = False; s.db.commit()
    assert not [c for c in s.http.get('/campaigns/').json() if c['template_key']]


@pytest.mark.parametrize('locale', ['he', 'en', 'fr'])
def test_ready_made_texts_render_and_fit_one_sms_with_the_link(app, locale):
    s = app
    s.clinic.clinic_name, s.a.first_name = 'אופטיקה הראייה', 'אלכסנדרה'; s.db.commit()
    s.a.phone_mobile = '0501234567'
    for template in campaign_templates.TEMPLATES:
        campaign_filters.validate_filters([{'field': f, 'operator': o, 'value': str(v)} for f, o, v in template['filters']])
        c = Campaign(name='t', clinic_id=s.clinic.id, filters='[]', sms_enabled=True, sms_content=template[locale]['sms'], email_enabled=True, email_content=template[locale]['email'])
        s.db.add(c); s.db.flush()
        d = CampaignDetails(campaign_id=c.id, revision=1, subject=template[locale]['subject'], locale=locale, all_clients=True, status='draft', schedule={}); s.db.add(d); s.db.commit()
        targets, skipped = engine.audience(s.db, c, d)
        assert {t['channel'] for t in targets} == {'sms', 'email'}, (template['key'], skipped)
        assert engine.next_occurrence(campaign_templates.suggested_schedule(template, 'Asia/Jerusalem'), now())


@pytest.mark.parametrize('kind', ['ready', 'progress', 'reminder'])
def test_built_in_service_texts_fit_one_sms(kind):
    profile = {'clinic_name': 'אופטיקה הראייה הטובה', 'clinic_phone': '03-5555555', 'clinic_email': '', 'clinic_address': ''}
    for language in service.TEXTS:
        text = engine.render(service.default_text(kind, language, profile), Client(first_name='אלכסנדרה'), profile, {'date': 'mercredi 22/12', 'time': '10:30'})
        assert len(text) <= 134, (language, len(text))


def matches(s, *conditions, today=date(2026, 12, 15)):
    s.c.filters = json.dumps([{'field': f, 'operator': o, 'value': v} for f, o, v in conditions])
    return [c.id for c in campaign_filters.clients_query(s.db, s.c, s.d, s.company.id, today)]


def test_new_audience_filters(app):
    s = app
    s.a.date_of_birth = date(1980, 12, 3); s.b.date_of_birth = date(1980, 1, 3)
    s.order.order_date, s.lenses.order_date = date(2026, 1, 1), date(2026, 6, 1)
    s.db.add(OpticalExam(client_id=s.a.id, company_id=s.company.id, clinic_id=s.clinic.id, exam_date=date(2026, 12, 1), type='exam')); s.db.commit()
    assert matches(s, ('birthday_this_month', 'equals', 'true')) == [s.a.id]
    assert matches(s, ('birthday_this_month', 'equals', 'false')) == [s.b.id]
    assert matches(s, ('has_contact_lens_orders', 'equals', 'true')) == [s.a.id]
    assert matches(s, ('last_contact_lens_order_days', 'greater_equal', '197')) == [s.a.id]
    assert matches(s, ('last_contact_lens_order_days', 'greater_equal', '198')) == []
    assert matches(s, ('last_order_days', 'greater_equal', '348')) == [s.a.id]  # Still glasses only.
    assert matches(s, ('exam_without_order', 'equals', 'true')) == [s.a.id]
    assert matches(s, ('last_activity_days', 'less_equal', '14')) == [s.a.id]
    assert matches(s, ('last_activity_days', 'greater_equal', '15')) == []
    s.lenses.order_date = date(2026, 12, 1); s.db.commit()
    assert matches(s, ('exam_without_order', 'equals', 'true')) == []


def test_insights_count_matches_reach_and_returning_clients(app):
    s = app
    quote_run(s); drain(s)
    s.db.query(CampaignDelivery).update({'created_at': now() - timedelta(days=40)})
    recent = date.today() - timedelta(days=20)
    s.order.order_date = recent; s.db.commit()
    assert s.http.get(f'/campaigns/{s.c.id}/insights').json()['returned'] == 0  # That order was there before the message.
    s.db.add(Order(client_id=s.a.id, company_id=s.company.id, clinic_id=s.clinic.id, order_date=recent, type='x')); s.db.commit()
    result = s.http.get(f'/campaigns/{s.c.id}/insights').json()
    assert result['matched'] == 2 and result['reachable'] == 0  # A already got this once-only campaign; B never agreed.
    assert result['excluded'] == {'already_contacted': 1, 'opted_out': 1}
    assert (result['contacted'], result['ordered'], result['visited'], result['returned']) == (1, 1, 0, 1)


# --- consent, merging, cleanup, mailbox passwords

def test_offers_answer_is_recorded_once_per_real_answer(app):
    s = app
    path = f'/clients/{s.b.id}'
    s.http.put(path, json={'first_name': 'B2', 'send_notifications': False})
    s.db.expire_all(); assert s.b.marketing_asked_at is None  # Saving other fields is not an answer.
    assert s.http.put(path + '/offers-answer', json={'accepts': False}).json()['marketing_asked_at']
    s.db.expire_all(); assert s.b.send_notifications is False and s.b.marketing_asked_by_user_id == s.user.id
    s.http.put(path, json={'send_notifications': True})
    s.db.expire_all(); assert s.b.send_notifications is True


def test_merging_clients_moves_messages_and_keeps_one_claim(app):
    s = app
    run = quote_run(s); drain(s)
    claim = s.db.query(CampaignContactClaim).one()
    s.db.add(CampaignContactClaim(campaign_id=s.c.id, client_id=s.b.id, channel='email', delivery_id=claim.delivery_id)); s.db.commit()
    assert s.http.post('/clients/merge', json={'canonical_client_id': s.b.id, 'duplicate_client_ids': [s.a.id]}).status_code == 200
    s.db.expire_all()
    assert rows(s)[0].client_id == s.b.id and [c.client_id for c in s.db.query(CampaignContactClaim)] == [s.b.id]


def test_clinic_cleanup_stops_queued_messages_and_keeps_anonymous_billing(app):
    s = app
    from services.clinic_data_prune_service import _detach_messages
    quote_run(s)
    s.http.post(s.path + '/send', json=s.payload); deliver_once(s.sessions)
    _detach_messages(s.db, s.clinic.id, s.db.query(Campaign.id).filter(Campaign.clinic_id == s.clinic.id)); s.db.commit()
    s.db.expire_all(); s.db.refresh(s.acct)
    assert s.acct.reserved == 0 and s.acct.held == 0
    assert {(r.status, r.destination, r.content, r.client_id, r.run_id) for r in rows(s)} == {('submitted', '', '', None, None), ('cancelled', '', '', None, None)}
    assert s.db.query(CampaignRun).count() == s.db.query(CampaignDetails).count() == s.db.query(CampaignContactClaim).count() == 0
    assert not deliver_once(s.sessions)


def test_mailbox_password_is_never_returned_or_changed(app):
    s = app
    row = Settings(clinic_id=s.clinic.id, va_test_distance=6, email_password='secret'); s.db.add(row); s.db.commit()
    assert 'email_password' not in s.http.get(f'/settings/clinic/{s.clinic.id}').json()
    assert s.http.put(f'/settings/{row.id}', json={'email_password': '', 'email_from_name': 'x'}).status_code == 200
    s.db.expire_all(); assert row.email_password == 'secret' and row.email_from_name == 'x'
