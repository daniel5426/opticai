"""Order updates and appointment reminders for every clinic, with or without the campaigns module."""
from typing import Literal
from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session
from database import get_db
from auth import get_current_user
from models import Client, User
from campaign_models import CampaignDelivery
from config import settings
from security.scope import (assert_record_clinic, get_allowed_clinic_ids, get_scoped_contact_lens_order, get_scoped_order,
    normalize_clinic_id_for_company, resolve_company_id)
from services import campaign_engine as engine, messaging_billing as money, service_messages as service
from services.saas_billing import audit

router = APIRouter(prefix='/client-messages', tags=['client-messages'])
Kind = Literal['regular', 'contact']
Language = Literal['he', 'en', 'fr']


class Quote(BaseModel):
    channel: Literal['sms', 'email']
    content: str = Field(max_length=3000)


class Send(Quote):
    destination: str = Field(max_length=320)
    request_key: str = Field(min_length=8, max_length=80)
    expected_cost: int = Field(ge=0)


class OrderIds(BaseModel):
    orders: list[int] = Field(default_factory=list, max_length=200)
    contact_lens_orders: list[int] = Field(default_factory=list, max_length=200)


class AppointmentIds(BaseModel):
    ids: list[int] = Field(max_length=500)


class SettingsUpdate(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    language: Language
    reminder_enabled: bool
    reminder_channel: Literal['sms', 'email', 'sms_or_email']
    reminder_days: Literal[1, 2]
    reminder_time: str = Field(pattern=r'^([01]\d|2[0-3]):[0-5]\d$')
    reminder_text: str | None = Field(default=None, max_length=1000)
    order_ready_text: str | None = Field(default=None, max_length=1000)


def order_scope(db, user, kind, order_id):
    order = (get_scoped_order if kind == 'regular' else get_scoped_contact_lens_order)(db, user, order_id)
    return order, assert_record_clinic(db, user, order.clinic_id or user.clinic_id, write=True)


@router.get('/status')
def status(user: User = Depends(get_current_user)):
    """The server decides whether the app shows these features, so they need no new app release."""
    return {'enabled': settings.SERVICE_MESSAGES_ENABLED}


@router.get('/orders/{kind}/{order_id}')
def order_context(kind: Kind, order_id: int, status: str | None = Query(default=None, max_length=100),
                  user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    order, clinic = order_scope(db, user, kind, order_id)
    client = service.order_client(db, order)
    blocked = service.rejected_addresses(db)
    rows = db.query(CampaignDelivery).filter(CampaignDelivery.company_id == order.company_id, CampaignDelivery.purpose == 'order',
        getattr(CampaignDelivery, service.order_column(order)) == order.id).order_by(CampaignDelivery.created_at.desc()).limit(10).all()
    names = dict(db.query(User.id, User.full_name).filter(User.id.in_({row.actor_id for row in rows if row.actor_id}))) if rows else {}
    result = {'client_name': ' '.join(v for v in (client.first_name, client.last_name) if v),
        'contacts': [c for c in service.contacts(db, client) if (c['channel'], c['destination']) not in blocked],
        'text': service.order_text(db, order, client, clinic, status), 'language': money.clinic_settings(db, clinic.id).language,
        'history': [{**service.summary(row), 'destination': row.destination, 'content': row.content, 'sent_by': names.get(row.actor_id)} for row in rows]}
    db.commit()
    return result


@router.post('/orders/{kind}/{order_id}/quote')
def order_quote(kind: Kind, order_id: int, payload: Quote, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    order, _ = order_scope(db, user, kind, order_id)
    value = service.price(db, money.account(db, order.company_id), payload.channel, payload.content.strip())
    db.commit()
    return {key: value[key] for key in ('cost', 'allowance', 'billing_units', 'errors')}


@router.post('/orders/{kind}/{order_id}/send')
def order_send(kind: Kind, order_id: int, payload: Send, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    order, clinic = order_scope(db, user, kind, order_id)
    return service.summary(service.send_order(db, user, order, clinic, channel=payload.channel, destination=payload.destination,
        content=payload.content, request_key=payload.request_key, expected_cost=payload.expected_cost))


@router.post('/orders/latest')
def latest(payload: OrderIds, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return service.latest_for_orders(db, resolve_company_id(db, user), payload.orders, payload.contact_lens_orders)


@router.post('/appointments')
def appointment_reminders(payload: AppointmentIds, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return service.reminder_states(db, resolve_company_id(db, user), payload.ids) if payload.ids else {}


SETTINGS = ('language', 'reminder_enabled', 'reminder_channel', 'reminder_days', 'reminder_time', 'reminder_text', 'order_ready_text')


def settings_dict(db, config, profile):
    return {**{key: getattr(config, key) for key in SETTINGS}, 'reminder_error': config.reminder_error,
        'defaults': {language: {'reminder_text': service.default_text('reminder', language, profile),
            'order_ready_text': service.default_text('ready', language, profile)} for language in service.TEXTS}}


@router.get('/settings')
def read_settings(clinic_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    get_allowed_clinic_ids(db, user, clinic_id)
    config = money.clinic_settings(db, clinic_id)
    result = settings_dict(db, config, engine.clinic_profile(db, assert_record_clinic(db, user, clinic_id)))
    db.commit()
    return result


def sample(config_language, text, profile):
    """The text as a client with an average name would get it."""
    from datetime import timedelta
    client = Client(first_name={'he': 'ישראלה', 'en': 'Jessica', 'fr': 'Camille'}[config_language], last_name='')
    day = engine.now().date() + timedelta(days=1)
    when = f"{service.WEEKDAYS[config_language][day.weekday()]} {day.day}/{day.month}"
    return engine.render(text, client, profile, {'date': when, 'time': '10:30'})


class Preview(BaseModel):
    clinic_id: int
    language: Language
    text: str = Field(max_length=1000)


def sms_units(text):
    adapter = engine.providers.sms_adapter()
    try: return adapter.billing(text)[0]
    except (ValueError, TypeError): return None


@router.post('/settings/preview')
def preview(payload: Preview, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    clinic = assert_record_clinic(db, user, normalize_clinic_id_for_company(db, user, payload.clinic_id))
    text = sample(payload.language, payload.text, engine.clinic_profile(db, clinic))
    return {'text': text, 'sms_units': sms_units(text)}


@router.put('/settings')
def update_settings(clinic_id: int, payload: SettingsUpdate, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    engine.manager(user)
    get_allowed_clinic_ids(db, user, clinic_id)
    clinic = assert_record_clinic(db, user, clinic_id, write=True)
    money.account(db, clinic.company_id)
    config, profile = money.clinic_settings(db, clinic_id), engine.clinic_profile(db, clinic)
    values = payload.model_dump()
    for key, kind in (('reminder_text', 'reminder'), ('order_ready_text', 'ready')):
        # An unchanged built-in text stays built in, so it follows the language and clinic details.
        if not values[key] or values[key] == service.default_text(kind, payload.language, profile): values[key] = None
        else:
            text = sample(payload.language, values[key], profile)
            if (kind == 'ready' or payload.reminder_channel != 'email') and sms_units(text) is None: money.reject('sms_too_long', 422)
            if kind == 'ready' and any(name in values[key] for name in ('{date}', '{time}')): money.reject('invalid_placeholder', 422)
    before = {key: getattr(config, key) for key in SETTINGS}
    for key, value in values.items(): setattr(config, key, value)
    if payload.reminder_enabled:
        config.reminder_actor_id = user.id
    config.reminder_error = None
    if before != values: audit(db, clinic.company_id, user.id, 'client_message_settings', 'Reminder and order message settings', before, values)
    db.commit()
    return settings_dict(db, config, profile)
