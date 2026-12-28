from pydantic import BaseModel, Field, field_validator
from typing import Optional, List, Dict, Any, Literal, Union
from datetime import datetime, date
from datetime import date as DateType
from sqlalchemy import Column, Integer, String, DateTime, Boolean, ForeignKey, Date, Float, Text
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import relationship
from currency import DEFAULT_CURRENCY, SUPPORTED_CURRENCIES
from services.field_changes import BaseValues


def validate_currency_code(value: Optional[str]) -> Optional[str]:
    if value is None:
        return value
    currency = value.strip().upper()
    if currency not in SUPPORTED_CURRENCIES:
        raise ValueError("Currency must be one of ILS, USD, or EUR")
    return currency


class AnalyticsRangeResponse(BaseModel):
    start_date: date
    end_date: date
    previous_start: date
    previous_end: date
    bucket: Literal["day", "week", "month"]


class AnalyticsMetricPoint(BaseModel):
    bucket: str
    label: str
    value: float


class AnalyticsMetricResponse(BaseModel):
    key: str
    label: str
    value: float
    previous: float
    change_percent: Optional[float] = None
    series: List[AnalyticsMetricPoint] = Field(default_factory=list)
    context: Optional[str] = None
    snapshot: bool = False


class ControlCenterAnalyticsResponse(BaseModel):
    range: AnalyticsRangeResponse
    currency: Literal["ILS", "USD", "EUR"] = DEFAULT_CURRENCY
    metrics: List[AnalyticsMetricResponse]
    financial_series: List[Dict[str, Any]]
    activity: Dict[str, Any]
    clinic_ranking: List[Dict[str, Any]]
    order_mix: List[Dict[str, Any]]
    top_products: List[Dict[str, Any]]


class WorkforceAnalyticsResponse(BaseModel):
    range: AnalyticsRangeResponse
    metrics: List[AnalyticsMetricResponse]
    series: List[Dict[str, Any]]

# Base schemas
class CompanyBase(BaseModel):
    name: str
    owner_full_name: str
    contact_email: Optional[str] = None
    contact_phone: Optional[str] = None
    logo_path: Optional[str] = None
    address: Optional[str] = None
    primary_theme_color: Optional[str] = None
    secondary_theme_color: Optional[str] = None
    default_currency: Optional[str] = DEFAULT_CURRENCY
    whatsapp_access_token: Optional[str] = None
    whatsapp_phone_number_id: Optional[str] = None
    whatsapp_business_account_id: Optional[str] = None
    whatsapp_verify_token: Optional[str] = None

    @field_validator("default_currency")
    @classmethod
    def validate_default_currency(cls, value: Optional[str]) -> Optional[str]:
        return validate_currency_code(value)

class CompanyCreate(CompanyBase):
    pass

class CompanyUpdate(CompanyBase, BaseValues):
    name: Optional[str] = None
    owner_full_name: Optional[str] = None

class Company(CompanyBase):
    id: int
    created_at: datetime
    updated_at: Optional[datetime] = None
    
    class Config:
        from_attributes = True

class ClinicBase(BaseModel):
    name: str
    location: Optional[str] = None
    phone_number: Optional[str] = None
    email: Optional[str] = None
    clinic_position: Optional[str] = None
    clinic_name: Optional[str] = None
    clinic_address: Optional[str] = None
    clinic_city: Optional[str] = None
    clinic_postal_code: Optional[str] = None
    clinic_directions: Optional[str] = None
    clinic_website: Optional[str] = None
    manager_name: Optional[str] = None
    license_number: Optional[str] = None
    unique_id: Optional[str] = None
    is_active: bool = True
    has_entry_pin: Optional[bool] = None

class ClinicCreate(ClinicBase):
    company_id: int
    entry_pin: Optional[str] = None

class ClinicUpdate(ClinicBase, BaseValues):
    name: Optional[str] = None
    unique_id: Optional[str] = None
    company_id: Optional[int] = None
    entry_pin: Optional[str] = None
    remove_entry_pin: Optional[bool] = None

class Clinic(ClinicBase):
    id: int
    company_id: int
    entry_pin_version: int = 1
    maintenance_mode: bool = False
    maintenance_reason: Optional[str] = None
    maintenance_job_id: Optional[str] = None
    maintenance_started_at: Optional[datetime] = None
    created_at: datetime
    updated_at: Optional[datetime] = None
    
    class Config:
        from_attributes = True


class ClinicHolidayOverrideCreate(BaseModel):
    holiday_date: date
    name: str = Field(min_length=1, max_length=160)


class ClinicHolidayOverrideUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=160)


class ClinicHolidayOverride(ClinicHolidayOverrideCreate):
    id: int
    clinic_id: int
    created_at: datetime
    updated_at: Optional[datetime] = None

    class Config:
        from_attributes = True


class CalendarHoliday(BaseModel):
    id: Optional[int] = None
    date: date
    name: str
    source: Literal["official", "clinic"]


class UserBase(BaseModel):
    company_id: int
    full_name: Optional[str] = None
    username: str
    email: Optional[str] = None
    phone: Optional[str] = None
    role_level: int = 1
    is_active: bool = True
    profile_picture: Optional[str] = None
    primary_theme_color: Optional[str] = None
    secondary_theme_color: Optional[str] = None
    theme_preference: str = "system"
    google_account_connected: bool = False
    google_account_email: Optional[str] = None
    google_calendar_sync_enabled: bool = False
    va_format: Optional[str] = "meter"
    cyl_format: Optional[str] = "minus"
    system_vacation_dates: Optional[List[str]] = None
    added_vacation_dates: Optional[List[str]] = None
    sync_subjective_to_final_subjective: bool = False
    import_order_to_old_refraction_default: bool = False
    clinical_auto_advance_enabled: bool = True
    auth_provider: Optional[str] = "email"

class UserCreate(UserBase):
    password: Optional[str] = None
    clinic_id: Optional[int] = None
    google_access_token: Optional[str] = None
    google_refresh_token: Optional[str] = None

class UserUpdate(UserBase, BaseValues):
    username: Optional[str] = None
    email: Optional[str] = None
    phone: Optional[str] = None
    role_level: Optional[int] = None
    password: Optional[str] = None
    clinic_id: Optional[int] = None
    company_id: Optional[int] = None
    va_format: Optional[str] = None
    cyl_format: Optional[str] = None
    sync_subjective_to_final_subjective: Optional[bool] = None
    clinical_auto_advance_enabled: Optional[bool] = None
    auth_provider: Optional[str] = None
    google_access_token: Optional[str] = None
    google_refresh_token: Optional[str] = None


class User(UserBase):
    id: int
    clinic_id: Optional[int] = None
    has_password: Optional[bool] = None
    created_at: datetime
    updated_at: Optional[datetime] = None
    
    class Config:
        from_attributes = True

class UserPublic(UserBase):
    id: int
    clinic_id: Optional[int] = None
    has_password: bool
    created_at: datetime
    updated_at: Optional[datetime] = None
    
    class Config:
        from_attributes = True

class UserSelectItem(BaseModel):
    id: int
    full_name: Optional[str] = None
    username: str
    role_level: int
    clinic_id: Optional[int] = None
    email: Optional[str] = None
    phone: Optional[str] = None
    auth_provider: Optional[str] = None
    google_account_connected: Optional[bool] = None
    google_account_email: Optional[str] = None
    profile_picture: Optional[str] = None
    company_id: Optional[int] = None
    has_password: Optional[bool] = None
    is_active: bool

class FamilyBase(BaseModel):
    name: str
    notes: Optional[str] = None
    company_id: Optional[int] = None

class FamilyCreate(FamilyBase):
    clinic_id: int
    company_id: int

class FamilyUpdate(FamilyBase, BaseValues):
    name: Optional[str] = None
    clinic_id: Optional[int] = None
    company_id: Optional[int] = None

class Family(FamilyBase):
    id: int
    clinic_id: int
    company_id: Optional[int] = None
    created_date: date
    
    class Config:
        from_attributes = True

class FamilyMember(BaseModel):
    id: int
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    family_id: Optional[int] = None
    family_role: Optional[str] = None
    national_id: Optional[str] = None
    phone_mobile: Optional[str] = None
    email: Optional[str] = None

class FamilyWithMembers(Family):
    member_count: int = 0
    clients: List[FamilyMember] = Field(default_factory=list)

class ClientBase(BaseModel):
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    gender: Optional[str] = None
    national_id: Optional[str] = None
    date_of_birth: Optional[date] = None
    health_fund: Optional[str] = None
    address_city: Optional[str] = None
    address_street: Optional[str] = None
    address_number: Optional[str] = None
    postal_code: Optional[str] = None
    phone_home: Optional[str] = None
    phone_work: Optional[str] = None
    phone_mobile: Optional[str] = None
    additional_phone: Optional[str] = None
    fax: Optional[str] = None
    email: Optional[str] = None
    service_center: Optional[str] = None
    file_creation_date: Optional[date] = None
    membership_end: Optional[date] = None
    service_end: Optional[date] = None
    price_list: Optional[str] = None
    discount_percent: Optional[int] = None
    blocked_checks: Optional[bool] = None
    blocked_credit: Optional[bool] = None
    send_notifications: Optional[bool] = None
    sorting_group: Optional[str] = None
    referring_party: Optional[str] = None
    file_location: Optional[str] = None
    occupation: Optional[str] = None
    status: Optional[str] = None
    notes: Optional[str] = None
    hidden_note: Optional[str] = None
    profile_picture: Optional[str] = None
    family_id: Optional[int] = None
    family_role: Optional[str] = None

    @field_validator("date_of_birth", "file_creation_date", "membership_end", "service_end", "discount_percent",
                     "blocked_checks", "blocked_credit", "send_notifications", "family_id", mode="before")
    @classmethod
    def empty_field_is_null(cls, value):
        # A cleared input arrives as "". It must not refuse the whole form.
        return None if isinstance(value, str) and not value.strip() else value

class ClientCreate(ClientBase):
    clinic_id: int

class ClientUpdate(ClientBase, BaseValues):
    clinic_id: Optional[int] = None

class Client(ClientBase):
    id: int
    clinic_id: int
    ai_updated_date: Optional[datetime] = None
    client_updated_date: datetime
    ai_exam_state: Optional[str] = None
    ai_order_state: Optional[str] = None
    ai_referral_state: Optional[str] = None
    ai_contact_lens_state: Optional[str] = None
    ai_appointment_state: Optional[str] = None
    ai_file_state: Optional[str] = None
    ai_medical_state: Optional[str] = None
    merged_into_client_id: Optional[int] = None
    merged_at: Optional[datetime] = None
    merged_by_user_id: Optional[int] = None
    merge_snapshot: Optional[Dict[str, Any]] = None
    marketing_asked_at: Optional[datetime] = None
    
    class Config:
        from_attributes = True

class RecentClientVisit(BaseModel):
    id: int
    user_id: int
    clinic_id: int
    client_id: int
    visited_at: datetime
    client: Optional[Client] = None

    class Config:
        from_attributes = True

class ClientMergeRequest(BaseModel):
    canonical_client_id: int
    duplicate_client_ids: List[int]
    # Field -> id of the client whose value to keep, or "both". Published desktops omit it.
    field_choices: Optional[Dict[str, Union[int, Literal["both"]]]] = None

class ClientMergeResult(BaseModel):
    canonical_client_id: int
    merged_client_ids: List[int]
    reassigned_counts: Dict[str, int]
    updated_fields: List[str] = Field(default_factory=list)

class ClientDuplicateCheck(BaseModel):
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    national_id: Optional[str] = None
    phone_mobile: Optional[str] = None
    phone_home: Optional[str] = None
    phone_work: Optional[str] = None
    additional_phone: Optional[str] = None
    email: Optional[str] = None
    exclude_client_id: Optional[int] = None

class ClientOrdersContext(BaseModel):
    latest_exam_id: Optional[int] = None
    latest_regular_order_id: Optional[int] = None
    latest_contact_order_id: Optional[int] = None
    latest_exam_add_sources: Dict[str, Any] = Field(default_factory=dict)

class SettingsBase(BaseModel):
    clinic_logo_path: Optional[str] = None
    primary_theme_color: Optional[str] = None
    secondary_theme_color: Optional[str] = None
    work_start_time: Optional[str] = None
    work_end_time: Optional[str] = None
    appointment_duration: Optional[int] = None
    send_email_before_appointment: Optional[bool] = None
    email_days_before: Optional[int] = None
    email_time: Optional[str] = None
    working_days: Optional[str] = None
    break_start_time: Optional[str] = None
    break_end_time: Optional[str] = None
    max_appointments_per_day: Optional[int] = None
    va_test_distance: Optional[int] = 6
    quick_pick_enabled: Optional[bool] = False
    email_provider: Optional[str] = None
    email_smtp_host: Optional[str] = None
    email_smtp_port: Optional[int] = None
    email_smtp_secure: Optional[bool] = None
    email_username: Optional[str] = None
    # email_password is deliberately absent: the app no longer sends from clinic mailboxes, so the
    # stored value is never returned and values from older desktop apps are ignored.
    email_from_name: Optional[str] = None

    @field_validator("va_test_distance")
    @classmethod
    def validate_va_test_distance(cls, value: Optional[int]) -> Optional[int]:
        if value is None:
            return value
        if value < 2 or value > 6:
            raise ValueError("VA test distance must be between 2 and 6 meters")
        return value

class SettingsCreate(SettingsBase):
    clinic_id: int

class SettingsUpdate(SettingsBase, BaseValues):
    clinic_id: Optional[int] = None

class Settings(SettingsBase):
    id: int
    clinic_id: int
    created_at: datetime
    updated_at: Optional[datetime] = None
    
    class Config:
        from_attributes = True

# Unified save request/response
class SaveAllRequest(BaseModel):
    clinic_id: Optional[int] = None
    clinic: Optional[ClinicUpdate] = None
    settings_id: Optional[int] = None
    settings: Optional[SettingsUpdate] = None
    user_id: Optional[int] = None
    user: Optional[UserUpdate] = None
    company_id: Optional[int] = None
    company: Optional[CompanyUpdate] = None

class SaveAllResponse(BaseModel):
    clinic: Optional[Clinic] = None
    settings: Optional[Settings] = None
    user: Optional[User] = None
    company: Optional[Company] = None

    class Config:
        # Assigned rows become their schema, which keeps computed fields such as has_entry_pin and has_password.
        validate_assignment = True

# Authentication schemas
class Token(BaseModel):
    access_token: str
    token_type: str

class TokenData(BaseModel):
    username: Optional[str] = None

class UserLogin(BaseModel):
    username: str
    password: str
    clinic_id: Optional[int] = None

class UserLoginNoPassword(BaseModel):
    username: str

class ClinicSessionRequest(BaseModel):
    clinic_unique_id: str
    pin: Optional[str] = None
    device_id: str

class ClinicGoogleLoginRequest(BaseModel):
    user_id: int
    device_id: str

class CompleteSetupRequest(BaseModel):
    company: Dict[str, Any]
    clinic: Dict[str, Any]

# Appointment schemas
class AppointmentBase(BaseModel):
    client_id: int
    clinic_id: Optional[int] = None
    user_id: Optional[int] = None
    date: Optional[datetime] = None
    time: Optional[str] = None
    duration: Optional[int] = 30
    exam_name: Optional[str] = None
    exam_layout_id: Optional[int] = None
    note: Optional[str] = None
    google_calendar_event_id: Optional[str] = None
    # None means unknown: not yet recorded.
    confirmed: Optional[bool] = None
    arrived: Optional[bool] = None

class AppointmentCreate(AppointmentBase):
    pass

class NewClientAppointment(AppointmentBase):
    client_id: Optional[int] = None

class AppointmentWithClientCreate(BaseModel):
    client: ClientCreate
    appointment: NewClientAppointment

class AppointmentStatusUpdate(BaseModel):
    """Only the fields sent change; null sets a field back to unknown."""
    confirmed: Optional[bool] = None
    arrived: Optional[bool] = None

class AppointmentUpdate(AppointmentBase, BaseValues):
    client_id: Optional[int] = None

class Appointment(AppointmentBase):
    calendar_sync_owned: bool = False
    company_id: int
    id: int
    client_full_name: Optional[str] = None
    examiner_name: Optional[str] = None
    
    class Config:
        from_attributes = True

# Medical Log schemas
class MedicalLogBase(BaseModel):
    client_id: int
    clinic_id: Optional[int] = None
    user_id: Optional[int] = None
    log_date: Optional[date] = None
    log: Optional[str] = None

class MedicalLogCreate(MedicalLogBase):
    pass

class MedicalLogUpdate(MedicalLogBase, BaseValues):
    client_id: Optional[int] = None

class MedicalLog(MedicalLogBase):
    company_id: int
    id: int
    
    class Config:
        from_attributes = True

# Order schemas
class OrderBase(BaseModel):
    client_id: int
    clinic_id: Optional[int] = None
    order_date: Optional[date] = None
    type: Optional[str] = None
    dominant_eye: Optional[str] = None
    user_id: Optional[int] = None
    lens_id: Optional[int] = None
    frame_id: Optional[int] = None
    order_data: Optional[Dict[str, Any]] = {}

class OrderCreate(OrderBase):
    pass

class OrderUpdate(OrderBase):
    client_id: Optional[int] = None
    compatibility_token: Optional[str] = None

class Order(OrderBase):
    compatibility_token: Optional[str] = None
    company_id: int
    id: int
    order_status: Optional[str] = None
    billing_id: Optional[int] = None
    billing_total_after_discount: Optional[float] = None
    billing_prepayment_amount: Optional[float] = None
    billing_currency: Optional[str] = None
    
    class Config:
        from_attributes = True

class ContactLensOrderBase(BaseModel):
    dominant_eye: Optional[str] = None
    client_id: int
    clinic_id: Optional[int] = None
    user_id: Optional[int] = None
    order_date: Optional[date] = None
    type: Optional[str] = None

    l_lens_type: Optional[str] = None
    l_model: Optional[str] = None
    l_supplier: Optional[str] = None
    l_material: Optional[str] = None
    l_color: Optional[str] = None
    l_quantity: Optional[int] = None
    l_order_quantity: Optional[int] = None
    l_dx: Optional[bool] = None

    r_lens_type: Optional[str] = None
    r_model: Optional[str] = None
    r_supplier: Optional[str] = None
    r_material: Optional[str] = None
    r_color: Optional[str] = None
    r_quantity: Optional[int] = None
    r_order_quantity: Optional[int] = None
    r_dx: Optional[bool] = None

    supply_in_clinic_id: Optional[int] = None
    order_status: Optional[str] = None
    advisor: Optional[str] = None
    deliverer: Optional[str] = None
    delivery_date: Optional[date] = None
    priority: Optional[str] = None
    guaranteed_date: Optional[date] = None
    approval_date: Optional[date] = None
    cleaning_solution: Optional[str] = None
    disinfection_solution: Optional[str] = None
    rinsing_solution: Optional[str] = None
    notes: Optional[str] = None
    supplier_notes: Optional[str] = None

    order_data: Optional[Dict[str, Any]] = {}

class ContactLensOrderCreate(ContactLensOrderBase):
    pass

class ContactLensOrderUpdate(ContactLensOrderBase):
    client_id: Optional[int] = None
    compatibility_token: Optional[str] = None

class ContactLensOrder(ContactLensOrderBase):
    compatibility_token: Optional[str] = None
    company_id: int
    id: int
    billing_id: Optional[int] = None
    billing_total_after_discount: Optional[float] = None
    billing_prepayment_amount: Optional[float] = None
    billing_currency: Optional[str] = None
    class Config:
        from_attributes = True

# Referral schemas
class ReferralBase(BaseModel):
    client_id: int
    clinic_id: Optional[int] = None
    user_id: Optional[int] = None
    referral_notes: str
    prescription_notes: Optional[str] = None
    date: Optional[date]
    type: Optional[str] = None
    urgency_level: Optional[str] = None
    recipient: Optional[str] = None
    referral_data: Optional[Dict[str, Any]] = {}

class ReferralCreate(ReferralBase):
    pass

class ReferralUpdate(ReferralBase, BaseValues):
    client_id: Optional[int] = None
    referral_notes: Optional[str] = None
    date: Optional[DateType] = None

class Referral(ReferralBase):
    company_id: int
    id: int
    
    class Config:
        from_attributes = True

# File schemas
class FileBase(BaseModel):
    client_id: int
    clinic_id: Optional[int] = None
    file_name: str
    original_file_name: Optional[str] = None
    file_size: Optional[int] = None
    file_type: Optional[str] = None
    uploaded_by: Optional[int] = None
    notes: Optional[str] = None

class FileCreate(FileBase):
    pass

class FileUpdate(BaseValues):
    file_name: Optional[str] = None
    notes: Optional[str] = None

class File(FileBase):
    company_id: int
    id: int
    upload_date: datetime
    
    class Config:
        from_attributes = True

# Work Shift schemas
class WorkShiftBase(BaseModel):
    user_id: int
    start_time: str
    end_time: Optional[str] = None
    duration_minutes: Optional[int] = None
    date: str
    status: str = "active"

class WorkShiftCreate(WorkShiftBase):
    pass

class WorkShiftUpdate(WorkShiftBase):
    user_id: Optional[int] = None
    start_time: Optional[str] = None
    date: Optional[str] = None
    status: Optional[str] = None

class WorkShift(WorkShiftBase):
    id: int
    created_at: datetime
    updated_at: Optional[datetime] = None
    
    class Config:
        from_attributes = True

# Campaign schemas
class CampaignBase(BaseModel):
    clinic_id: Optional[int] = None
    name: str
    filters: Optional[str] = None
    email_enabled: bool = False
    email_content: Optional[str] = None
    sms_enabled: bool = False
    sms_content: Optional[str] = None
    whatsapp_enabled: bool = False
    whatsapp_template_name: Optional[str] = None
    whatsapp_content: Optional[str] = None
    active: bool = False
    active_since: Optional[datetime] = None
    mail_sent: bool = False
    sms_sent: bool = False
    whatsapp_sent: bool = False
    emails_sent_count: int = 0
    sms_sent_count: int = 0
    whatsapp_sent_count: int = 0
    cycle_type: str = "daily"
    cycle_custom_days: Optional[int] = None
    last_executed: Optional[datetime] = None
    execute_once_per_client: bool = False

class CampaignCreate(CampaignBase):
    pass

class CampaignUpdate(CampaignBase):
    clinic_id: Optional[int] = None
    name: Optional[str] = None

class Campaign(CampaignBase):
    id: int
    created_at: datetime
    
    class Config:
        from_attributes = True

# Campaign Client Execution schemas
class CampaignClientExecutionBase(BaseModel):
    campaign_id: int
    client_id: int
    status: str = "success"
    error_message: Optional[str] = None
    channel: Optional[str] = None

class CampaignClientExecutionCreate(CampaignClientExecutionBase):
    pass

class CampaignClientExecution(CampaignClientExecutionBase):
    id: int
    executed_at: datetime

    class Config:
        from_attributes = True

class PrescriptionEyeCriteria(BaseModel):
    sph: Optional[float] = None
    cyl: Optional[float] = None
    ax: Optional[int] = None
    add: Optional[float] = None
    va: Optional[str] = None
    pd: Optional[float] = None

class PrescriptionSearchRequest(BaseModel):
    prescription_kind: Optional[Literal["glasses", "contact_lens"]] = None
    clinic_id: Optional[int] = None
    right: Optional[PrescriptionEyeCriteria] = None
    left: Optional[PrescriptionEyeCriteria] = None
    limit: int = 50
    offset: int = 0

class PrescriptionSearchResult(BaseModel):
    client_id: int
    client_full_name: str
    national_id: Optional[str] = None
    phone_mobile: Optional[str] = None
    source_type: str
    source_id: int
    source_date: Optional[date] = None
    card_type: Optional[str] = None
    matched_eyes: List[str] = Field(default_factory=list)

class PrescriptionSearchResponse(BaseModel):
    items: List[PrescriptionSearchResult]
    total: int

# Contact Lens schemas
class ContactLensBase(BaseModel):
    client_id: int
    exam_date: Optional[date] = None
    type: Optional[str] = None
    user_id: Optional[int] = None
    comb_va: Optional[float] = None
    pupil_diameter: Optional[float] = None
    corneal_diameter: Optional[float] = None
    eyelid_aperture: Optional[float] = None
    notes: Optional[str] = None
    notes_for_supplier: Optional[str] = None

class ContactLensCreate(ContactLensBase):
    pass

class ContactLensUpdate(ContactLensBase):
    client_id: Optional[int] = None

class ContactLens(ContactLensBase):
    id: int
    
    class Config:
        from_attributes = True

# Billing schemas
class OrderLineItemBase(BaseModel):
    billings_id: int
    sku: Optional[str] = None
    description: Optional[str] = None
    supplied_by: Optional[str] = None
    supplied: Optional[bool] = None
    price: Optional[float] = None
    quantity: Optional[float] = None
    discount: Optional[float] = None
    discount_percent: Optional[float] = Field(None, ge=0, le=100, allow_inf_nan=False)
    line_total: Optional[float] = None
    currency: Optional[str] = None

    @field_validator("currency")
    @classmethod
    def validate_currency(cls, value: Optional[str]) -> Optional[str]:
        return validate_currency_code(value)

class OrderLineItemCreate(OrderLineItemBase):
    pass

class OrderLineItemUpdate(BaseModel):
    billings_id: Optional[int] = None
    sku: Optional[str] = None
    description: Optional[str] = None
    supplied_by: Optional[str] = None
    supplied: Optional[bool] = None
    price: Optional[float] = None
    quantity: Optional[float] = None
    discount: Optional[float] = None
    discount_percent: Optional[float] = Field(None, ge=0, le=100, allow_inf_nan=False)
    line_total: Optional[float] = None
    currency: Optional[str] = None

    @field_validator("currency")
    @classmethod
    def validate_currency(cls, value: Optional[str]) -> Optional[str]:
        return validate_currency_code(value)

class OrderLineItem(OrderLineItemBase):
    id: int
    # Which order of a group the line belongs to (read only).
    source_entry_id: Optional[int] = None
    
    class Config:
        from_attributes = True

class BillingBase(BaseModel):
    order_id: Optional[int] = None
    contact_lens_id: Optional[int] = None
    total_before_discount: Optional[float] = None
    discount_amount: Optional[float] = None
    discount_percent: Optional[float] = None
    total_after_discount: Optional[float] = None
    prepayment_amount: Optional[float] = None
    installment_count: Optional[int] = None
    notes: Optional[str] = None
    currency: Optional[str] = None

    @field_validator("currency")
    @classmethod
    def validate_currency(cls, value: Optional[str]) -> Optional[str]:
        return validate_currency_code(value)

class BillingCreate(BillingBase):
    line_items: Optional[List[OrderLineItemCreate]] = None

class BillingUpdate(BillingBase):
    compatibility_token: Optional[str] = None
    line_items: Optional[List[OrderLineItemUpdate]] = None

class Billing(BillingBase):
    line_subtotal_offset: Optional[float] = None
    line_total_offset: Optional[float] = None
    compatibility_token: Optional[str] = None
    id: int
    
    class Config:
        from_attributes = True


class BillingPaymentCreate(BaseModel):
    amount: float = Field(..., allow_inf_nan=False)
    paid_at: date
    kind: Literal["payment", "adjustment"] = "payment"


class BillingPayment(BillingPaymentCreate):
    id: int
    billing_id: int
    created_at: Optional[datetime] = None
    currency: str = DEFAULT_CURRENCY

    class Config:
        from_attributes = True


# Chat schemas
class ChatBase(BaseModel):
    clinic_id: Optional[int] = None
    title: str

class ChatCreate(ChatBase):
    pass

class ChatUpdate(ChatBase):
    title: Optional[str] = None

class Chat(ChatBase):
    id: int
    created_at: datetime
    updated_at: Optional[datetime] = None
    
    class Config:
        from_attributes = True

# Email Log schemas
class EmailLogBase(BaseModel):
    appointment_id: int
    email_address: str
    success: bool
    error_message: Optional[str] = None

class EmailLogCreate(EmailLogBase):
    pass

class EmailLogUpdate(EmailLogBase):
    appointment_id: Optional[int] = None
    email_address: Optional[str] = None
    success: Optional[bool] = None

class EmailLog(EmailLogBase):
    id: int
    sent_at: datetime
    
    class Config:
        from_attributes = True

# Optical Exam schemas
class OpticalExamBase(BaseModel):
    client_id: int
    clinic_id: Optional[int] = None
    user_id: Optional[int] = None
    exam_date: Optional[date] = None
    type: Optional[str] = None
    dominant_eye: Optional[str] = None
    test_name: Optional[str] = None

class OpticalExamCreate(OpticalExamBase):
    pass

class OpticalExamUpdate(OpticalExamBase):
    client_id: Optional[int] = None


class ExamWorkspaceInstanceSave(BaseModel):
    model_config = {"extra": "forbid"}
    id: Optional[int] = Field(None, gt=0)
    client_key: str = Field(min_length=1, max_length=128)
    layout_id: Optional[int] = Field(None, gt=0)
    layout_data: Optional[str] = None
    exam_data: Dict[str, Any] = Field(default_factory=dict)


class ExamWorkspaceSave(BaseModel):
    model_config = {"extra": "forbid"}
    exam: OpticalExamUpdate
    save_token: Optional[str] = Field(None, min_length=64, max_length=64)
    instances: List[ExamWorkspaceInstanceSave] = Field(default_factory=list, max_length=100)
    removed_instance_ids: List[int] = Field(default_factory=list, max_length=100)
    instance_order: Optional[List[str]] = Field(None, max_length=100)
    active_client_key: Optional[str] = Field(None, max_length=128)


class ExamWorkspaceSaved(BaseModel):
    exam: Dict[str, Any]
    instances: List[Dict[str, Any]]
    removed_instance_ids: List[int]
    client_keys: Dict[str, int]
    save_token: str

class OpticalExam(OpticalExamBase):
    clinic_name: Optional[str] = None
    layout_names: Optional[List[Optional[str]]] = None
    source_test_name: Optional[str] = None
    company_id: int
    id: int
    
    class Config:
        from_attributes = True

# Exam Layout schemas
class ExamLayoutBase(BaseModel):
    clinic_id: Optional[int] = None
    name: str
    layout_data: str
    is_default: bool = False
    is_active: bool = True
    sort_index: Optional[int] = None
    parent_layout_id: Optional[int] = None
    is_group: bool = False
    appointment_duration: Optional[int] = Field(None, ge=5, le=480)
    appointment_color: Optional[str] = Field(None, pattern=r"^#[0-9a-fA-F]{6}$")
    type: Optional[str] = None
    seed_key: Optional[str] = None
    seed_version: Optional[int] = None
    is_seeded_default: bool = False

class ExamLayoutCreate(ExamLayoutBase):
    pass

class ExamLayoutUpdate(ExamLayoutBase, BaseValues):
    name: Optional[str] = None
    layout_data: Optional[str] = None

class ExamLayoutActivationUpdate(BaseModel):
    clinic_id: int
    is_active: bool

class ExamLayout(ExamLayoutBase):
    id: int
    created_at: datetime
    updated_at: Optional[datetime] = None
    children: List["ExamLayout"] = []
    
    class Config:
        from_attributes = True

ExamLayout.model_rebuild()

class ExamLayoutReorderItem(BaseModel):
    id: int
    sort_index: int
    parent_layout_id: Optional[int] = None

class ExamLayoutReorderRequest(BaseModel):
    clinic_id: Optional[int] = None
    items: List[ExamLayoutReorderItem]

class ExamLayoutInstanceReorderItem(BaseModel):
    id: int
    order: int

class ExamLayoutInstanceReorderRequest(BaseModel):
    exam_id: int
    items: List[ExamLayoutInstanceReorderItem]

class ExamLayoutGroupRequest(BaseModel):
    name: str
    clinic_id: Optional[int] = None
    layout_ids: List[int]

class ExamLayoutBulkDeleteRequest(BaseModel):
    clinic_id: Optional[int] = None
    layout_ids: List[int]

class ExamDataBase(BaseModel):
    layout_instance_id: int
    exam_data: Dict[str, Any] = {}

class ExamDataCreate(ExamDataBase):
    pass

class ExamDataUpdate(ExamDataBase):
    layout_instance_id: Optional[int] = None
    exam_data: Optional[Dict[str, Any]] = None

class ExamData(ExamDataBase):
    id: int
    created_at: datetime
    updated_at: Optional[datetime] = None
    
    class Config:
        from_attributes = True 


# Group contracts retain clinical JSON and legacy extension fields while validating
# the envelope and every financial amount before entering the transaction.
class GroupOrderData(OrderBase):
    id: Optional[int] = None
    model_config = {"extra": "allow"}


class GroupEntrySave(BaseModel):
    id: Optional[int] = Field(None, gt=0)
    client_key: Optional[str] = Field(None, max_length=128)
    position: int = Field(0, ge=0)
    kind: Literal["regular", "contact"]
    order: GroupOrderData
    inventory_selections: Optional[List[Dict[str, Any]]] = None
    # The bag number is still the one the form suggested, so another order may have taken it meanwhile.
    bag_number_suggested: Optional[bool] = None


class GroupBillingSave(BillingBase):
    id: Optional[int] = Field(None, gt=0)
    discount_amount: Optional[float] = Field(None, ge=0, allow_inf_nan=False)
    discount_percent: Optional[float] = Field(None, ge=0, le=100, allow_inf_nan=False)
    prepayment_amount: Optional[float] = Field(None, ge=0, allow_inf_nan=False)
    installment_count: Optional[int] = Field(None, ge=0)


class GroupLineSave(OrderLineItemBase):
    id: Optional[int] = None
    billings_id: int = 0
    # Imported invoices hold negative amounts; write_group_billing accepts those unchanged and names any line it refuses.
    price: Optional[float] = Field(None, allow_inf_nan=False)
    quantity: Optional[float] = Field(None, allow_inf_nan=False)
    discount: Optional[float] = Field(None, allow_inf_nan=False)
    source_entry_id: Optional[int] = Field(None, gt=0)
    source_client_key: Optional[str] = Field(None, max_length=128)
    source_slot: Optional[str] = Field(None, max_length=64)
    manually_edited: Optional[bool] = None


class OrderGroupSave(BaseModel):
    clinic_id: Optional[int] = Field(None, gt=0)
    payer_client_id: Optional[int] = Field(None, gt=0)
    revision: Optional[int] = Field(None, ge=1)
    entries: List[GroupEntrySave] = Field(default_factory=list, max_length=100)
    removed_entry_ids: List[int] = Field(default_factory=list, max_length=100)
    billing: Optional[GroupBillingSave] = None
    line_items: List[GroupLineSave] = Field(default_factory=list, max_length=1000)


class GroupBillingPatch(BaseModel):
    model_config = {"extra": "forbid"}
    discount_amount: float = Field(default=0, ge=0, allow_inf_nan=False)
    discount_percent: float = Field(default=0, ge=0, le=100, allow_inf_nan=False)
    prepayment_amount: float = Field(default=0, ge=0, allow_inf_nan=False)
    installment_count: int = Field(default=1, ge=0)
    notes: Optional[str] = None


class OrderGroupBillingPatch(BaseModel):
    model_config = {"extra": "forbid"}
    revision: int = Field(ge=1)
    payer_client_id: int = Field(default=1, gt=0)
    billing: GroupBillingPatch = Field(default_factory=GroupBillingPatch)
    line_items: List[GroupLineSave] = Field(default_factory=list, max_length=1000)
