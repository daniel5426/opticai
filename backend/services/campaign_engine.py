"""Authoritative campaign previews, immutable runs and delivery settlement."""
import calendar
import hashlib
import hmac
import json
import re
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from jose import jwt, JWTError
from fastapi import HTTPException
from sqlalchemy import func
from models import Appointment, Campaign, CampaignClientExecution, Clinic, Client, ContactLensOrder, Order, Settings, User
from campaign_models import (CampaignDetails, CampaignRun, CampaignDelivery, CampaignContactClaim,
    MessagingEvent, MessagingSuppression, MessagingLedger, now, uid)
from services import campaign_filters as filters, campaign_providers as providers, messaging_billing as money
from services.subscription_service import aware
from security.entitlements import campaign_delivery
from config import settings

ACCEPTED = ('submitted', 'delivered', 'bounced', 'complained', 'undeliverable')
TERMINAL = (*ACCEPTED, 'failed', 'suppressed', 'cancelled')


def manager(user):
    if (user.role_level or 1) < 3: money.reject('manager_required', 403)


def details(db, campaign):
    row = db.get(CampaignDetails, campaign.id)
    if not row:
        row = CampaignDetails(campaign_id=campaign.id, revision=1, subject=campaign.name,
            status='needs_review', schedule={}, locale='he', all_clients=False)
        db.add(row)
        db.flush()
    return row


def serialize(db, campaign):
    d = details(db, campaign)
    return {**{key: getattr(campaign, key) for key in ('id', 'clinic_id', 'name', 'filters', 'email_enabled',
        'email_content', 'sms_enabled', 'sms_content', 'execute_once_per_client', 'created_at', 'active', 'last_executed', 'mail_sent', 'sms_sent', 'emails_sent_count', 'sms_sent_count')},
        **{key: getattr(d, key) for key in ('revision', 'subject', 'locale', 'all_clients', 'status', 'schedule',
            'next_run', 'max_cost', 'last_error', 'template_key', 'repeat_days')}}


def unsubscribe_url(delivery_id):
    digest = hmac.new(settings.SECRET_KEY.encode(), ('campaign-unsubscribe:' + delivery_id).encode(), hashlib.sha256).hexdigest()[:32]
    return (settings.CAMPAIGN_PUBLIC_URL or settings.API_PUBLIC_URL) + '/api/v1/messaging/unsubscribe/' + delivery_id + '.' + digest


def sms_unsubscribe_url(delivery_id):
    import base64
    raw = bytes.fromhex(delivery_id)
    if len(raw) != 16: raise ValueError('delivery_id')
    identifier = base64.urlsafe_b64encode(raw).decode().rstrip('=')
    mac = hmac.new(settings.SECRET_KEY.encode(), b'campaign-sms-unsubscribe:' + raw, hashlib.sha256).digest()[:12]
    token = identifier + base64.urlsafe_b64encode(mac).decode().rstrip('=')
    return (settings.CAMPAIGN_PUBLIC_URL or settings.API_PUBLIC_URL) + '/s/' + token


def decode_unsubscribe(token):
    try:
        if '.' not in token:
            import base64
            if not re.fullmatch(r'[A-Za-z0-9_-]{38}', token): raise ValueError()
            raw = base64.b64decode(token[:22] + '==', altchars=b'-_', validate=True)
            delivery_id = raw.hex()
            if not hmac.compare_digest(sms_unsubscribe_url(delivery_id).rsplit('/', 1)[-1], token): raise ValueError()
            return delivery_id
        delivery_id, signature = token.split('.')
        if len(delivery_id) != 32 or not hmac.compare_digest(unsubscribe_url(delivery_id).split('.')[-1], signature):
            raise ValueError()
        return delivery_id
    except (ValueError, TypeError):
        money.reject('invalid_link', 404)


def clinic_profile(db, clinic):
    """Public clinic details. The clinic record is what the app edits; older installs only have Settings."""
    legacy = db.query(Settings).filter_by(clinic_id=clinic.id).first()
    def first(*values): return next((v.strip() for v in values if v and v.strip()), '')
    address = first(clinic.clinic_address, getattr(legacy, 'clinic_address', None), clinic.location)
    city = first(clinic.clinic_city, getattr(legacy, 'clinic_city', None))
    return {'clinic_name': first(clinic.clinic_name, getattr(legacy, 'clinic_name', None), clinic.name),
        'clinic_phone': first(clinic.phone_number, getattr(legacy, 'clinic_phone', None)),
        'clinic_email': first(clinic.email, getattr(legacy, 'clinic_email', None)),
        'clinic_address': f'{address}, {city}' if address and city and city not in address else address}


PLACEHOLDER = re.compile(r'\{([^{}]+)\}')


def render(content, client, profile, extra=None):
    values = {'first_name': client.first_name or '', 'last_name': client.last_name or '', **profile, **(extra or {})}
    if set(PLACEHOLDER.findall(content or '')) - set(values): money.reject('invalid_placeholder', 422)
    text = PLACEHOLDER.sub(lambda m: values[m.group(1)], content or '')
    if not values['first_name']: text = re.sub(r'^[,\s]+', '', re.sub(r' +,', ',', text))  # "Hello , ..." without a name.
    return text


AD_LABEL = 'פרסומת'


def ad_email(subject, body, profile):
    """Israeli law: an advertising email opens its subject with the ad label and names the advertiser with an address and contact."""
    if not subject.startswith(AD_LABEL): subject = f'{AD_LABEL}: {subject}'
    contact = ' · '.join(v for v in (profile['clinic_phone'], profile['clinic_email']) if v)
    return subject[:300], '\n'.join([body.rstrip(), '', '--', profile['clinic_name'], *(v for v in (profile['clinic_address'], contact) if v)])


def missing_details(campaign, d, profile):
    """Clinic details an ad needs before it may be sent: the legal footer, and any the text itself uses."""
    if campaign.email_enabled and not (profile['clinic_address'] and (profile['clinic_phone'] or profile['clinic_email'])): return True
    used = [d.subject, campaign.email_content] if campaign.email_enabled else []
    if campaign.sms_enabled: used.append(campaign.sms_content)
    return any(profile.get(name) == '' for text in used for name in PLACEHOLDER.findall(text or ''))


# A calendar month at its shortest, so a campaign that repeats monthly is never blocked by its own last send.
MARKETING_GAP = timedelta(days=27, hours=12)
REACHED = (*ACCEPTED, 'queued', 'sending', 'uncertain')


def recent_contacts(db, since, **scope):
    """(client, channel) and (channel, destination) pairs that already got a campaign message since a date."""
    clients, destinations = set(), set()
    for client_id, channel, destination in db.query(CampaignDelivery.client_id, CampaignDelivery.channel, CampaignDelivery.destination).filter_by(
            purpose='campaign', test=False, **scope).filter(CampaignDelivery.created_at >= since, CampaignDelivery.status.in_(REACHED)):
        if client_id: clients.add((client_id, channel))
        destinations.add((channel, destination))
    return clients, destinations


def eligible(db, campaign, d, skip, test_destinations=None, retry=False):
    """Clients who match and may receive each channel now; everyone else is reported through skip(reason)."""
    clinic = db.get(Clinic, campaign.clinic_id)
    cfg = money.clinic_settings(db, clinic.id)
    today = now().astimezone(ZoneInfo(cfg.timezone)).date()
    seen = set()
    blocked = {(r.channel, r.destination) for r in db.query(MessagingSuppression).filter(MessagingSuppression.scope.in_([0, clinic.company_id])).all()}
    claimed, contacted, recent_clients, recent_destinations = set(), set(), set(), set()
    if campaign.execute_once_per_client:
        claimed = {(r.client_id, r.channel) for r in db.query(CampaignContactClaim).filter_by(campaign_id=campaign.id)}
        for r in db.query(CampaignClientExecution).filter_by(campaign_id=campaign.id, status='success'):
            for channel in ([r.channel] if r.channel in ('email', 'sms') else ['email', 'sms']): claimed.add((r.client_id, channel))
    # Retries only repeat messages that failed, so the limits below were already applied to them.
    if test_destinations is None and not retry:
        if d.repeat_days and not campaign.execute_once_per_client:
            contacted = recent_contacts(db, now() - timedelta(days=d.repeat_days), campaign_id=campaign.id)[0]
        pairs, recent_destinations = recent_contacts(db, now() - MARKETING_GAP, company_id=clinic.company_id)
        recent_clients = {client_id for client_id, _ in pairs}
    clients = filters.clients_query(db, campaign, d, clinic.company_id, today).order_by(Client.id).yield_per(500)
    if test_destinations is not None:
        if len(test_destinations) > 3: money.reject('test_limit', 422)
        # Synthetic personalization; tests never select real patients.
        clients = [Client(id=None, first_name='Test', last_name='', send_notifications=True,
            email=item.get('email'), phone_mobile=item.get('sms')) for item in test_destinations]
    for client in clients:
        skip('matched')
        for channel, enabled, raw in [('email', campaign.email_enabled, client.email), ('sms', campaign.sms_enabled, client.phone_mobile)]:
            if not enabled: continue
            if not client.send_notifications: skip('opted_out'); continue
            destination = filters.normalize(channel, raw)
            if not destination: skip('invalid_' + channel); continue
            if (channel, destination) in blocked: skip('suppressed'); continue
            if (channel, destination) in seen: skip('duplicate'); continue
            if client.id and ((client.id, channel) in claimed or (client.id, channel) in contacted):
                skip('already_contacted'); continue
            if client.id in recent_clients or (channel, destination) in recent_destinations:
                skip('recently_contacted'); continue
            seen.add((channel, destination))
            yield client, channel, destination


def reach(db, campaign, d):
    """How many clients match, and how many of them a send today would reach."""
    counts, reached = {}, set()
    def skip(code): counts[code] = counts.get(code, 0) + 1
    for client, _, _ in eligible(db, campaign, d, skip): reached.add(client.id)
    return {'matched': counts.pop('matched', 0), 'reachable': len(reached), 'excluded': counts}


def audience(db, campaign, d, test_destinations=None, retry=False):
    profile = clinic_profile(db, db.get(Clinic, campaign.clinic_id))
    skipped, targets = {}, []
    def skip(code):
        if code != 'matched': skipped[code] = skipped.get(code, 0) + 1
    for client, channel, destination in eligible(db, campaign, d, skip, test_destinations, retry):
        content = campaign.email_content if channel == 'email' else campaign.sms_content
        if not content or not content.strip(): money.reject('empty_' + channel, 422)
        body = render(content, client, profile)
        subject = render(d.subject or campaign.name, client, profile)
        units, policy = 1, None
        if channel == 'email': subject, body = ad_email(subject, body, profile)
        else:
            # The law requires naming the advertiser in the message itself.
            if profile['clinic_name'] not in body: body = profile['clinic_name'] + ': ' + body
            body += '\n' + sms_unsubscribe_url('0' * 32)
        count = providers.segments(body) if channel == 'sms' else 1
        if count > 10: skip('sms_too_long'); continue
        if channel == 'sms':
            try: units, policy = providers.sms_adapter().billing(body)
            except (ValueError, TypeError):
                # Only a long name can make one client's text too long; the rest must still be sent.
                if not providers.sms_adapter().ready(): money.reject('sms_tariff_not_configured', 422)
                skip('sms_too_long'); continue
        targets.append({'client_id': client.id, 'channel': channel, 'destination': destination,
            'content': body, 'subject': subject, 'segments': count, 'billing_units': units, 'billing_policy': policy})
    return targets, skipped


def estimate(db, campaign, d, acct, test_destinations=None, retry_run=None):
    prices = money.catalog(db)
    targets, skipped = audience(db, campaign, d, test_destinations, retry=retry_run is not None)
    if retry_run:
        source = db.query(CampaignRun).filter_by(id=retry_run, campaign_id=campaign.id, company_id=acct.company_id).first()
        if not source or source.snapshot.get('test') or source.snapshot.get('revision') != d.revision:
            money.reject('quote_stale')
        failed = {(r.client_id, r.channel, r.destination) for r in db.query(CampaignDelivery).filter_by(run_id=retry_run, status='failed')}
        targets = [r for r in targets if (r['client_id'], r['channel'], r['destination']) in failed]
    free = {channel: value['remaining'] for channel, value in money.allowances(db, acct).items()}
    channels = {channel: {'included_units': 0, 'paid_units': 0, 'cost': 0} for channel in free}
    total, included = 0, 0
    errors = []
    if not prices.enabled or not settings.CAMPAIGN_SENDING_ENABLED: errors.append('sending_disabled')
    for channel in ('email', 'sms'):
        requested = getattr(campaign, channel + '_enabled') and (
            test_destinations is None or any(item.get(channel) for item in test_destinations))
        if requested and not getattr(acct, channel + '_sending_enabled'):
            errors.append(f'{channel}_paused_by_owner')
    if campaign.email_enabled and not providers.email_ready(): errors.append('email_not_configured')
    if campaign.email_enabled and not money.clinic_settings(db, campaign.clinic_id).reply_to: errors.append('reply_to_required')
    adapter = providers.sms_adapter()
    if campaign.sms_enabled and (not adapter or not adapter.ready()): errors.append('sms_not_configured')
    if not acct.period_start: errors.append('allowance_period_required')
    if test_destinations is None and missing_details(campaign, d, clinic_profile(db, db.get(Clinic, campaign.clinic_id))):
        errors.append('clinic_details_required')
    for t in targets:
        rate = prices.email_rate if t['channel'] == 'email' else prices.sms_rate
        channel = t['channel']
        t['allowance'] = min(t['billing_units'], free[channel])
        free[channel] -= t['allowance']
        included += t['allowance']
        channels[channel]['included_units'] += t['allowance']
        channels[channel]['paid_units'] += t['billing_units'] - t['allowance']
        if rate is None: errors.append('pricing_not_configured')
        t['cost'] = (rate or 0) * (t['billing_units'] - t['allowance'])
        channels[channel]['cost'] += t['cost']
        total += t['cost']
    if not targets: errors.append('sms_too_long' if skipped.get('sms_too_long') else 'no_recipients')
    if total > acct.balance - acct.reserved: errors.append('insufficient_balance')
    digest = hashlib.sha256(json.dumps({'targets': targets, 'revision': d.revision, 'catalog': prices.revision}, sort_keys=True).encode()).hexdigest()
    return {'targets': targets, 'excluded': skipped, 'total_cost': total, 'included': included, 'channels': channels,
        'emails': sum(t['channel'] == 'email' for t in targets),
        'sms': sum(t['channel'] == 'sms' for t in targets), 'billing_units': sum(t['billing_units'] for t in targets if t['channel'] == 'sms'), 'segments': sum(t['segments'] for t in targets if t['channel'] == 'sms'),
        'errors': sorted(set(errors)), 'fingerprint': digest, 'catalog_revision': prices.revision}


def preview(db, campaign, user, tests=None, retry_run=None):
    acct = money.account(db, user.company_id)
    d = details(db, campaign)
    value = estimate(db, campaign, d, acct, tests, retry_run)
    claims = {'purpose': 'campaign-quote', 'company': user.company_id, 'user': user.id, 'campaign': campaign.id,
        'fingerprint': value['fingerprint'], 'tests': tests, 'retry_run': retry_run, 'exp': now() + timedelta(minutes=10)}
    return {key: val for key, val in value.items() if key not in ('targets', 'fingerprint')} | {
        'quote': jwt.encode(claims, settings.SECRET_KEY, algorithm=settings.ALGORITHM),
        'sample': [{'channel': t['channel'], 'content': t['content'], 'subject': t['subject'], 'segments': t['segments']} for t in value['targets'][:2]]}


def create_run(db, campaign, user, request_key, quote=None, tests=None, scheduled=False, retry_run=None):
    manager(user)
    acct = money.account(db, user.company_id)
    d = db.query(CampaignDetails).filter_by(campaign_id=campaign.id).with_for_update().populate_existing().first() or details(db, campaign)
    previous = db.query(CampaignRun).filter_by(campaign_id=campaign.id, request_key=request_key).first()
    if previous:
        db.commit()
        return previous
    campaign_delivery(db, campaign.clinic_id, user.id)
    if d.status == 'archived': money.reject('campaign_archived')
    value = estimate(db, campaign, d, acct, tests, retry_run)
    if value['errors']: money.reject(value['errors'][0])
    if not scheduled:
        try:
            claims = jwt.decode(quote or '', settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
            if any([claims.get('purpose') != 'campaign-quote', claims.get('user') != user.id,
                claims.get('company') != user.company_id, claims.get('campaign') != campaign.id,
                claims.get('fingerprint') != value['fingerprint'], claims.get('tests') != tests, claims.get('retry_run') != retry_run]): raise ValueError()
        except (JWTError, ValueError): money.reject('quote_stale')
    elif d.approved_catalog != value['catalog_revision'] or d.max_cost is None or value['total_cost'] > d.max_cost:
        money.reject('schedule_review_required')
    if not scheduled and d.status in ('needs_review', 'blocked', 'paused', 'completed'):
        d.status, d.last_error = 'draft', None
    run = CampaignRun(id=uid(), company_id=user.company_id, clinic_id=campaign.clinic_id,
        campaign_id=campaign.id, request_key=request_key, actor_id=user.id,
        snapshot={'revision': d.revision, 'catalog': value['catalog_revision'], 'cost': value['total_cost'], 'excluded': value['excluded'], 'test': tests is not None, 'retry_run': retry_run,
            'existing': {name: db.query(func.max(model.id)).filter(model.company_id == user.company_id).scalar() or 0 for name, model, _ in RETURNS}})
    deliveries = []
    for target in value['targets']:
        delivery = CampaignDelivery(id=uid(), run_id=run.id, campaign_id=campaign.id, company_id=user.company_id,
            clinic_id=campaign.clinic_id, **target, test=tests is not None, status='queued')
        if delivery.channel == 'sms': delivery.content = delivery.content.replace(sms_unsubscribe_url('0' * 32), sms_unsubscribe_url(delivery.id))
        deliveries.append(delivery)
    money.reserve(db, acct, deliveries)
    db.add(run)
    db.flush()
    db.add_all(deliveries)
    db.flush()  # Batch recipients before claims; avoids one network round trip per recipient.
    if campaign.execute_once_per_client:
        db.add_all([CampaignContactClaim(campaign_id=campaign.id, client_id=delivery.client_id,
            channel=delivery.channel, delivery_id=delivery.id) for delivery in deliveries if delivery.client_id])
    campaign.last_executed = now()
    db.commit()
    return run


def next_occurrence(schedule, after):
    try:
        zone = ZoneInfo(schedule.get('timezone', 'Asia/Jerusalem'))
        kind = schedule.get('kind', 'once')
        first = datetime.fromisoformat(schedule['start'].replace('Z', '+00:00'))
        if first.tzinfo is None: first = first.replace(tzinfo=zone)
        first = first.astimezone(zone)
        if first > after: return first.astimezone(UTC)
        if kind == 'once': return None
        if kind not in ('daily', 'monthly', 'yearly', 'custom'): raise ValueError()
        interval = int(schedule.get('days', 1)) if kind == 'custom' else 1
        if not 1 <= interval <= 3660: raise ValueError()
        current = first
        # Advance calendar components from the original anchor, avoiding Jan31 -> Feb28 -> Mar28 drift.
        step = 1
        while current <= after:
            if kind in ('daily', 'custom'): current = first + timedelta(days=step * interval)
            else:
                months = step * (12 if kind == 'yearly' else 1)
                year, month0 = divmod(first.year * 12 + first.month - 1 + months, 12)
                current = first.replace(year=year, month=month0 + 1, day=min(first.day, calendar.monthrange(year, month0 + 1)[1]))
            step += 1
            if step > 40000: raise ValueError()
        # Round-trip nonexistent local times forward through UTC; fold=0 chooses first ambiguous time.
        return current.astimezone(UTC)
    except (KeyError, ValueError, TypeError, ZoneInfoNotFoundError, OverflowError):
        money.reject('invalid_schedule', 422)


def run_summary(db, run):
    counts = dict(db.query(CampaignDelivery.status, func.count()).filter_by(run_id=run.id).group_by(CampaignDelivery.status).all())
    return {'id': run.id, 'campaign_id': run.campaign_id, 'created_at': run.created_at, 'status': run.status,
        'snapshot': run.snapshot, 'counts': counts,
        'charged': sum(d.cost for d in db.query(CampaignDelivery).filter_by(run_id=run.id) if d.settled and d.status in ACCEPTED),
        'reserved': sum(d.cost for d in db.query(CampaignDelivery).filter_by(run_id=run.id) if not d.settled)}


RETURN_WINDOW = timedelta(days=30)
RETURNS = (('visits', Appointment, Appointment.date), ('orders', Order, Order.order_date), ('lens_orders', ContactLensOrder, ContactLensOrder.order_date))


def results(db, campaign):
    """Clients who got the campaign, and how many then made a visit or an order dated within 30 days after it."""
    sent = {}
    for client_id, created_at, snapshot in db.query(CampaignDelivery.client_id, CampaignDelivery.created_at, CampaignRun.snapshot).join(
            CampaignRun, CampaignRun.id == CampaignDelivery.run_id).filter(
            CampaignDelivery.campaign_id == campaign.id, CampaignDelivery.test.is_(False), CampaignDelivery.client_id.is_not(None),
            CampaignDelivery.status.in_(ACCEPTED)):
        sent.setdefault(client_id, []).append((aware(created_at).astimezone(ZoneInfo('Asia/Jerusalem')).date(), (snapshot or {}).get('existing') or {}))
    found = {name: set() for name, *_ in RETURNS}
    ids, company_id = sorted(sent), db.get(Clinic, campaign.clinic_id).company_id
    for name, model, when in RETURNS:
        for offset in range(0, len(ids), 1000):
            for row_id, client_id, day in db.query(model.id, model.client_id, when).filter(model.client_id.in_(ids[offset:offset + 1000]),
                    model.company_id == company_id, model.deleted_at.is_(None), when.is_not(None)):
                # These rows have no creation time, so the run remembers the last one that was already there.
                if any(start <= day <= start + RETURN_WINDOW and row_id > existing.get(name, 0) for start, existing in sent[client_id]):
                    found[name].add(client_id)
    visited, ordered = found['visits'], found['orders'] | found['lens_orders']
    return {'contacted': len(sent), 'visited': len(visited), 'ordered': len(ordered), 'returned': len(visited | ordered)}


def finish_run(db, run_id):
    if not run_id: return  # Order updates and reminders have no run.
    # Production sessions disable autoflush; aggregate the delivery's new state.
    db.flush()
    run = db.get(CampaignRun, run_id)
    states = {x[0] for x in db.query(CampaignDelivery.status).filter_by(run_id=run_id).all()}
    if not states.intersection({'queued', 'sending', 'uncertain'}):
        run.status = 'cancelled' if states == {'cancelled'} else 'completed' if states.issubset(set(ACCEPTED)) else 'completed_with_errors'


def apply_outcome(db, delivery, outcome):
    if delivery.settled: return
    delivery.provider_id = outcome.provider_id or delivery.provider_id
    delivery.error = outcome.code
    if outcome.provider_cost is not None: delivery.provider_cost = outcome.provider_cost
    if outcome.status == 'retry':
        delivery.status = 'queued'
        delivery.next_attempt = now() + timedelta(seconds=outcome.retry_after or min(3600, 30 * 2 ** min(delivery.attempts, 6)))
    else:
        delivery.status = 'failed' if outcome.status == 'retry' else outcome.status
        if delivery.status in TERMINAL:
            money.settle_delivery(db, delivery, delivery.status in ACCEPTED)
            if delivery.status in ACCEPTED and not delivery.test and delivery.campaign_id:
                campaign = db.get(Campaign, delivery.campaign_id)
                if delivery.channel == 'email': campaign.emails_sent_count = (campaign.emails_sent_count or 0) + 1; campaign.mail_sent = True
                else: campaign.sms_sent_count = (campaign.sms_sent_count or 0) + 1; campaign.sms_sent = True
    delivery.lease_until = None
    finish_run(db, delivery.run_id)


def provider_event(db, event, provider):
    from services.campaign_monitoring import state
    prior = db.get(MessagingEvent, event['key'])
    if prior and prior.kind != 'pending': return
    stub = db.query(CampaignDelivery).filter_by(provider=provider, provider_id=event.get('provider_id')).first() if event.get('provider_id') else None
    if not stub and event.get('delivery_id'): stub = db.get(CampaignDelivery, event['delivery_id'])
    if not stub and provider == 'micropay':
        state(db, provider).last_callback_at = now()
        if not prior: db.add(MessagingEvent(key=event['key'], kind='pending', payload=event))
        db.commit()
        return
    if not stub or stub.provider != provider: money.reject('event_not_matched', 503)  # provider retries races with send response
    if event.get('destination') and stub.destination and event['destination'] != stub.destination: money.reject('event_not_matched', 400)
    acct = money.account(db, stub.company_id)
    state(db, provider).last_callback_at = now()
    prior = db.query(MessagingEvent).filter_by(key=event['key']).populate_existing().first()
    if prior and prior.kind != 'pending':
        db.commit()
        return
    d = db.query(CampaignDelivery).filter_by(id=stub.id).with_for_update().populate_existing().one()
    kind = event['type'].split('.')[-1]
    mapping = {'sent': 'submitted', 'delivered': 'delivered', 'bounced': 'bounced', 'complained': 'complained', 'failed': 'failed', 'undeliverable': 'undeliverable'}
    if kind in mapping:
        state = mapping[kind]
        if state in ACCEPTED and not d.settled: apply_outcome(db, d, providers.Outcome(state, event.get('provider_id')))
        elif not d.settled and state == 'failed': apply_outcome(db, d, providers.Outcome('failed', code='provider_failed'))
        elif d.settled and state == 'failed' and d.status in ACCEPTED:
            d.status, d.error = 'undeliverable', 'delivery_failed'
        if state == 'undeliverable' and d.status == 'submitted': d.status, d.error = 'undeliverable', 'delivery_failed'
        if state in ('bounced', 'complained') or state == 'delivered' and d.status not in ('bounced', 'complained'):
            d.status = state
        if state in ('bounced', 'complained') and not filters.suppressed(db, 0, d.channel, d.destination):
            db.add(MessagingSuppression(scope=0, channel=d.channel, destination=d.destination, reason=state))
    if prior:
        prior.delivery_id, prior.kind, prior.payload = d.id, kind, None
    else: db.add(MessagingEvent(key=event['key'], delivery_id=d.id, kind=kind))
    finish_run(db, d.run_id)
    db.commit()
