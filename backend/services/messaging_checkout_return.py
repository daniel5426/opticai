"""Trusted destinations for hosted messaging checkout returns."""

from html import escape
import json
from secrets import token_urlsafe
from urllib.parse import urlsplit

from config import settings

PRODUCTION_WEB = 'https://app.prysm.co.il'
STAGING_WEB = 'https://prysm-web-staging-staging.up.railway.app'
LOOPBACK = {'localhost', '127.0.0.1', '::1'}

COPY = {
    'en': ('Return to Prysm', 'Review the top-up in Messaging usage & billing.', 'Open the web app'),
    'he': ('חזרה ל־Prysm', 'אפשר לבדוק את הטעינה במסך שימוש וחיוב הודעות.', 'פתיחת אפליקציית הווב'),
    'fr': ('Retour à Prysm', 'Vérifiez la recharge dans Utilisation et facturation des messages.', 'Ouvrir l’application web'),
}


def _api_host():
    return urlsplit(settings.API_PUBLIC_URL).hostname


def _web_origin(request_origin=None):
    # Only use origins configured for this API, and never use a forwarded host.
    if request_origin in settings.BACKEND_CORS_ORIGINS:
        origin = urlsplit(request_origin)
        if (origin.hostname and not origin.username and not origin.password
                and origin.path in ('', '/') and not origin.query and not origin.fragment
                and (origin.scheme == 'https' or (
                    origin.scheme == 'http' and origin.hostname in LOOPBACK
                    and settings.MESSAGING_ALLPAY_TEST_MODE))):
            return request_origin.rstrip('/')
    if _api_host() in LOOPBACK:
        return 'http://localhost:5126'
    if _api_host() == 'staging-api.prysm.co.il':
        return STAGING_WEB
    return PRODUCTION_WEB


def _billing_url(topup_id, locale, workspace, request_origin=None):
    path = 'control-center/settings' if workspace == 'company' else 'settings'
    return f'{_web_origin(request_origin)}/{locale}/{path}?messaging_topup=topup-{topup_id}'


def success_url(topup_id, locale, checkout_mode, return_surface, workspace, request_origin):
    if checkout_mode == 'redirect':
        if return_surface == 'web':
            return _billing_url(topup_id, locale, workspace, request_origin)
        if return_surface == 'desktop':
            origin = settings.MESSAGING_PAYMENT_PUBLIC_URL or settings.API_PUBLIC_URL
            return f'{origin}{settings.API_V1_STR}/messaging/topups/return/{locale}/{workspace}/{topup_id}'
    return f'{settings.SITE_URL}/account/billing?messaging_topup={topup_id}'


def desktop_return_page(topup_id, locale, workspace):
    protocol = 'prysm-staging' if _api_host() == 'staging-api.prysm.co.il' else 'prysm'
    path = '/topup/company' if workspace == 'company' else '/topup'
    desktop_url = f'{protocol}://messaging{path}?id={topup_id}'
    web_url = _billing_url(topup_id, locale, workspace)
    title, description, web_label = (escape(text) for text in COPY[locale])
    direction = 'rtl' if locale == 'he' else 'ltr'
    nonce = token_urlsafe(24)
    headers = {
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': (
            f"default-src 'none'; script-src 'nonce-{nonce}'; style-src 'nonce-{nonce}'; "
            "base-uri 'none'; frame-ancestors 'none'"
        ),
    }
    page = f"""<!doctype html>
<html lang="{locale}" dir="{direction}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title><style nonce="{nonce}">
body {{ margin:0; min-height:100vh; display:grid; place-items:center; background:#f2f7fd;
color:#16243d; font:1rem/1.5 system-ui,sans-serif; }}
main {{ margin:1rem; max-width:28rem; padding:1.75rem; background:white; border:1px solid #d4dfeb;
border-radius:.875rem; }}
h1 {{ margin:0; font-size:1.4rem; }} p {{ margin:.5rem 0 1.25rem; }}
nav {{ display:flex; flex-wrap:wrap; align-items:center; gap:1rem; }}
a {{ color:#194b8a; }} .primary {{ padding:.55rem .85rem; border-radius:.5rem; text-decoration:none;
background:#194b8a; color:white; }}
</style></head>
<body><main><h1>{title}</h1><p>{description}</p><nav>
<a class="primary" href="{escape(desktop_url)}">{title}</a>
<a href="{escape(web_url)}">{web_label}</a>
</nav></main>
<script nonce="{nonce}">window.location.assign({json.dumps(desktop_url)});</script>
</body></html>"""
    return page, headers
