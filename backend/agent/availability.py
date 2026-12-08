"""A bounded connectivity check for the optional experimental integration."""
import asyncio
import time
import httpx
from contextlib import contextmanager
from agents24.errors import Agents24SDKError
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse
from .config import enabled, setting

_local_services_ready = None
_readiness_cache = (0.0, False)
_readiness_lock = asyncio.Lock()
health_router = APIRouter()


@contextmanager
def local_service_readiness(ready):
    global _local_services_ready
    previous = _local_services_ready
    _local_services_ready = ready
    try:
        yield
    finally:
        _local_services_ready = previous


async def platform_available():
    if _local_services_ready is False:
        return False
    if not enabled() or not all(setting(key) for key in (
        'AGENTS24_BASE_URL', 'AGENTS24_API_KEY', 'AGENTS24_AGENT_ID',
    )):
        return False
    try:
        async with httpx.AsyncClient(timeout=1.0) as client:
            response = await client.get(setting('AGENTS24_BASE_URL').rstrip('/') + '/health')
        if response.status_code != 200:
            return False
        if not uses_hosted_relay():
            return True
        from .relay import relay_client_id
        from .runtime import async_client
        identity = relay_client_id()
        if not identity:
            return False
        relay = await asyncio.wait_for(async_client().relay_clients.get(identity), timeout=1.5)
        target = setting('AGENTS24_RUNTIME_TARGET', 'published')
        registrations = [item for item in relay.get('registrations', []) if item.get('target') == target]
        return (relay.get('id') == identity and relay.get('status') == 'connected'
                and bool(registrations) and all(item.get('ready') for item in registrations))
    except (httpx.HTTPError, Agents24SDKError, TimeoutError, ValueError, OSError, RuntimeError):
        return False


def uses_hosted_relay():
    return setting('PRYSM_HOSTED_AGENT_WORKERS') == '1' and setting('AGENTS24_ARTIFACT_TRANSPORT', 'relay') == 'relay'


async def cached_agent_readiness():
    global _readiness_cache
    if _readiness_cache[0] <= time.monotonic():
        async with _readiness_lock:
            if _readiness_cache[0] <= time.monotonic():
                ready = await platform_available()
                _readiness_cache = (time.monotonic() + 5, ready)
    return _readiness_cache[1]


@health_router.get('/health/agent', include_in_schema=False)
async def agent_health():
    ready = uses_hosted_relay() and await cached_agent_readiness()
    return JSONResponse({'status': 'ready' if ready else 'unavailable'},
                        status_code=200 if ready else 503, headers={'Cache-Control': 'no-store'})


async def require_chat_readiness(request: Request):
    if request.method != 'POST' or not uses_hosted_relay():
        return
    route = request.scope['route'].path
    if route in {'/api/agents24/chat/stream', '/api/agents24/threads/{thread_id}/messages'}:
        if not await cached_agent_readiness():
            raise HTTPException(503, 'agent.unavailable')
