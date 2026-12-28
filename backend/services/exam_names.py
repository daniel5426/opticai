"""The names an exam goes by: its own name, the layouts it holds, and the import it came from."""
import json
from functools import lru_cache
from pathlib import Path

from sqlalchemy import or_

from migration.pipeline.common import CONTACT_FIT_TEST_NAME
from models import ExamLayout, ExamLayoutInstance, MigrationSourceLink, OpticalExam
from services.exam_layout_catalog import company_layout_scope

NAMES_PER_QUERY = 500

# The OptiTech exams the app shows with their own cards and tabs, by the table each came from.
OPTITECH_EXAM_NAMES = {
    "tblCrdGlassChecks": "OptiTech Glasses Exam",
    "tblCrdClensChecks": "OptiTech Contact Lens Exam",
    "tblCrdOverViews": "OptiTech review",
    "tblCrdClinicChecks": "OptiTech clinical-health",
    "tblCrdDisDiags": "OptiTech vision",
}
IMPORTED_NAME_PREFIXES = ("opticplus.exam.", "softoptic.visit.", "OptiTech ", "Migrated ", CONTACT_FIT_TEST_NAME)


def _batches(ids):
    ids = list(dict.fromkeys(ids))
    return (ids[start:start + NAMES_PER_QUERY] for start in range(0, len(ids), NAMES_PER_QUERY))


def layout_names_by_exam(db, company_id, exam_ids):
    """Each exam's layout names in tab order. None stands for an imported part that has no layout."""
    names = {}
    for batch in _batches(exam_ids):
        rows = (
            db.query(ExamLayoutInstance.exam_id, ExamLayout.name)
            .outerjoin(ExamLayout, (ExamLayout.id == ExamLayoutInstance.layout_id) & or_(
                company_layout_scope(company_id), ExamLayout.company_id.is_(None) & ExamLayout.clinic_id.is_(None),
            ))
            .filter(ExamLayoutInstance.exam_id.in_(batch))
            .order_by(ExamLayoutInstance.exam_id, ExamLayoutInstance.order, ExamLayoutInstance.id)
        )
        for exam_id, name in rows:
            names.setdefault(exam_id, []).append(name)
    return names


def source_test_names(db, company_id, exams):
    """The imported name of OptiTech exams that were renamed: what tells the app which cards they use."""
    renamed = [exam.id for exam in exams if exam.test_name not in OPTITECH_EXAM_NAMES.values()]
    found = {}
    for batch in _batches(renamed):
        rows = db.query(MigrationSourceLink.target_id, MigrationSourceLink.source_table).filter(
            MigrationSourceLink.target_model == "OpticalExam", MigrationSourceLink.target_id.in_(batch),
            MigrationSourceLink.company_id == company_id, MigrationSourceLink.source_system == "optitech",
            MigrationSourceLink.source_table.in_(OPTITECH_EXAM_NAMES),
        )
        found.update({exam_id: OPTITECH_EXAM_NAMES[table] for exam_id, table in rows})
    return found


def exam_name_fields(db, exam):
    """Read-only fields that go with one exam's stored name."""
    return {
        "layout_names": layout_names_by_exam(db, exam.company_id, [exam.id]).get(exam.id, []),
        "source_test_name": source_test_names(db, exam.company_id, [exam]).get(exam.id),
    }


def full_exam_name(name, layout_names, shown=None):
    """"A + B" for an exam holding layouts A and B, "Custom (A + B)" when it was given a name of its own.

    `shown` is the translated name of an imported exam. Same rule as src/lib/exam-names.ts.
    """
    name = (name or "").strip()
    main = shown or name
    layouts = [layout for layout in layout_names if layout]
    if not main:
        return " + ".join(layouts)
    if len(layout_names) < 2:
        return main
    if name in layouts:
        layouts.remove(name)
    elif len(layouts) == len(layout_names):
        return f"{main} ({' + '.join(layouts)})"
    return " + ".join([main, *layouts])


@lru_cache(maxsize=1)
def _imported_names():
    """Imported exams keep a fixed key; the lists show its translation."""
    copy = json.loads(Path(__file__).with_name("table_export_copy.json").read_text())
    return [(key, shown.lower()) for locale in copy.values() for key, shown in locale["tableExport"]["value"].items()
            if key.startswith(IMPORTED_NAME_PREFIXES)]


def imported_names_matching(term):
    return sorted({key for key, shown in _imported_names() if term.lower() in shown})


def company_layout_names(db, company_id):
    return db.query(ExamLayout.id, ExamLayout.name).filter(company_layout_scope(company_id)).all()


def holds_layout(db, layout_ids):
    """Exams with one of these layouts. None when there are no such layouts, so the list skips the lookup."""
    if not layout_ids:
        return None
    return db.query(ExamLayoutInstance.id).filter(
        ExamLayoutInstance.exam_id == OpticalExam.id, ExamLayoutInstance.layout_id.in_(layout_ids),
    ).exists()
