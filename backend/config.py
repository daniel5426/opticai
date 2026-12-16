import os
from pathlib import Path
from sqlalchemy.engine import make_url

try:
    from dotenv import load_dotenv
except ModuleNotFoundError:
    def load_dotenv(*args, **kwargs):
        return False

APP_ENV = os.getenv("APP_ENV", "development").strip().lower()

if APP_ENV != "production":
    root_dir = Path(__file__).resolve().parent.parent
    load_dotenv(root_dir / ".env.development")
    load_dotenv(Path(__file__).resolve().parent / ".env")
    load_dotenv()


def _csv_env(name: str, default: str = "") -> list[str]:
    return [value.strip() for value in os.getenv(name, default).split(",") if value.strip()]


def _normalize_database_url(value: str) -> str:
    if value.startswith("postgres://"):
        return "postgresql://" + value.removeprefix("postgres://")
    return value

class Settings:
    PROJECT_NAME: str = "OpticAI API"
    VERSION: str = "1.0.0"
    API_V1_STR: str = "/api/v1"
    APP_ENV: str = APP_ENV
    
    SCANNER_ENABLED: bool = os.getenv("SCANNER_ENABLED", "false").lower() == "true"
    SCANNER_NOTIFY_DATABASE_URL: str = os.getenv("SCANNER_NOTIFY_DATABASE_URL", "")

    # Database
    DATABASE_URL: str = _normalize_database_url(os.getenv("DATABASE_URL", "sqlite:///./opticai.db"))
    
    # OpenAI
    OPENAI_API_KEY: str = os.getenv("OPENAI_API_KEY", "")
    OPENAI_BASE_URL: str = "https://api.openai.com/v1"
    
    # All features use the same direct provider and privacy boundary.
    AI_ASSISTANT_MODEL: str = os.getenv("AI_ASSISTANT_MODEL", "gpt-6-luna")
    AI_INSIGHTS_MODEL: str = os.getenv("AI_INSIGHTS_MODEL", "gpt-6-luna")
    AI_CAMPAIGN_MODEL: str = os.getenv("AI_CAMPAIGN_MODEL", "gpt-6-luna")
    AI_WHATSAPP_MODEL: str = os.getenv("AI_WHATSAPP_MODEL", "gpt-6-luna")
    AI_ASSISTANT_REASONING: str = os.getenv("AI_ASSISTANT_REASONING", "low")
    AI_INSIGHTS_REASONING: str = os.getenv("AI_INSIGHTS_REASONING", "medium")
    AI_CAMPAIGN_REASONING: str = os.getenv("AI_CAMPAIGN_REASONING", "none")
    AI_WHATSAPP_REASONING: str = os.getenv("AI_WHATSAPP_REASONING", "none")
    AI_ASSISTANT_OUTPUT_TOKENS: int = int(os.getenv("AI_ASSISTANT_OUTPUT_TOKENS", "8192"))
    AI_INSIGHTS_OUTPUT_TOKENS: int = int(os.getenv("AI_INSIGHTS_OUTPUT_TOKENS", "8192"))
    AI_CAMPAIGN_OUTPUT_TOKENS: int = int(os.getenv("AI_CAMPAIGN_OUTPUT_TOKENS", "4096"))
    AI_WHATSAPP_OUTPUT_TOKENS: int = int(os.getenv("AI_WHATSAPP_OUTPUT_TOKENS", "1024"))
    AI_TIMEOUT_SECONDS: float = float(os.getenv("AI_TIMEOUT_SECONDS", "90"))
    AI_MAX_ROUNDS: int = 8

    # Security
    SECRET_KEY: str = os.getenv("SECRET_KEY", "your-secret-key-here")
    TOKEN_ENCRYPTION_KEY: str = os.getenv("TOKEN_ENCRYPTION_KEY", "")
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = int(os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES", "15"))
    CLINIC_TRUST_EXPIRE_DAYS: int = int(os.getenv("CLINIC_TRUST_EXPIRE_DAYS", "3650"))
    
    # CORS
    BACKEND_CORS_ORIGINS: list = _csv_env(
        "BACKEND_CORS_ORIGINS",
        "http://localhost:5126,http://127.0.0.1:5126,http://localhost:5173,http://127.0.0.1:5173,http://localhost:5174,http://127.0.0.1:5174"
    )
    ALLOW_WILDCARD_CORS_IN_PRODUCTION: bool = os.getenv(
        "ALLOW_WILDCARD_CORS_IN_PRODUCTION",
        "false",
    ).strip().lower() in {"1", "true", "yes"}
    
    # Server
    HOST: str = "0.0.0.0"
    PORT: int = 8000

    # Supabase
    SUPABASE_URL: str = os.getenv("SUPABASE_URL", "")
    # Prefer service role for backend admin operations, fallback to legacy SUPABASE_KEY for backward compatibility
    SUPABASE_SERVICE_ROLE_KEY: str = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")
    SUPABASE_KEY: str = os.getenv("SUPABASE_KEY", "")
    SUPABASE_BUCKET: str = os.getenv("SUPABASE_BUCKET", "opticai")
    TRASH_PURGE_ENABLED: bool = os.getenv("TRASH_PURGE_ENABLED", "false").strip().lower() in {"1", "true", "yes"}

    # Google OAuth
    GOOGLE_DESKTOP_CLIENT_ID: str = os.getenv("GOOGLE_DESKTOP_CLIENT_ID", "")
    GOOGLE_DESKTOP_CLIENT_SECRET: str = os.getenv("GOOGLE_DESKTOP_CLIENT_SECRET", "")
    GOOGLE_WEB_CLIENT_ID: str = os.getenv("GOOGLE_WEB_CLIENT_ID", "")
    GOOGLE_WEB_CLIENT_SECRET: str = os.getenv("GOOGLE_WEB_CLIENT_SECRET", "")

    # Website signup, billing, and transactional email
    SITE_URL: str = os.getenv("SITE_URL", "https://prysm.co.il").rstrip("/")
    STRIPE_SECRET_KEY: str = os.getenv("STRIPE_SECRET_KEY", "")
    STRIPE_WEBHOOK_SECRET: str = os.getenv("STRIPE_WEBHOOK_SECRET", "")
    STRIPE_ESSENTIAL_PRICE_ID: str = os.getenv("STRIPE_ESSENTIAL_PRICE_ID", "")
    STRIPE_GROWTH_PRICE_ID: str = os.getenv("STRIPE_GROWTH_PRICE_ID", "")
    STRIPE_NETWORK_PRICE_ID: str = os.getenv("STRIPE_NETWORK_PRICE_ID", "")
    STRIPE_PORTAL_CONFIGURATION_ID: str = os.getenv("STRIPE_PORTAL_CONFIGURATION_ID", "")
    RESEND_API_KEY: str = os.getenv("RESEND_API_KEY", "")
    EMAIL_FROM: str = os.getenv("EMAIL_FROM", "Prysm <hello@prysm.co.il>")
    TERMS_VERSION: str = os.getenv("TERMS_VERSION", "2026-08-09")
    PRIVACY_VERSION: str = os.getenv("PRIVACY_VERSION", "2026-08-09")
    SUBSCRIPTION_ENFORCEMENT_MODE: str = os.getenv("SUBSCRIPTION_ENFORCEMENT_MODE", "off").strip().lower()
    API_PUBLIC_URL: str = os.getenv("API_PUBLIC_URL", "http://127.0.0.1:8000").rstrip("/")
    CLINIC_TERMINAL_ENV: str = os.getenv("CLINIC_TERMINAL_ENV", "staging").strip().lower()
    CLINIC_TERMINAL_ENABLED: bool = os.getenv("CLINIC_TERMINAL_ENABLED", "false").lower() == "true"
    CLINIC_TERMINAL_REFUNDS_ENABLED: bool = os.getenv("CLINIC_TERMINAL_REFUNDS_ENABLED", "false").lower() == "true"
    CLINIC_TERMINAL_CLINICS: str = os.getenv("CLINIC_TERMINAL_CLINICS", "")
    CLINIC_TERMINAL_SUMIT_TEST_IDS: str = os.getenv("CLINIC_TERMINAL_SUMIT_TEST_IDS", "")
    BILLING_SUMIT_ENABLED: bool = os.getenv("BILLING_SUMIT_ENABLED", "false").lower() == "true"
    BILLING_SUMIT_TEST_MODE: bool = os.getenv("BILLING_SUMIT_TEST_MODE", "true").lower() == "true"
    BILLING_SUMIT_TEST_RECIPIENTS: str = os.getenv("BILLING_SUMIT_TEST_RECIPIENTS", "")
    BILLING_SUMIT_ACTIVATED_AT: str = os.getenv("BILLING_SUMIT_ACTIVATED_AT", "")
    BILLING_SUMIT_COMPANY_ID: str = os.getenv("BILLING_SUMIT_COMPANY_ID", "")
    BILLING_SUMIT_API_KEY: str = os.getenv("BILLING_SUMIT_API_KEY", "")
    BILLING_PROMO_ENABLED: bool = os.getenv("BILLING_PROMO_ENABLED", "false").lower() == "true"
    BILLING_PROMO_DASHBOARD_LIVE_ENABLED: bool = os.getenv("BILLING_PROMO_DASHBOARD_LIVE_ENABLED", "false").lower() == "true"
    BILLING_PROMO_DASHBOARD_SECRET: str = os.getenv("BILLING_PROMO_DASHBOARD_SECRET", "")
    ALLPAY_API_LOGIN: str = os.getenv("ALLPAY_API_LOGIN", "")
    ALLPAY_API_KEY: str = os.getenv("ALLPAY_API_KEY", "")
    ALLPAY_TEST_MODE: bool = os.getenv("ALLPAY_TEST_MODE", "true").lower() == "true"
    ALLPAY_LIVE_PAYMENTS_ENABLED: bool = os.getenv("ALLPAY_LIVE_PAYMENTS_ENABLED", "false").lower() == "true"
    BILLING_CHARGING_ENABLED: bool = os.getenv("BILLING_CHARGING_ENABLED", "false").lower() == "true"
    OWNER_USER_IDS: str = os.getenv("OWNER_USER_IDS", "")
    WEB_SIGNUP_REQUIRED: bool = os.getenv("WEB_SIGNUP_REQUIRED", "false").strip().lower() in {"1", "true", "yes"}

    CAMPAIGNS_ENABLED: bool = os.getenv("CAMPAIGNS_ENABLED", "false" if APP_ENV == "production" else "true").lower() == "true"
    CAMPAIGN_SENDING_ENABLED: bool = os.getenv("CAMPAIGN_SENDING_ENABLED", "false").lower() == "true"
    # Order updates and appointment reminders. Independent of campaigns: turn on only when every
    # API instance on this database runs migration 0083's code.
    SERVICE_MESSAGES_ENABLED: bool = os.getenv("SERVICE_MESSAGES_ENABLED", "false").lower() == "true"
    MICROPAY_TOKEN: str = os.getenv("MICROPAY_TOKEN", "")
    MICROPAY_SENDER: str = os.getenv("MICROPAY_SENDER", "").strip()
    MICROPAY_WEBHOOK_SECRET: str = os.getenv("MICROPAY_WEBHOOK_SECRET", "")
    MICROPAY_UNIT_TIERS: str = os.getenv("MICROPAY_UNIT_TIERS", "[[134,1]]")
    CAMPAIGN_EMAIL_FROM: str = os.getenv("CAMPAIGN_EMAIL_FROM", "")
    MESSAGING_ALLPAY_API_LOGIN: str = os.getenv("MESSAGING_ALLPAY_API_LOGIN", "")
    MESSAGING_ALLPAY_API_KEY: str = os.getenv("MESSAGING_ALLPAY_API_KEY", "")
    MESSAGING_ALLPAY_TEST_MODE: bool = os.getenv("MESSAGING_ALLPAY_TEST_MODE", "true").lower() == "true"
    MESSAGING_ALLPAY_CHECKOUT_MODE: str = os.getenv("MESSAGING_ALLPAY_CHECKOUT_MODE", "hosted_fields")
    MESSAGING_TOPUPS_ENABLED: bool = os.getenv("MESSAGING_TOPUPS_ENABLED", "false").lower() == "true"
    MESSAGING_PAYMENT_PUBLIC_URL: str = os.getenv("MESSAGING_PAYMENT_PUBLIC_URL", "").rstrip("/")
    CAMPAIGN_PUBLIC_URL: str = os.getenv("CAMPAIGN_PUBLIC_URL", "").rstrip("/")
    CAMPAIGN_RESEND_API_KEY: str = os.getenv("CAMPAIGN_RESEND_API_KEY", "")
    CAMPAIGN_RESEND_WEBHOOK_SECRET: str = os.getenv("CAMPAIGN_RESEND_WEBHOOK_SECRET", "")

    # WhatsApp
    WHATSAPP_ACCESS_TOKEN: str = os.getenv("WHATSAPP_ACCESS_TOKEN", "")
    WHATSAPP_PHONE_NUMBER_ID: str = os.getenv("WHATSAPP_PHONE_NUMBER_ID", "")
    WHATSAPP_VERIFY_TOKEN: str = os.getenv("WHATSAPP_VERIFY_TOKEN", "opticai_verify_token")
    FB_APP_ID: str = os.getenv("FB_APP_ID", "")
    FB_APP_SECRET: str = os.getenv("FB_APP_SECRET", "")

    def validate(self) -> None:
        if self.APP_ENV != "production":
            return

        errors: list[str] = []
        if not os.getenv("DATABASE_URL"):
            errors.append("DATABASE_URL is required in production")
        else:
            backend_name = make_url(self.DATABASE_URL).get_backend_name()
            if backend_name == "sqlite":
                errors.append("DATABASE_URL must not use SQLite in production")

        if not self.SECRET_KEY or self.SECRET_KEY == "your-secret-key-here" or len(self.SECRET_KEY) < 32:
            errors.append("SECRET_KEY must be a real secret with at least 32 characters in production")

        if not self.TOKEN_ENCRYPTION_KEY or len(self.TOKEN_ENCRYPTION_KEY) < 32:
            errors.append("TOKEN_ENCRYPTION_KEY must be configured with at least 32 characters in production")

        if "*" in self.BACKEND_CORS_ORIGINS and not self.ALLOW_WILDCARD_CORS_IN_PRODUCTION:
            errors.append("Wildcard CORS is blocked in production unless ALLOW_WILDCARD_CORS_IN_PRODUCTION=true")
        if self.SUBSCRIPTION_ENFORCEMENT_MODE not in {"off", "shadow", "enforce"}:
            errors.append("SUBSCRIPTION_ENFORCEMENT_MODE must be off, shadow, or enforce")

        required = {
            "SUPABASE_URL": self.SUPABASE_URL,
            "SUPABASE_SERVICE_ROLE_KEY": self.SUPABASE_SERVICE_ROLE_KEY,
            "SUPABASE_KEY": self.SUPABASE_KEY,
        }
        missing = [key for key, value in required.items() if not value]
        if missing:
            errors.append(f"Missing required production settings: {', '.join(missing)}")

        if errors:
            raise RuntimeError("Invalid production configuration: " + "; ".join(errors))


settings = Settings()
settings.validate()
