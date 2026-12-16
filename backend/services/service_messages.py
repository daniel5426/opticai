"""Order updates and appointment reminders.

These are service messages, not advertising: they need no marketing consent and ignore marketing
unsubscribes. They are paid from the same allowance and balance as campaigns.
"""
import logging
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo
from fastapi import HTTPException
from models import Appointment, Client, Clinic, ContactLensOrder, Order
from campaign_models import CampaignDelivery, MessagingClinic, MessagingSuppression, now, uid
from services import campaign_engine as engine, campaign_filters as filters, campaign_providers as providers, messaging_billing as money
from services.subscription_service import enforce_workspace
from config import settings

logger = logging.getLogger(__name__)
PURPOSES = ('order', 'reminder')
CHANNELS = {'sms': ['sms'], 'email': ['email'], 'sms_or_email': ['sms', 'email']}
WINDOW = timedelta(hours=2)  # A late start still sends; a reminder that missed this is not worth sending.
READY = 'ממתין לאיסוף לקוח'
IN_PROGRESS = ('נשלח לייצור', 'ממתין לעדשות', 'ממתין למסגור', 'ממתין למשלוח חזרה לחנות')
WEEKDAYS = {'he': ['יום שני', 'יום שלישי', 'יום רביעי', 'יום חמישי', 'יום שישי', 'שבת', 'יום ראשון'],
    'en': ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
    'fr': ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche']}
# The last part of each text is dropped when the clinic has no phone number.
TEXTS = {
    'he': {'ready': ('שלום {first_name}, ההזמנה שלך מוכנה ומחכה לאיסוף. {clinic_name}', ', {clinic_phone}'),
        'progress': ('שלום {first_name}, ההזמנה שלך בהכנה. נעדכן אותך כשתהיה מוכנה. {clinic_name}', ', {clinic_phone}'),
        'reminder': ('שלום {first_name}, תזכורת לתור שלך ב{date} בשעה {time}. {clinic_name}', ', לשינוי: {clinic_phone}'),
        'order_subject': 'עדכון על ההזמנה שלך - {clinic_name}', 'reminder_subject': 'תזכורת לתור שלך - {clinic_name}'},
    'en': {'ready': ('Hello {first_name}, your order is ready to collect. {clinic_name}', ', {clinic_phone}'),
        'progress': ('Hello {first_name}, your order is being prepared. We will tell you when it is ready. {clinic_name}', ''),
        'reminder': ('Hello {first_name}, a reminder of your appointment on {date} at {time}. {clinic_name}', ', {clinic_phone}'),
        'order_subject': 'An update on your order - {clinic_name}', 'reminder_subject': 'Your appointment reminder - {clinic_name}'},
    'fr': {'ready': ('Bonjour {first_name}, votre commande est prête. {clinic_name}', ', {clinic_phone}'),
        'progress': ('Bonjour {first_name}, votre commande est en préparation. Nous vous préviendrons. {clinic_name}', ''),
        'reminder': ('Bonjour {first_name}, rappel de votre rendez-vous {date} à {time}. {clinic_name}', ', {clinic_phone}'),
        'order_subject': 'Votre commande - {clinic_name}', 'reminder_subject': 'Rappel de rendez-vous - {clinic_name}'},
}


def default_text(kind, language, profile):
    text, phone = TEXTS[language][kind]
    return text + (phone if profile['clinic_phone'] else '')


def reply_to(db, clinic, config):
    """Optional here, unlike campaigns: an order update must not wait for a setting."""
    return config.reply_to or filters.normalize('email', engine.clinic_profile(db, clinic)['clinic_email'])


# --- who can be written to

def contacts(db, client, family=True):
    """Valid mobiles and emails, the client's own first, then their family's (a child's parent)."""
    people = [client]
    if family and client.family_id:
        people += db.query(Client).filter(Client.family_id == client.family_id, Client.company_id == client.company_id,
            Client.id != client.id, Client.deleted_at.is_(None), Client.merged_into_client_id.is_(None)).order_by(Client.id).limit(12).all()
    found, seen = [], set()
    for person in people:
        options = [('sms', value) for value in (person.phone_mobile, person.additional_phone, person.phone_work, person.phone_home)]
        for channel, value in [*options, ('email', person.email)]:
            destination = filters.normalize(channel, value)
            if not destination or (channel, destination) in seen: continue
            seen.add((channel, destination))
            found.append({'channel': channel, 'destination': destination, 'own': person.id == client.id,
                'name': ' '.join(v for v in (person.first_name, person.last_name) if v)})
    return found


def pick(own, channels, blocked):
    """The client's first usable address, in the order of the clinic's preferred channels."""
    for channel in channels:
        for contact in own:
            if contact['channel'] == channel and (channel, contact['destination']) not in blocked: return channel, contact['destination']
    return None


def rejected_addresses(db):
    return {(r.channel, r.destination) for r in db.query(MessagingSuppression).filter_by(scope=0)}


# --- price and queue

def price(db, acct, channel, content):
    """Exact cost of one message now, and what would stop it."""
    prices, errors = money.catalog(db), []
    units, policy, adapter = 1, None, providers.sms_adapter()
    if not settings.SERVICE_MESSAGES_ENABLED or not prices.enabled: errors.append('sending_disabled')
    if not getattr(acct, channel + '_sending_enabled'): errors.append(f'{channel}_paused_by_owner')
    if not (providers.email_ready() if channel == 'email' else adapter and adapter.ready()): errors.append(f'{channel}_not_configured')
    if not content.strip(): errors.append(f'empty_{channel}')
    if channel == 'sms':
        try: units, policy = adapter.billing(content)
        except (ValueError, TypeError): errors.append('sms_too_long')
    rate = prices.email_rate if channel == 'email' else prices.sms_rate
    if rate is None: errors.append('pricing_not_configured')
    allowance = min(units, money.allowances(db, acct)[channel]['remaining'])
    cost = (rate or 0) * (units - allowance)
    if cost > acct.balance - acct.reserved: errors.append('insufficient_balance')
    return {'billing_units': units, 'billing_policy': policy, 'allowance': allowance, 'cost': cost, 'errors': errors,
        'segments': providers.segments(content) if channel == 'sms' else 1}


def queue(db, acct, *, channel, value, **fields):
    """Reserve and queue one message. The caller holds the company lock and commits."""
    delivery = CampaignDelivery(id=uid(), company_id=acct.company_id, channel=channel, status='queued', test=False,
        **{key: value[key] for key in ('billing_units', 'billing_policy', 'allowance', 'cost', 'segments')}, **fields)
    money.reserve(db, acct, [delivery])
    db.add(delivery)
    db.flush()
    return delivery


def authorize(db, delivery):
    """Last check before a service message leaves: is it still true, wanted and going to the right person?"""
    clinic = db.get(Clinic, delivery.clinic_id)
    if not clinic or not clinic.is_active: money.reject('clinic_inactive', 403)
    enforce_workspace(db, delivery.company_id, write=True)
    client = db.query(Client).filter_by(id=delivery.client_id, company_id=delivery.company_id).populate_existing().first()
    if not client or client.deleted_at or client.merged_into_client_id: money.reject('client_removed')
    if not any(c['channel'] == delivery.channel and c['destination'] == delivery.destination
            for c in contacts(db, client, family=delivery.purpose == 'order')): money.reject('contact_changed')
    if filters.suppressed(db, delivery.company_id, delivery.channel, delivery.destination, marketing=False): money.reject('suppressed')
    if delivery.purpose == 'order':
        model, key = (Order, delivery.order_id) if delivery.order_id else (ContactLensOrder, delivery.contact_lens_order_id)
        if not key or not db.query(model.id).filter(model.id == key, model.deleted_at.is_(None)).first(): money.reject('order_removed')
        return
    config = money.clinic_settings(db, clinic.id)
    if not config.reminder_enabled: money.reject('reminders_off')
    appointment = db.query(Appointment).filter(Appointment.id == delivery.appointment_id,
        Appointment.deleted_at.is_(None)).populate_existing().first() if delivery.appointment_id else None
    if not appointment: money.reject('appointment_removed')
    if reminder_key(appointment) != delivery.service_key or appointment.client_id != client.id or appointment.clinic_id != clinic.id:
        money.reject('appointment_moved')
    starts = appointment_start(appointment, ZoneInfo(config.timezone))
    if appointment.arrived or not starts or starts <= now(): money.reject('appointment_passed')


# --- order updates

def order_status(order):
    if isinstance(order, ContactLensOrder): return order.order_status or ''
    return ((order.order_data or {}).get('details') or {}).get('order_status') or ''


def order_text(db, order, client, clinic, status=None):
    """Ready text for the statuses the app knows; imported statuses start empty for staff to write."""
    config, profile = money.clinic_settings(db, clinic.id), engine.clinic_profile(db, clinic)
    status = order_status(order) if status is None else status
    text = ''
    if status == READY: text = config.order_ready_text or default_text('ready', config.language, profile)
    elif status in IN_PROGRESS: text = default_text('progress', config.language, profile)
    return engine.render(text, client, profile)


def order_column(order):
    return 'contact_lens_order_id' if isinstance(order, ContactLensOrder) else 'order_id'


def order_client(db, order):
    client = db.query(Client).filter_by(id=order.client_id, company_id=order.company_id).first()
    if not client or client.merged_into_client_id: money.reject('client_removed', 404)
    return client


def check_contact(db, order, channel, destination):
    client = order_client(db, order)
    if not any(c['channel'] == channel and c['destination'] == destination for c in contacts(db, client)): money.reject('contact_changed')
    if filters.suppressed(db, order.company_id, channel, destination, marketing=False): money.reject('suppressed')
    return client


def send_order(db, user, order, clinic, *, channel, destination, content, request_key, expected_cost):
    acct = money.account(db, order.company_id)
    key = f'order:{order.company_id}:{request_key}'
    previous = db.query(CampaignDelivery).filter_by(service_key=key).first()
    if previous:
        # The same click arriving twice, or a retry after a lost response, must not send again.
        if getattr(previous, order_column(order)) != order.id or previous.channel != channel: money.reject('request_conflict')
        db.commit()
        return previous
    client = check_contact(db, order, channel, destination)
    content = content.strip()
    value = price(db, acct, channel, content)
    if value['errors']: money.reject(value['errors'][0], 402 if value['errors'][0] == 'insufficient_balance' else 409)
    if value['cost'] > expected_cost: money.reject('quote_stale')
    config, profile = money.clinic_settings(db, clinic.id), engine.clinic_profile(db, clinic)
    delivery = queue(db, acct, channel=channel, value=value, purpose='order', service_key=key, clinic_id=clinic.id, client_id=client.id,
        destination=destination, content=content, subject=engine.render(TEXTS[config.language]['order_subject'], client, profile)[:300],
        actor_id=user.id, **{order_column(order): order.id})
    db.commit()
    return delivery


def state(delivery):
    if delivery.status in ('submitted', 'delivered'): return 'sent'
    if delivery.status in ('queued', 'sending'): return 'queued'
    return 'unknown' if delivery.status == 'uncertain' else 'cancelled' if delivery.status == 'cancelled' else 'failed'


def summary(delivery):
    return {'id': delivery.id, 'channel': delivery.channel, 'state': state(delivery), 'error': delivery.error, 'at': delivery.created_at}


def latest_for_orders(db, company_id, order_ids, lens_order_ids):
    result = {'orders': {}, 'contact_lens_orders': {}}
    for name, column, ids in (('orders', CampaignDelivery.order_id, order_ids), ('contact_lens_orders', CampaignDelivery.contact_lens_order_id, lens_order_ids)):
        if ids:
            for row in db.query(CampaignDelivery).filter(CampaignDelivery.company_id == company_id, CampaignDelivery.purpose == 'order',
                    column.in_(ids)).order_by(CampaignDelivery.created_at):
                result[name][getattr(row, column.key)] = summary(row)
    return result


# --- appointment reminders

def clock(value):
    try:
        hours, minutes = (int(part) for part in (value or '').split(':')[:2])
    except ValueError: return None
    return (hours, minutes) if 0 <= hours < 24 and 0 <= minutes < 60 else None


def appointment_start(appointment, zone):
    at = clock(appointment.time)
    if not at or not appointment.date: return None
    return datetime(appointment.date.year, appointment.date.month, appointment.date.day, *at, tzinfo=zone).astimezone(UTC)


def reminder_key(appointment):
    """A moved appointment is a new slot and gets its own reminder; the same slot never gets two."""
    return f'reminder:{appointment.id}:{appointment.date.isoformat()}:{appointment.time}'


def reminder_due(config, day):
    """When the reminder for an appointment on this day goes out. Saturday's go out on Friday, before noon."""
    send_day, (hours, minutes) = day - timedelta(days=config.reminder_days), clock(config.reminder_time)
    if send_day.weekday() == 5:
        send_day -= timedelta(days=1)
        hours, minutes = min((hours, minutes), (12, 0))
    return datetime(send_day.year, send_day.month, send_day.day, hours, minutes, tzinfo=ZoneInfo(config.timezone)).astimezone(UTC)


def reminder_text(config, client, profile, day, time):
    template = config.reminder_text or default_text('reminder', config.language, profile)
    when = f"{WEEKDAYS[config.language][day.weekday()]} {day.day}/{day.month}"
    return engine.render(template, client, profile, {'date': when, 'time': time[:5]})


def queue_clinic_reminders(db, clinic_id, current):
    config = money.clinic_settings(db, clinic_id)
    today = current.astimezone(ZoneInfo(config.timezone)).date()
    days = [day for day in (today + timedelta(days=n) for n in range(4))
        if reminder_due(config, day) <= current < reminder_due(config, day) + WINDOW]
    if not config.reminder_enabled or not days: return 0
    clinic = db.get(Clinic, clinic_id)
    if not clinic.is_active: return 0
    try: enforce_workspace(db, config.company_id, write=True)
    except HTTPException: return 0
    # Another server may be doing the same; the company lock makes the key check below reliable.
    acct = money.account(db, config.company_id)
    db.refresh(config)
    if not config.reminder_enabled: return 0
    rows = db.query(Appointment, Client).join(Client, Client.id == Appointment.client_id).filter(Appointment.clinic_id == clinic_id,
        Appointment.company_id == config.company_id, Appointment.date.in_(days), Appointment.deleted_at.is_(None), Appointment.arrived.is_not(True),
        Client.deleted_at.is_(None), Client.merged_into_client_id.is_(None)).order_by(Appointment.date, Appointment.time, Appointment.id).all()
    keys = {reminder_key(appointment) for appointment, _ in rows}
    done = {key for key, in db.query(CampaignDelivery.service_key).filter(CampaignDelivery.service_key.in_(keys))} if keys else set()
    profile, blocked, problem, queued = engine.clinic_profile(db, clinic), rejected_addresses(db), None, 0
    for appointment, client in rows:
        starts = appointment_start(appointment, ZoneInfo(config.timezone))
        if reminder_key(appointment) in done or not starts or starts <= current: continue
        target = pick(contacts(db, client, family=False), CHANNELS[config.reminder_channel], blocked)
        if not target: continue
        content = reminder_text(config, client, profile, appointment.date, appointment.time)
        value = price(db, acct, target[0], content)
        if value['errors']:
            problem = value['errors'][0]
            if problem == 'sms_too_long': continue  # Only this client's name is too long for one message.
            break
        try:
            queue(db, acct, channel=target[0], value=value, purpose='reminder', service_key=reminder_key(appointment), clinic_id=clinic_id,
                client_id=client.id, destination=target[1], content=content, appointment_id=appointment.id, actor_id=config.reminder_actor_id,
                subject=engine.render(TEXTS[config.language]['reminder_subject'], client, profile)[:300])
            queued += 1
        except HTTPException as error:
            problem = error.detail.get('code', 'execution_failed') if isinstance(error.detail, dict) else 'execution_failed'
            break
    if queued or problem: config.reminder_error = problem
    db.commit()
    return queued


def queue_reminders(sessions, current=None):
    current = current or now()
    with sessions() as db:
        if not settings.SERVICE_MESSAGES_ENABLED or not money.catalog(db).enabled: return 0
        clinics = [clinic_id for clinic_id, in db.query(MessagingClinic.clinic_id).filter(MessagingClinic.reminder_enabled.is_(True)).order_by(MessagingClinic.clinic_id)]
    queued = 0
    for clinic_id in clinics:
        try:
            with sessions() as db: queued += queue_clinic_reminders(db, clinic_id, current)
        except Exception as error:  # One clinic's problem must not stop the others' reminders.
            logger.warning('reminders_unavailable clinic=%s type=%s', clinic_id, type(error).__name__)
    return queued


def reminder_states(db, company_id, appointment_ids, current=None):
    """What happened, or will happen, to each appointment's reminder."""
    current, result, configs = current or now(), {}, {}
    rows = db.query(Appointment, Client).join(Client, Client.id == Appointment.client_id).filter(
        Appointment.id.in_(appointment_ids), Appointment.company_id == company_id).all()
    sent = {row.service_key: row for row in db.query(CampaignDelivery).filter(CampaignDelivery.company_id == company_id,
        CampaignDelivery.purpose == 'reminder', CampaignDelivery.appointment_id.in_(appointment_ids))}
    blocked = rejected_addresses(db)
    for appointment, client in rows:
        if not appointment.date: continue
        delivery = sent.get(reminder_key(appointment))
        if delivery:
            result[appointment.id] = summary(delivery)
            continue
        config = configs.setdefault(appointment.clinic_id, db.get(MessagingClinic, appointment.clinic_id)) if appointment.clinic_id else None
        if not config or not config.reminder_enabled or not settings.SERVICE_MESSAGES_ENABLED: continue
        starts = appointment_start(appointment, ZoneInfo(config.timezone))
        due = reminder_due(config, appointment.date)
        if not starts or starts <= current or current >= due + WINDOW or appointment.arrived: continue
        target = pick(contacts(db, client, family=False), CHANNELS[config.reminder_channel], blocked)
        result[appointment.id] = {'state': 'scheduled', 'channel': target[0], 'at': due} if target else {'state': 'unavailable', 'error': 'no_contact', 'at': due}
    return result
