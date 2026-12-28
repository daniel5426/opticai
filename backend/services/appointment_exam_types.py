"""The appointment types and the exam names a clinic can choose: its active exam layouts, and those it added itself."""
from contextlib import contextmanager

from models import Clinic, LookupAppointmentExamType, LookupExamName
from services.exam_layout_catalog import layout_tree

# The lists that also show the names of the clinic's layouts.
LAYOUT_NAME_LOOKUPS = {"appointment-exam-types": LookupAppointmentExamType, "exam-names": LookupExamName}


def _key(name):
    return (name or "").strip().casefold()


def _active_layouts(db, clinic_id):
    company_id = db.query(Clinic.company_id).filter(Clinic.id == clinic_id).scalar()
    layouts = []

    def collect(nodes):
        for node in nodes:
            if not node["is_group"] and _key(node["name"]):
                layouts.append(node)
            collect(node["children"])

    collect(layout_tree(db, company_id, clinic_id, active_only=True))
    return layouts


def _layout_types(db, clinic_id):
    """The clinic's active layouts by name, read live so the list can never differ from the layouts."""
    types = {}
    for node in _active_layouts(db, clinic_id):
        types.setdefault(_key(node["name"]), node)
    return types


@contextmanager
def keeping_exam_names(db, clinic_id):
    """The exam names of layouts turned off inside the block (alone or with their group) become the
    clinic's own, so staff can still choose them, or delete them. The caller commits."""
    before = _active_layouts(db, clinic_id)
    yield
    db.flush()
    active = _active_layouts(db, clinic_id)
    active_ids = {node["id"] for node in active}
    listed = {_key(node["name"]) for node in active}
    listed |= {_key(name) for name, in db.query(LookupExamName.name).filter(LookupExamName.clinic_id == clinic_id)}
    for node in before:
        if node["id"] not in active_ids and _key(node["name"]) not in listed:
            listed.add(_key(node["name"]))
            db.add(LookupExamName(clinic_id=clinic_id, name=node["name"].strip()))


def is_layout_type_name(db, clinic_id, name):
    return _key(name) in _layout_types(db, clinic_id)


def names_with_layouts(db, clinic_id, lookup_type):
    """One entry per name, by name. A layout wins over the clinic's own entry of the same name, which
    shows again if that layout is deleted. Layout entries have negative ids, so no write can reach them."""
    model = LAYOUT_NAME_LOOKUPS[lookup_type]
    layouts = _layout_types(db, clinic_id)
    rows = [
        {"id": -node["id"], "clinic_id": clinic_id, "name": node["name"].strip(), "created_at": node["created_at"], "layout_id": node["id"]}
        for node in layouts.values()
    ]
    rows += [
        {"id": row.id, "clinic_id": row.clinic_id, "name": row.name, "created_at": row.created_at, "layout_id": None}
        for row in db.query(model).filter(model.clinic_id == clinic_id)
        if _key(row.name) not in layouts
    ]
    return sorted(rows, key=lambda row: (_key(row["name"]), row["id"]))
