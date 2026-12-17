from typing import Optional

from fastapi import HTTPException
from sqlalchemy import or_, select
from sqlalchemy.orm import Session, aliased

from models import (
    Appointment,
    Billing,
    Campaign,
    Chat,
    Client,
    Clinic,
    ContactLensOrder,
    Family,
    File,
    MedicalLog,
    Order,
    OrderLineItem,
    OrderGroup,
    Referral,
    Settings,
    User,
)


MANAGER_LEVEL = 3
CEO_LEVEL = 4


def require_company_id(current_user: User) -> int:
    if current_user.company_id is None:
        raise HTTPException(status_code=403, detail="Access denied")
    return current_user.company_id


def assert_company_scope(current_user: User, company_id: int) -> None:
    if company_id != require_company_id(current_user):
        raise HTTPException(status_code=403, detail="Access denied")


def assert_clinic_belongs_to_company(db: Session, clinic_id: int, company_id: int) -> None:
    row = (
        db.query(Clinic.id)
        .filter(Clinic.id == clinic_id)
        .filter(Clinic.company_id == company_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=403, detail="Access denied")


def get_user_company_id(db: Session, user: User) -> int:
    if user.company_id is not None:
        return user.company_id
    if user.clinic_id is None:
        raise HTTPException(status_code=403, detail="Access denied")
    clinic = db.query(Clinic).filter(Clinic.id == user.clinic_id).first()
    if not clinic:
        raise HTTPException(status_code=403, detail="Access denied")
    return clinic.company_id


def assert_company_access(db: Session, current_user: User, company_id: int) -> None:
    if company_id != get_user_company_id(db, current_user):
        raise HTTPException(status_code=403, detail="Access denied")


def require_company_admin(db: Session, current_user: User, company_id: int) -> None:
    assert_company_access(db, current_user, company_id)
    if (current_user.role_level or 1) < CEO_LEVEL:
        raise HTTPException(status_code=403, detail="Access denied")


def list_company_clinic_ids(db: Session, company_id: int, *, include_maintenance: bool = False) -> list[int]:
    query = db.query(Clinic.id).filter(Clinic.company_id == company_id)
    if not include_maintenance:
        query = query.filter(Clinic.maintenance_mode.is_(False))
    rows = query.all()
    return [r[0] for r in rows]


def user_belongs_to_company(db: Session, user: User, company_id: int) -> bool:
    if user.company_id == company_id:
        return True
    if user.clinic_id is None:
        return False
    row = (
        db.query(Clinic.id)
        .filter(Clinic.id == user.clinic_id)
        .filter(Clinic.company_id == company_id)
        .first()
    )
    return bool(row)


def normalize_clinic_id_for_company(
    db: Session,
    current_user: User,
    clinic_id: Optional[int],
) -> int:
    if clinic_id is None:
        if current_user.clinic_id is None:
            raise HTTPException(status_code=400, detail="clinic_id is required")
        clinic_id = current_user.clinic_id
    assert_clinic_scope(db, current_user, clinic_id)
    return clinic_id


def resolve_company_id(db: Session, current_user: User) -> int:
    return get_user_company_id(db, current_user)


def assert_clinic_scope(
    db: Session,
    current_user: User,
    clinic_id: Optional[int],
    *,
    allow_maintenance: bool = False,
) -> None:
    clinic = db.query(Clinic).filter(Clinic.id == clinic_id).first() if clinic_id is not None else None
    validate_loaded_clinic_scope(current_user, clinic, resolve_company_id(db, current_user), allow_maintenance=allow_maintenance)


def validate_loaded_clinic_scope(current_user: User, clinic: Clinic | None, company_id: int, *, allow_maintenance: bool = False) -> None:
    """Canonical policy shared by ordinary and joined authorization reads."""
    if clinic is None or clinic.company_id != company_id:
        raise HTTPException(status_code=403, detail="Access denied")
    if (current_user.role_level or 1) < CEO_LEVEL and current_user.clinic_id != clinic.id:
        raise HTTPException(status_code=403, detail="Access denied")
    if clinic.is_active is False:
        raise HTTPException(status_code=403, detail={"code": "clinic_inactive"})
    if not allow_maintenance and clinic.maintenance_mode:
        raise HTTPException(status_code=423, detail="Clinic is in maintenance mode")


def get_allowed_clinic_ids(db: Session, current_user: User, clinic_id: Optional[int] = None) -> list[int]:
    company_id = resolve_company_id(db, current_user)
    if clinic_id is not None:
        assert_clinic_scope(db, current_user, clinic_id)
        if (current_user.role_level or 1) < CEO_LEVEL and current_user.clinic_id != clinic_id:
            raise HTTPException(status_code=403, detail="Access denied")
        return [clinic_id]
    if (current_user.role_level or 1) >= CEO_LEVEL:
        return list_company_clinic_ids(db, company_id)
    if current_user.clinic_id is None:
        raise HTTPException(status_code=403, detail="Access denied")
    assert_clinic_scope(db, current_user, current_user.clinic_id)
    return [current_user.clinic_id]



def assert_record_clinic(db, user, clinic_id, *, write=False):
    """Client activity is shared; clinic administration retains its separate policy."""
    clinic = db.get(Clinic, clinic_id) if clinic_id is not None else None
    if not clinic or clinic.company_id != resolve_company_id(db, user):
        raise HTTPException(403, "Access denied")
    if write and clinic.is_active is False:
        raise HTTPException(403, {"code": "clinic_inactive"})
    if write and clinic.maintenance_mode:
        raise HTTPException(423, "Clinic is in maintenance mode")
    return clinic


def get_record_clinic_ids(db, user, clinic_id=None):
    company_id = resolve_company_id(db, user)
    if clinic_id is not None:
        assert_record_clinic(db, user, clinic_id)
        return [clinic_id]
    return list_company_clinic_ids(db, company_id, include_maintenance=True)


def normalize_record_clinic(db, user, clinic_id=None):
    clinic_id = clinic_id or user.clinic_id
    if clinic_id is None:
        raise HTTPException(400, "clinic_id is required")
    assert_record_clinic(db, user, clinic_id, write=True)
    return clinic_id


def assert_record_scope(db, user, row):
    if row is None:
        raise HTTPException(404, "Record not found")
    assert_company_access(db, user, row.company_id)
    return row


def client_clinic_condition(clinic_ids):
    """Registration or live activity. EXISTS avoids duplicate directory rows."""
    from models import OpticalExam
    aliases = aliased(Client)
    conditions = [Client.clinic_id.in_(clinic_ids), select(aliases.id).where(
        aliases.merged_into_client_id == Client.id, aliases.company_id == Client.company_id,
        aliases.clinic_id.in_(clinic_ids), aliases.deleted_at.is_(None)).correlate(Client).exists()]
    for model in (OpticalExam, Order, ContactLensOrder, Appointment, Referral, MedicalLog, File):
        conditions.append(select(model.id).where(
            model.client_id == Client.id, model.company_id == Client.company_id,
            model.clinic_id.in_(clinic_ids), model.deleted_at.is_(None)
        ).correlate(Client).exists())
    return or_(*conditions)


def family_clinic_condition(clinic_ids):
    return or_(Family.clinic_id.in_(clinic_ids), select(Client.id).where(
        Client.family_id == Family.id, Client.company_id == Family.company_id,
        Client.deleted_at.is_(None), Client.merged_into_client_id.is_(None),
        client_clinic_condition(clinic_ids)).correlate(Family).exists())


def client_scope_conditions(db, user, clinic_id=None):
    conditions = [Client.company_id == resolve_company_id(db, user), Client.merged_into_client_id.is_(None)]
    if clinic_id is not None:
        conditions.append(client_clinic_condition(get_record_clinic_ids(db, user, clinic_id)))
    return conditions

def normalize_user_id(db: Session, current_user: User, user_id: Optional[int]) -> int:
    if user_id is None or user_id <= 0:
        return current_user.id
    return get_assignable_user(db, current_user, user_id).id


def get_assignable_user(db: Session, current_user: User, user_id: int) -> User:
    target = db.query(User).filter(User.id == user_id).first()
    if not target:
        raise HTTPException(status_code=404, detail="User not found")

    company_id = resolve_company_id(db, current_user)
    if not user_belongs_to_company(db, target, company_id):
        raise HTTPException(status_code=403, detail="Access denied")

    if (current_user.role_level or 1) >= CEO_LEVEL:
        return target

    if (target.role_level or 1) >= CEO_LEVEL:
        return target

    if target.clinic_id is None:
        return target

    if current_user.clinic_id is not None and target.clinic_id == current_user.clinic_id:
        return target

    raise HTTPException(status_code=403, detail="Access denied")


def get_visible_user(db: Session, current_user: User, user_id: int) -> User:
    target = db.query(User).filter(User.id == user_id).first()
    if not target:
        raise HTTPException(status_code=404, detail="User not found")

    company_id = resolve_company_id(db, current_user)
    if not user_belongs_to_company(db, target, company_id):
        raise HTTPException(status_code=403, detail="Access denied")

    if (current_user.role_level or 1) >= CEO_LEVEL:
        return target

    if target.id == current_user.id:
        return target

    if (target.role_level or 1) >= CEO_LEVEL:
        return target

    if current_user.clinic_id is not None and target.clinic_id == current_user.clinic_id:
        return target

    raise HTTPException(status_code=403, detail="Access denied")


def normalize_client_id(db: Session, current_user: User, client_id: int, clinic_id: Optional[int] = None,
                        current_client_id: Optional[int] = None, *, new_record: bool = False) -> int:
    """The client a record is attached to. An edit may still name the merged file its record is, or was, attached to."""
    client = get_scoped_client(db, current_user, client_id, hold=new_record)
    if client.id != client_id and current_client_id not in (client.id, client_id):
        raise client_merged_error(client)
    if clinic_id is not None:
        assert_record_clinic(db, current_user, clinic_id)
    return client.id


def apply_clinic_user_scope(
    db: Session,
    current_user: User,
    data: dict,
    *,
    require_clinic: bool = True,
    validate_client: bool = True,
    validate_user: bool = True,
    current_client_id: Optional[int] = None,
    new_record: bool = False,
) -> dict:
    scoped = dict(data)
    scoped.pop("company_id", None)

    if require_clinic or scoped.get("clinic_id") is not None:
        scoped["clinic_id"] = normalize_record_clinic(db, current_user, scoped.get("clinic_id"))

    if validate_client and scoped.get("client_id") is not None:
        scoped["client_id"] = normalize_client_id(db, current_user, scoped["client_id"], scoped.get("clinic_id"), current_client_id,
                                                  new_record=new_record)

    if validate_user and "user_id" in scoped:
        target_id = scoped.get("user_id") or current_user.id
        target = db.get(User, target_id)
        if not target or not user_belongs_to_company(db, target, resolve_company_id(db, current_user)):
            raise HTTPException(403, "Access denied")
        scoped["user_id"] = target.id

    scoped["company_id"] = resolve_company_id(db, current_user)
    return scoped


def get_scoped_client(db: Session, current_user: User, client_id: int, *, hold: bool = False) -> Client:
    """The client, or the one it was merged into. `hold` is for a new record: a merge being stored right now ends first
    and is followed, and another one waits until the record is stored, so it is moved too."""
    seen = set()
    while client_id not in seen:
        seen.add(client_id)
        client = db.query(Client).filter(Client.id == client_id).first()
        if not client:
            raise HTTPException(404, "Client not found")
        assert_record_scope(db, current_user, client)
        merged_into = client.merged_into_client_id
        if hold and not merged_into:
            merged_into = db.query(Client.merged_into_client_id).filter(Client.id == client.id).with_for_update(read=True, key_share=True).scalar()
            if merged_into:
                db.expire(client)  # Later reads in this request must see the merge too.
        if not merged_into:
            return client
        client_id = merged_into
    raise HTTPException(409, "companyClients.mergeChain")


def client_merged_error(surviving: Client) -> HTTPException:
    return HTTPException(409, {"code": "client_merged", "client_id": surviving.id})


def get_writable_client(db: Session, current_user: User, client_id: int, *, lock: bool = False, hold: bool = False) -> Client:
    """Reads follow a merge; writes do not, so a page left open on a merged client cannot change the surviving one."""
    client = get_scoped_client(db, current_user, client_id, hold=hold)
    if client.id == client_id and lock:
        db.refresh(client, with_for_update=True)
        client = get_scoped_client(db, current_user, client_id)
    if client.id != client_id:
        raise client_merged_error(client)
    return client


def get_scoped_family(db: Session, current_user: User, family_id: int) -> Family:
    family = db.query(Family).filter(Family.id == family_id).first()
    if not family:
        raise HTTPException(status_code=404, detail="Family not found")
    assert_record_scope(db, current_user, family)
    return family


def get_scoped_medical_log(db: Session, current_user: User, medical_log_id: int) -> MedicalLog:
    medical_log = db.query(MedicalLog).filter(MedicalLog.id == medical_log_id).first()
    if not medical_log:
        raise HTTPException(status_code=404, detail="Medical log not found")
    assert_record_scope(db, current_user, medical_log)
    return medical_log


def get_scoped_referral(db: Session, current_user: User, referral_id: int) -> Referral:
    referral = db.query(Referral).filter(Referral.id == referral_id).first()
    if not referral:
        raise HTTPException(status_code=404, detail="Referral not found")
    assert_record_scope(db, current_user, referral)
    return referral


def get_scoped_settings(db: Session, current_user: User, settings_id: int) -> Settings:
    settings = db.query(Settings).filter(Settings.id == settings_id).first()
    if not settings:
        raise HTTPException(status_code=404, detail="Settings not found")
    assert_clinic_scope(db, current_user, settings.clinic_id)
    return settings


def get_scoped_campaign(db: Session, current_user: User, campaign_id: int) -> Campaign:
    campaign = db.query(Campaign).filter(Campaign.id == campaign_id).first()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")
    assert_clinic_scope(db, current_user, campaign.clinic_id)
    return campaign


def get_scoped_chat(db: Session, current_user: User, chat_id: int) -> Chat:
    chat = db.query(Chat).filter(Chat.id == chat_id).first()
    if not chat:
        raise HTTPException(status_code=404, detail="Chat not found")
    assert_clinic_scope(db, current_user, chat.clinic_id)
    return chat


def get_scoped_file(db: Session, current_user: User, file_id: int) -> File:
    file = db.query(File).filter(File.id == file_id).first()
    if not file:
        raise HTTPException(status_code=404, detail="File not found")
    assert_record_scope(db, current_user, file)
    return file


def get_scoped_user(db: Session, current_user: User, user_id: int) -> User:
    target = db.query(User).filter(User.id == user_id).first()
    if not target:
        raise HTTPException(status_code=404, detail="User not found")
    company_id = resolve_company_id(db, current_user)
    if not user_belongs_to_company(db, target, company_id):
        raise HTTPException(status_code=403, detail="Access denied")
    if (current_user.role_level or 1) >= CEO_LEVEL:
        return target
    elif (current_user.role_level or 1) >= MANAGER_LEVEL:
        if target.id == current_user.id or (target.clinic_id and target.clinic_id == current_user.clinic_id):
            return target
    elif target.id == current_user.id:
        return target
    raise HTTPException(status_code=403, detail="Access denied")


def get_scoped_order(db: Session, current_user: User, order_id: int) -> Order:
    order = db.query(Order).filter(Order.id == order_id).first()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    assert_record_scope(db, current_user, order)
    return order


def get_scoped_contact_lens_order(db: Session, current_user: User, order_id: int) -> ContactLensOrder:
    order = db.query(ContactLensOrder).filter(ContactLensOrder.id == order_id).first()
    if not order:
        raise HTTPException(status_code=404, detail="Contact lens order not found")
    assert_record_scope(db, current_user, order)
    return order


def get_scoped_appointment(db: Session, current_user: User, appointment_id: int) -> Appointment:
    appointment = db.query(Appointment).filter(Appointment.id == appointment_id).first()
    if not appointment:
        raise HTTPException(status_code=404, detail="Appointment not found")
    assert_record_scope(db, current_user, appointment)
    return appointment


def get_scoped_billing(db: Session, current_user: User, billing_id: int) -> Billing:
    billing = db.query(Billing).filter(Billing.id == billing_id).first()
    if not billing:
        raise HTTPException(status_code=404, detail="Billing not found")
    assert_billing_scope(db, current_user, billing)
    return billing


def assert_billing_scope(db: Session, current_user: User, billing: Billing) -> None:
    if billing.order_group_id:
        group = db.query(OrderGroup).filter(OrderGroup.id == billing.order_group_id).first()
        if group:
            assert_record_scope(db, current_user, group)
            return
    if billing.order_id:
        order = db.query(Order).filter(Order.id == billing.order_id).first()
        if order:
            assert_record_scope(db, current_user, order)
            return
    if billing.contact_lens_id:
        order = db.query(ContactLensOrder).filter(ContactLensOrder.id == billing.contact_lens_id).first()
        if order:
            assert_record_scope(db, current_user, order)
            return
    raise HTTPException(status_code=403, detail="Access denied")


def get_scoped_order_line_item(db: Session, current_user: User, item_id: int) -> OrderLineItem:
    item = db.query(OrderLineItem).filter(OrderLineItem.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Order line item not found")
    get_scoped_billing(db, current_user, item.billings_id)
    return item


def record_filter(db, user, model, clinic_id=None):
    from sqlalchemy import and_
    conditions = [model.company_id == resolve_company_id(db, user)]
    if clinic_id is not None:
        assert_record_clinic(db, user, clinic_id)
        conditions.append(model.clinic_id == clinic_id)
    return and_(*conditions)
