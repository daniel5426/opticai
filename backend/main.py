# where the backend fastapi app that will be used as a proxy for openai llm call, and for handling the app backups

from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.exception_handlers import http_exception_handler, request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import ORJSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException
from services.write_rejections import report_rejected_write
from services.agent_transport import ClinicGZipMiddleware
from services.agent_privacy import AgentPrivacyMiddleware
import logging
from fastapi.middleware.cors import CORSMiddleware
import config
from EndPoints import discounts, order_groups, auth, companies, clinics, users, clients, families, appointments, medical_logs, orders, referrals, files, settings, work_shifts, lookups, campaigns, billing, chats, email_logs, exam_layouts, exams, unified_exam_data, ai, ai_sidebar, control_center, dashboard, search, whatsapp_webhook, whatsapp, softoptic_migration, migration, migration_source_data, clinic_data_prune, clinic_holidays, clinic_reports, calendar_events, inventory, plans, subscriptions, trash, web_auth
from EndPoints import agent as prysm_agent
from EndPoints import client_messages, messaging
from EndPoints import table_exports, terminal_payments
from EndPoints import google_oauth
from agent.availability import health_router as agent_health_router, require_chat_readiness
from agent.config import enabled as agents24_enabled
import httpx
import json
from jose import JWTError, jwt
from fastapi.responses import StreamingResponse

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)


def seed_initial_data():
    from database import get_db
    from utils.seed_data import seed_va_values

    try:
        db = next(get_db())
        try:
            seed_va_values(db)
        finally:
            db.close()
    except Exception:
        logger.exception("Skipping startup seed because the database is unavailable")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    from services.scanner_service import scanner_services
    from workers.campaign_worker import campaign_services
    from workers.table_export_worker import table_export_services
    from workers.terminal_checkout_worker import terminal_checkout_services
    from workers.google_calendar_worker import google_calendar_services
    from agent.local_startup import local_agent_services
    from agent.hosted_services import hosted_agent_services
    from agent.runtime import close_runtime_clients
    try:
        async with scanner_services(), campaign_services(), table_export_services(), terminal_checkout_services(), google_calendar_services(), local_agent_services(), hosted_agent_services():
            seed_initial_data()
            yield
    finally:
        await close_runtime_clients()


app = FastAPI(
    title=config.settings.PROJECT_NAME,
    version=config.settings.VERSION,
    openapi_url=f"{config.settings.API_V1_STR}/openapi.json",
    default_response_class=ORJSONResponse,
    lifespan=lifespan,
)


@app.exception_handler(StarletteHTTPException)
async def report_refused_request(request, exc):
    report_rejected_write(request, exc.status_code, exc.detail)
    return await http_exception_handler(request, exc)


@app.exception_handler(RequestValidationError)
async def report_invalid_request(request, exc):
    report_rejected_write(request, 422, exc.errors())
    return await request_validation_exception_handler(request, exc)


app.add_middleware(AgentPrivacyMiddleware)

app.add_middleware(ClinicGZipMiddleware, minimum_size=1024)


@app.middleware("http")
async def enforce_subscription_access(request, call_next):
    path = request.url.path
    # These routers authenticate/authorize their own recovery and owner operations.
    if request.method == "OPTIONS" or not path.startswith(config.settings.API_V1_STR + "/") or any(
        path == config.settings.API_V1_STR + prefix or path.startswith(config.settings.API_V1_STR + prefix + "/")
        for prefix in ("/auth", "/subscriptions", "/admin", "/plans", "/messaging/webhooks", "/messaging/unsubscribe", "/messaging/topups")
    ):
        return await call_next(request)
    authorization = request.headers.get("authorization", "")
    if not authorization.lower().startswith("bearer "):
        return await call_next(request)
    try:
        payload = jwt.decode(authorization.split(" ", 1)[1], config.settings.SECRET_KEY,
            algorithms=[config.settings.ALGORITHM], options={"verify_aud": False})
        company_id = int(payload.get("company_id"))
    except (JWTError, TypeError, ValueError):
        return await call_next(request)
    from database import SessionLocal
    from fastapi import HTTPException
    from services.subscription_service import enforce_workspace
    with SessionLocal() as db:
        try:
            enforce_workspace(db, company_id, write=request.method not in {"GET", "HEAD"} and not (path == config.settings.API_V1_STR + "/table-exports" or path.startswith(config.settings.API_V1_STR + "/table-exports/")))
        except HTTPException as exc:
            return ORJSONResponse(status_code=exc.status_code, content={"detail": exc.detail})
    return await call_next(request)

# Keep CORS outside the subscription middleware so browsers can read denials.
app.add_middleware(
    CORSMiddleware,
    allow_origins=config.settings.BACKEND_CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

from EndPoints import admin
app.include_router(admin.router, prefix=config.settings.API_V1_STR)

app.include_router(auth.router, prefix=config.settings.API_V1_STR)
app.include_router(google_oauth.router, prefix=config.settings.API_V1_STR)
from EndPoints import google_calendar
app.include_router(google_calendar.router, prefix=config.settings.API_V1_STR)
app.include_router(companies.router, prefix=config.settings.API_V1_STR)
app.include_router(clinics.router, prefix=config.settings.API_V1_STR)
app.include_router(users.router, prefix=config.settings.API_V1_STR)
app.include_router(clients.router, prefix=config.settings.API_V1_STR)
app.include_router(families.router, prefix=config.settings.API_V1_STR)
app.include_router(appointments.router, prefix=config.settings.API_V1_STR)
app.include_router(medical_logs.router, prefix=config.settings.API_V1_STR)
app.include_router(order_groups.router, prefix=config.settings.API_V1_STR)
app.include_router(terminal_payments.router, prefix=config.settings.API_V1_STR)
app.include_router(orders.router, prefix=config.settings.API_V1_STR)
app.include_router(orders.cl_router, prefix=config.settings.API_V1_STR)
app.include_router(referrals.router, prefix=config.settings.API_V1_STR)
app.include_router(files.router, prefix=config.settings.API_V1_STR)
app.include_router(settings.router, prefix=config.settings.API_V1_STR)
app.include_router(work_shifts.router, prefix=config.settings.API_V1_STR)
app.include_router(lookups.router, prefix=config.settings.API_V1_STR)
app.include_router(clinic_reports.router, prefix=config.settings.API_V1_STR)
app.include_router(calendar_events.router, prefix=config.settings.API_V1_STR)
app.include_router(discounts.router, prefix=config.settings.API_V1_STR)
app.include_router(messaging.public_router)
app.include_router(messaging.callback_router, prefix=config.settings.API_V1_STR)
app.include_router(client_messages.router, prefix=config.settings.API_V1_STR)
if config.settings.CAMPAIGNS_ENABLED:
    app.include_router(campaigns.router, prefix=config.settings.API_V1_STR)
# Order updates and reminders spend the same allowance and balance, so every clinic needs these screens.
if config.settings.CAMPAIGNS_ENABLED or config.settings.SERVICE_MESSAGES_ENABLED:
    app.include_router(messaging.router, prefix=config.settings.API_V1_STR)
    app.include_router(messaging.admin_router, prefix=config.settings.API_V1_STR)
app.include_router(billing.router, prefix=config.settings.API_V1_STR)
app.include_router(billing.ol_router, prefix=config.settings.API_V1_STR)
app.include_router(chats.router, prefix=config.settings.API_V1_STR)
app.include_router(email_logs.router, prefix=config.settings.API_V1_STR)
app.include_router(exam_layouts.router, prefix=config.settings.API_V1_STR)
app.include_router(exams.router, prefix=config.settings.API_V1_STR)
app.include_router(unified_exam_data.router, prefix=config.settings.API_V1_STR)
app.include_router(ai.router, prefix=config.settings.API_V1_STR)
app.include_router(ai_sidebar.router, prefix=config.settings.API_V1_STR)
app.include_router(prysm_agent.router, prefix=config.settings.API_V1_STR)
app.include_router(agent_health_router)
app.include_router(table_exports.router, prefix=config.settings.API_V1_STR)
if agents24_enabled():
    from agent.runtime import bff_router
    app.include_router(bff_router(), dependencies=[Depends(require_chat_readiness)])
app.include_router(control_center.router, prefix=config.settings.API_V1_STR)
app.include_router(dashboard.router, prefix=config.settings.API_V1_STR)
app.include_router(search.router, prefix=config.settings.API_V1_STR)
app.include_router(whatsapp_webhook.router, prefix=config.settings.API_V1_STR)
app.include_router(whatsapp.router, prefix=config.settings.API_V1_STR)
app.include_router(softoptic_migration.router, prefix=config.settings.API_V1_STR)
app.include_router(migration.router, prefix=config.settings.API_V1_STR)
app.include_router(migration_source_data.router, prefix=config.settings.API_V1_STR)
app.include_router(clinic_data_prune.router, prefix=config.settings.API_V1_STR)
app.include_router(clinic_holidays.router, prefix=config.settings.API_V1_STR)
from EndPoints import scanner
app.include_router(scanner.router, prefix=config.settings.API_V1_STR)
app.include_router(inventory.router, prefix=config.settings.API_V1_STR)
app.include_router(trash.router, prefix=config.settings.API_V1_STR)
app.include_router(plans.router, prefix=config.settings.API_V1_STR)
app.include_router(subscriptions.router, prefix=config.settings.API_V1_STR)
app.include_router(web_auth.router, prefix=config.settings.API_V1_STR)


@app.get("/health")
async def health_check():
    return {"status": "healthy", "service": "OpticAI API"}

@app.get("/health/database")
async def database_health_check():
    from database import get_db
    from sqlalchemy.exc import OperationalError, DatabaseError, TimeoutError
    from sqlalchemy import text
    
    try:
        db = next(get_db())
        db.execute(text("SELECT 1"))
        return {"status": "healthy", "database": "connected"}
    except (OperationalError, DatabaseError, TimeoutError) as e:
        return {"status": "unhealthy", "database": "disconnected", "error": str(e)}
    except Exception as e:
        return {"status": "error", "database": "unknown", "error": str(e)}

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host=config.settings.HOST, port=config.settings.PORT)
