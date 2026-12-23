"""The appointment types a clinic can choose: its active exam layouts, and the types it added itself."""
from models import Clinic, LookupAppointmentExamType
from services.exam_layout_catalog import layout_tree

EXAM_TYPES_LOOKUP = "appointment-exam-types"


def _key(name):
    return (name or "").strip().casefold()


def _layout_types(db, clinic_id):
    """The clinic's active layouts by name, read live so the list can never differ from the layouts."""
    company_id = db.query(Clinic.company_id).filter(Clinic.id == clinic_id).scalar()
    types = {}

    def collect(nodes):
        for node in nodes:
            if not node["is_group"] and _key(node["name"]):
                types.setdefault(_key(node["name"]), node)
            collect(node["children"])

    collect(layout_tree(db, company_id, clinic_id, active_only=True))
    return types


def is_layout_type_name(db, clinic_id, name):
    return _key(name) in _layout_types(db, clinic_id)


def appointment_exam_types(db, clinic_id):
    """One entry per name, by name. A layout wins over the clinic's own type of the same name, which
    shows again if that layout is deleted. Layout entries have negative ids, so no write can reach them."""
    layouts = _layout_types(db, clinic_id)
    rows = [
        {"id": -node["id"], "clinic_id": clinic_id, "name": node["name"].strip(), "created_at": node["created_at"], "layout_id": node["id"]}
        for node in layouts.values()
    ]
    rows += [
        {"id": row.id, "clinic_id": row.clinic_id, "name": row.name, "created_at": row.created_at, "layout_id": None}
        for row in db.query(LookupAppointmentExamType).filter(LookupAppointmentExamType.clinic_id == clinic_id)
        if _key(row.name) not in layouts
    ]
    return sorted(rows, key=lambda row: (_key(row["name"]), row["id"]))
