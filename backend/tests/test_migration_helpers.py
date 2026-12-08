import csv
import json
from collections import Counter

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.database import Base
from backend.migration import migrate_csv_to_postgres as migration
from backend.migration.pipeline import common as migration_common
from backend.migration.pipeline import steps as migration_steps
from backend.models import (
    Billing,
    BillingPayment,
    Client,
    Clinic,
    Company,
    ContactLensOrder,
    ExamLayoutInstance,
    LookupAdvisor,
    LookupColor,
    LookupManufacturer,
    LookupSupplier,
    LookupFrameSupplier,
    LookupContactLensSupplier,
    LookupFrameColor,
    LookupContactLensColor,
    LookupContactLensModel,
    MedicalLog,
    OpticalExam,
    Order,
    OrderLineItem,
    Referral,
    User,
)


def test_numeric_parsing_distinguishes_general_and_optical_values():
    assert migration.parse_int("172") == 172
    assert migration.parse_float("172") == 172.0
    assert migration.parse_optical_float("'+0125'") == 1.25
    assert migration.parse_optical_float("'-0825'") == -8.25
    assert migration.parse_optical_float("'Plano'") == 0.0


def test_visual_acuity_normalizes_softoptic_bare_meter_denominators():
    assert migration.parse_visual_acuity("9+2") == "6/9+2"
    assert migration.parse_visual_acuity("7.5+2") == "6/7.5+2"
    assert migration.parse_visual_acuity("24") == "6/24"
    assert migration.parse_visual_acuity("2") == "6/2"
    # A lone sign means one letter: 6/6- is 6/6-1. Doubled suffixes stay as written.
    assert migration.parse_visual_acuity("6-") == "6/6-1"
    assert migration.parse_visual_acuity("9+") == "6/9+1"
    assert migration.parse_visual_acuity("6--") == "6/6--"
    assert migration.parse_visual_acuity("6.5+-") == "6/6.5+-"
    assert migration.normalize_j_value("1+") == "J1+"
    assert migration.parse_visual_acuity("1") == "6/1"
    assert migration.parse_visual_acuity("6765") == "6/6765"
    assert migration.parse_visual_acuity("1.0+2") == "1.0+2"
    assert migration.parse_visual_acuity("Ambli") == "Ambli"


def test_read_csv_no_limit_by_default(tmp_path, monkeypatch):
    csv_path = tmp_path / "sample.csv"
    with csv_path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=["id"])
        writer.writeheader()
        for idx in range(1005):
            writer.writerow({"id": idx})

    monkeypatch.delenv("CSV_MAX_ROWS", raising=False)
    rows = migration.read_csv(str(tmp_path), "sample.csv")
    assert len(rows) == 1005


def test_read_csv_preserves_quoted_commas_when_dialect_disables_doublequote(tmp_path, monkeypatch):
    class IncorrectlySniffedDialect(csv.excel):
        doublequote = False

    csv_path = tmp_path / "optic_exp_eyetests.csv"
    with csv_path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=["code", "anam_remarks", "anam_medicine"])
        writer.writeheader()
        writer.writerow(
            {
                "code": "1",
                "anam_remarks": 'First "quoted", second sentence',
                "anam_medicine": "medicine",
            }
        )

    monkeypatch.setattr(
        "backend.migration.pipeline.common._detect_csv_encoding_and_dialect",
        lambda _path: ("utf-8", IncorrectlySniffedDialect),
    )

    rows = migration.read_csv(str(tmp_path), "optic_exp_eyetests.csv")

    assert rows == [
        {
            "code": "1",
            "anam_remarks": 'First "quoted", second sentence',
            "anam_medicine": "medicine",
        }
    ]


def test_build_exam_data_uses_current_keys():
    row = {
        "or_right_sph": "'-0150'",
        "or_left_sph": "'-0100'",
        "or_right_cyl": "'-0050'",
        "or_left_cyl": "'-0025'",
        "or_right_ax": "174",
        "or_left_ax": "12",
        "ob_right_se": "+0525",
        "ob_left_se": "-0050",
        "bino_ct_fv_exo_p": "4",
        "bio_r_lach": "stable",
    }

    exam_data = migration.build_exam_data_from_eye_tests(row, None)

    assert "old-refraction-old-refraction-1-legacy" in exam_data
    assert exam_data["old-refraction-old-refraction-1-legacy"]["card_id"] == "old-refraction-1"
    assert "cover-test-v2-cover-test-v2-1" in exam_data
    assert exam_data["cover-test-v2-cover-test-v2-1"]["cc_far_horizontal_prism"] == 4.0
    assert exam_data["cover-test-v2-cover-test-v2-1"]["cc_far_horizontal_deviation"] == "Exophoria"
    assert not any(
        key.startswith("cover-test-") and not key.startswith("cover-test-v2")
        for key in exam_data
    )
    assert "sensation-vision-stability-sensation-vision-stability-1" not in exam_data
    assert exam_data["objective-objective-1"]["r_se"] == 5.25
    assert exam_data["objective-objective-1"]["l_se"] == -0.5


def test_migrate_optical_exams_includes_expanded_only_rows(tmp_path):
    with (tmp_path / "optic_eye_tests.csv").open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=["code", "account_code", "branch_code", "test_date", "test_reason"])
        writer.writeheader()
        writer.writerow({"code": "1", "account_code": "101", "branch_code": "A", "test_date": "2020-01-01", "test_reason": "Legacy"})

    with (tmp_path / "optic_exp_eyetests.csv").open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(
            handle,
            fieldnames=["code", "account_code", "branch_code", "test_date", "test_reason", "sub_r_sph"],
        )
        writer.writeheader()
        writer.writerow({"code": "1", "account_code": "101", "branch_code": "A", "test_date": "2020-01-01", "sub_r_sph": "+0100"})
        writer.writerow({"code": "2", "account_code": "101", "branch_code": "A", "test_date": "2021-02-03", "test_reason": "Expanded", "sub_r_sph": "+0200"})

    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    with SessionLocal() as db:
        company = Company(name="A", owner_full_name="Owner A")
        db.add(company)
        db.flush()
        clinic = Clinic(company_id=company.id, name="Selected", unique_id="selected")
        db.add(clinic)
        db.flush()
        user = User(company_id=company.id, clinic_id=clinic.id, username="admin", role_level=5)
        client = Client(id=101, company_id=company.id, clinic_id=clinic.id, first_name="Test")
        db.add_all([user, client])
        db.commit()

        migration.migrate_optical_exams(
            db,
            str(tmp_path),
            {"101": client.id},
            {"A": clinic.id},
            user.id,
        )

        exams = db.query(OpticalExam).order_by(OpticalExam.exam_date).all()
        assert len(exams) == 2
        assert exams[1].test_name == "Expanded"
        assert str(exams[1].exam_date) == "2021-02-03"
        instance = db.query(ExamLayoutInstance).filter_by(exam_id=exams[1].id).one()
        assert instance.exam_data["subjective-subjective-1"]["r_sph"] == 2.0


def test_migrate_optical_exams_resume_skips_rows_already_linked_to_same_job(tmp_path):
    for filename, fields in (
        ("optic_eye_tests.csv", ["code", "account_code", "branch_code", "test_date"]),
        ("optic_exp_eyetests.csv", ["code", "account_code"]),
        ("optic_device_data.csv", ["code", "account_code"]),
        ("optic_contact_fit.csv", ["code", "account_code", "branch_code", "fit_date"]),
    ):
        with (tmp_path / filename).open("w", newline="", encoding="utf-8") as handle:
            writer = csv.DictWriter(handle, fieldnames=fields)
            writer.writeheader()
            if filename == "optic_eye_tests.csv":
                writer.writerow({"code": "1", "account_code": "101", "branch_code": "A", "test_date": "2020-01-01"})
            if filename == "optic_contact_fit.csv":
                writer.writerow({"code": "fit-1", "account_code": "101", "branch_code": "A", "fit_date": "2021-01-01"})

    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        company = Company(name="A", owner_full_name="Owner A")
        db.add(company); db.flush()
        clinic = Clinic(company_id=company.id, name="Selected", unique_id="selected")
        db.add(clinic); db.flush()
        user = User(company_id=company.id, clinic_id=clinic.id, username="admin", role_level=5)
        client = Client(id=101, company_id=company.id, clinic_id=clinic.id, first_name="Test")
        db.add_all([user, client]); db.commit()
        trace_context = {"source_system": "softoptic", "company_id": company.id, "migration_job_id": "job-1"}

        for _ in range(2):
            migration.migrate_optical_exams(
                db, str(tmp_path), {"101": client.id}, {"A": clinic.id}, user.id, trace_context,
            )

        assert db.query(OpticalExam).count() == 2
        assert db.query(ExamLayoutInstance).count() == 2


def test_contact_fit_creates_separate_exam_with_exact_cards(tmp_path):
    for filename, fields in (
        ("optic_eye_tests.csv", ["code", "account_code"]),
        ("optic_exp_eyetests.csv", ["code", "account_code"]),
        ("optic_device_data.csv", ["code", "account_code"]),
    ):
        with (tmp_path / filename).open("w", newline="", encoding="utf-8") as handle:
            csv.DictWriter(handle, fieldnames=fields).writeheader()
    contact_fields = [
        "code", "account_code", "branch_code", "fit_date", "obs_right_feeling", "obs_left_sight",
        "old_right_type", "old_right_sph", "obj_right_sph", "or_right_sph", "fit_remark",
        "obs_remarks", "fit_remarks", "bino_mr_h_with", "bino_mr_h_addw", "bino_st_fly",
        "bino_st_cir_9", "bino_st_cir_3", "bino_ct_fv_exo_p", "bino_rg_selection",
    ]
    with (tmp_path / "optic_contact_fit.csv").open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=contact_fields)
        writer.writeheader()
        writer.writerow({
            "code": "fit-1", "account_code": "101", "branch_code": "A", "fit_date": "2022-03-04",
            "obs_right_feeling": "good", "obs_left_sight": "clear", "old_right_type": "soft",
            "old_right_sph": "-0125", "obj_right_sph": "-0100", "or_right_sph": "-0050",
            "fit_remark": "fit", "obs_remarks": "observation", "fit_remarks": "follow up",
            "bino_mr_h_with": "2", "bino_mr_h_addw": "EXO", "bino_st_fly": "1",
            "bino_st_cir_9": "4", "bino_st_cir_3": "1", "bino_ct_fv_exo_p": "9",
            "bino_rg_selection": "1",
        })

    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        company = Company(name="A", owner_full_name="Owner A")
        db.add(company); db.flush()
        clinic = Clinic(company_id=company.id, name="Selected", unique_id="selected")
        db.add(clinic); db.flush()
        user = User(company_id=company.id, clinic_id=clinic.id, username="admin", role_level=5)
        client = Client(id=101, company_id=company.id, clinic_id=clinic.id, first_name="Test")
        db.add_all([user, client]); db.commit()
        migration.migrate_optical_exams(db, str(tmp_path), {"101": 101}, {"A": clinic.id}, user.id)
        exam = db.query(OpticalExam).one()
        assert exam.type == "contact_fit"
        assert str(exam.exam_date) == "2022-03-04"
        data = db.query(ExamLayoutInstance).filter_by(exam_id=exam.id).one().exam_data
        assert data["sensation-vision-stability"]["r_sensation"] == "good"
        assert data["old-contact-lenses"]["r_sph"] == -1.25
        assert data["objective"]["r_sph"] == -1.0
        assert data["over-refraction"]["r_sph"] == -0.5
        assert data["maddox-rod"]["with_horizontal_direction"] == "EXO"
        assert data["stereo-test"]["circle_3_score"] == 1
        assert data["softoptic-cover-test-softoptic-cover-test-bino"]["fv_exo_phoria"] == 9.0
        assert "cover-test" not in data and "rg" not in data
        assert data["softoptic-details-fitting"]["remark"] == "fit"
        assert data["softoptic-details-fitting"]["fit_notes"] == "follow up"
        assert data["softoptic-details-observation"]["remark"] == "observation"
        assert exam.test_name == "התאמת עדשות מגע"


def test_addition_j_values_are_normalized():
    exam_data = migration.build_exam_data_from_eye_tests(
        {
            "add_right_j": "2",
            "add_left_j": "j10",
        },
        None,
    )

    addition = exam_data["addition-addition-1"]
    assert addition["r_j"] == "J2"
    assert addition["l_j"] == "J10"
    assert migration.normalize_j_value("22") == "J22"


def test_lossless_optical_values_fcc_va_base_and_pd_mapping():
    exam_data = migration.build_exam_data_from_eye_tests(
        {},
        {
            "sub_r_sph": "Ambli", "sub_r_va": "6/12+2", "sub_r_baseh": "BI",
            "sub_b_pd": "62", "add_right_fcc": "0111",
            "sub_f_r_far_pd": "31", "sub_f_r_near_pd": "29",
            "sub_f_b_far_pd": "62", "sub_f_b_near_pd": "58",
            "sub_r_add_at": "0125",
        },
    )
    subjective = exam_data["subjective-subjective-1"]
    assert subjective["r_sph"] == "Ambli"
    assert subjective["r_va"] == "6/12+2"
    assert subjective["r_base"] == "IN"
    assert subjective["comb_pd_far"] == 62
    assert subjective["comb_pd_close"] is None
    assert exam_data["addition-addition-1"]["r_fcc"] == 1.11
    final = exam_data["final-prescription-final-prescription-1"]
    assert final["r_pd_far"] == 29
    assert final["r_pd_close"] == 31
    assert final["comb_pd_close"] == 62
    compact = exam_data["compact-prescription-compact-prescription-1"]
    assert compact["r_ad"] == 1.25
    assert compact["r_pd"] == 29
    subjective_final = exam_data["final-subjective-final-subjective-1"]
    assert subjective_final["r_pd_far"] == 29
    assert subjective_final["r_pd_close"] == 31


def test_maddox_stereo_and_ambiguous_binocular_mappings():
    data = migration.build_exam_data_from_eye_tests({}, {
        "bino_mr_h_with": "2", "bino_mr_h_addw": "EXO",
        "bino_mt_v_with": "4", "bino_mr_v_addw": "R/L",
        "bino_mr_h_no": "3", "bino_mr_h_addn": "ESO",
        "bino_mr_v_no": "5", "bino_mr_v_addn": "L/R",
        "bino_st_fly": "1", "bino_st_cir_9": "4", "bino_st_cir_3": "1",
        "bino_ct_fv_exo_p": "9", "bino_rg_selection": "1",
    })
    maddox = data["maddox-rod-maddox-rod-1"]
    assert maddox["schema_version"] == 2
    assert maddox["with_horizontal_prism"] == 2
    assert maddox["with_vertical_direction"] == "R/L"
    assert maddox["with_horizontal_direction"] == "EXO"
    stereo = data["stereo-test-stereo-test-1"]
    assert stereo["fly_result"] is True
    assert stereo["circle_9_score"] == 4
    assert stereo["circle_3_score"] == 1
    cover = data["cover-test-v2-cover-test-v2-1"]
    assert cover["cc_far_horizontal_prism"] == 9.0
    assert cover["cc_far_horizontal_deviation"] == "Exophoria"
    assert "cc_near_horizontal_prism" not in cover
    assert "sc_far_horizontal_prism" not in cover
    assert "cover-test" not in data
    assert "rg" not in data


def test_cover_test_v2_maps_far_and_near_horizontal_cc_only():
    data = migration.build_exam_data_from_eye_tests({}, {
        "bino_ct_selection": "EXO",
        "bino_ct_hp_type": "Phoria",
        "bino_ct_fv_exo_p": "4",
        "bino_ct_nv_exo_p": "8",
    })
    cover = data["cover-test-v2-cover-test-v2-1"]
    assert cover["cc_far_horizontal_prism"] == 4.0
    assert cover["cc_far_horizontal_deviation"] == "Exophoria"
    assert cover["cc_near_horizontal_prism"] == 8.0
    assert cover["cc_near_horizontal_deviation"] == "Exophoria"
    assert "sc_far_horizontal_prism" not in cover
    assert "cc_far_vertical_prism" not in cover


def test_cover_test_v2_prefers_selection_when_both_prisms_present():
    data = migration.build_exam_data_from_eye_tests({}, {
        "bino_ct_selection": "ESO",
        "bino_ct_hp_type": "Tropia",
        "bino_ct_fv_exo_p": "4",
        "bino_ct_fv_eso_p": "2",
    })
    cover = data["cover-test-v2-cover-test-v2-1"]
    assert cover["cc_far_horizontal_prism"] == 2.0
    assert cover["cc_far_horizontal_deviation"] == "Esotropia"


def test_cover_test_v2_skips_hyper_only_selection():
    data = migration.build_exam_data_from_eye_tests({}, {
        "bino_ct_selection": "Hyper",
        "bino_ct_ht_type": "Phoria",
    })
    assert "cover-test-v2-cover-test-v2-1" not in data


def test_softoptic_cover_test_and_maddox_grid_map_old1_slots():
    data = migration.build_exam_data_from_eye_tests({}, {
        "old1_ct_fv_exo_p": "1",
        "old1_ct_nv_exo_p": "2",
        "old1_ct_fv_eso_p": "2",
        "old1_ct_nv_eso_p": "3",
        "old1_ct_fv_exo_t_e": "R",
        "old1_ct_fv_exo_t_p": "34",
        "old1_ct_nv_exo_t_e": "L",
        "old1_ct_nv_exo_t_p": "78",
        "old1_ct_fv_eso_t_e": "L",
        "old1_ct_fv_eso_t_p": "44",
        "old1_ct_nv_eso_t_e": "R",
        "old1_ct_nv_eso_t_p": "88",
        "old1_ct_fv_hp_e": "R",
        "old1_ct_fv_hp_p": "55",
        "old1_ct_nv_hp_e": "L",
        "old1_ct_nv_hp_p": "98",
        "old1_ct_fv_ht_e": "L",
        "old1_ct_fv_ht_p": "67",
        "old1_ct_nv_ht_e": "R",
        "old1_ct_nv_ht_p": "99",
        "old1_mr_fv_exo_p": "3",
        "old1_mr_nv_exo_p": "4",
        "old1_mr_fv_eso_p": "4",
        "old1_mr_nv_eso_p": "5",
        "old1_mr_fv_exo_t_e": "R",
        "old1_mr_fv_exo_t_p": "23",
        "old1_mr_nv_exo_t_e": "R",
        "old1_mr_nv_exo_t_p": "4",
        "old1_mr_fv_eso_t_e": "L",
        "old1_mr_fv_eso_t_p": "34",
        "old1_mr_nv_eso_t_e": "L",
        "old1_mr_nv_eso_t_p": "50",
        "old1_mr_fv_hp_e": "L",
        "old1_mr_fv_hp_p": "45",
        "old1_mr_nv_hp_e": "R",
        "old1_mr_nv_hp_p": "60",
        "old2_ct_fv_exo_p": "9",
    })
    cover = data["softoptic-cover-test-softoptic-cover-test-1"]
    assert cover["fv_exo_phoria"] == 1.0
    assert cover["nv_exo_phoria"] == 2.0
    assert cover["fv_exo_tropia_eye"] == "R"
    assert cover["fv_exo_tropia"] == 34.0
    assert cover["nv_hyper_tropia_eye"] == "R"
    assert cover["nv_hyper_tropia"] == 99.0
    assert "softoptic-cover-test" not in data
    cover_two = data["softoptic-cover-test-softoptic-cover-test-2"]
    assert cover_two["fv_exo_phoria"] == 9.0
    maddox = data["softoptic-maddox-grid-softoptic-maddox-grid-1"]
    assert maddox["fv_exo_phoria"] == 3.0
    assert maddox["nv_eso_tropia"] == 50.0
    assert maddox["fv_hyper_phoria_eye"] == "L"
    assert maddox["nv_hyper_phoria"] == 60.0
    assert "fv_hyper_tropia" not in maddox
    layout = migration.build_default_migrated_layout_data()
    assert "softoptic-cover-test" not in layout
    assert "softoptic-maddox-grid" not in layout


def test_rg_balance_and_maddox_wing_mappings():
    data = migration.build_exam_data_from_eye_tests({}, {
        "sub_r_green": "23232",
        "sub_r_equal": "32323",
        "sub_r_red": "34545",
        "sub_l_green": "44545",
        "sub_l_equal": "67676",
        "sub_l_red": "76767",
        "bino_mw_exo": "2",
        "bino_mw_eso": "3",
        "bino_mw_hp_p": "4",
        "bino_mw_hp_e": "R",
        "bino_mw_nv": "1",
    })
    rg_balance = data["rg-balance-rg-balance-1"]
    assert rg_balance["r_green"] == 232.32
    assert rg_balance["r_equal"] == 323.23
    assert rg_balance["r_red"] == 345.45
    assert rg_balance["l_green"] == 445.45
    assert rg_balance["l_equal"] == 676.76
    assert rg_balance["l_red"] == 767.67
    wing = data["maddox-wing-maddox-wing-1"]
    assert wing["exo_phoria"] == 2
    assert wing["eso_phoria"] == 3
    assert wing["hyper_phoria"] == 4
    assert wing["hyper_eye"] == "R"
    assert wing["near_vision"] is True
    assert "rg" not in data


def test_maddox_directions_expand_truncated_softoptic_codes():
    data = migration.build_exam_data_from_eye_tests({}, {
        "bino_mr_h_addw": "X",
        "bino_mr_v_addw": "R",
        "bino_mr_h_addn": "E",
        "bino_mr_v_addn": "L",
        "bino_mr_v_with": "4",
    })
    maddox = data["maddox-rod-maddox-rod-1"]
    assert maddox["with_horizontal_direction"] == "EXO"
    assert maddox["with_vertical_direction"] == "R/L"
    assert maddox["without_horizontal_direction"] == "ESO"
    assert maddox["without_vertical_direction"] == "L/R"
    assert maddox["with_vertical_prism"] == 4


def test_old_refraction_tabs_use_legacy_type_not_source_or_lens():
    data = migration.build_exam_data_from_eye_tests({}, {
        "old1_type": "מרחק", "old1_source": "source", "old1_lens": "lens", "old1_r_sph": "0100",
        "old2_type": "למחשב", "old2_l_sph": "0200",
    })
    first = data["old-refraction-old-refraction-1-1"]
    second = data["old-refraction-old-refraction-1-2"]
    assert first["r_glasses_type"] == "רחוק"
    assert first["legacy_glasses_type"] == "מרחק"
    assert second["l_glasses_type"] == "קרוב"


def test_old_refraction_tabs_use_extension_only_for_extension_fields():
    regular = migration.build_old_refraction_tabs({
        "old1_type": "מרחק", "old1_r_sph": "0100", "old1_r_prish": "2",
    })
    assert "old-refraction-old-refraction-1-1" in regular
    assert not any(key.startswith("old-refraction-extension-") for key in regular)

    extended = migration.build_old_refraction_tabs({
        "old1_type": "קרוב", "old1_r_sph": "0100", "old1_r_prish": "2",
        "old1_r_prisv": "3", "old1_r_basev": "UP", "old1_r_pd": "31",
    })
    key = "old-refraction-extension-old-refraction-extension-1-1"
    assert key in extended
    assert not any(
        item.startswith("old-refraction-old-refraction-1-")
        for item in extended
    )
    assert extended[key]["r_pr_h"] == 2.0
    assert extended[key]["r_pr_v"] == 3.0
    assert extended[key]["r_base_v"] == "UP"
    assert extended[key]["r_pd_far"] == 31.0
    assert extended["__ui"]["tabsByCard"]["old-refraction-extension:old-refraction-extension-1"] == [
        {"id": "1", "index": 0, "type": "קרוב"},
    ]


def test_keratometer_sources_detect_mm_and_diopters():
    assert migration.build_keratometer({"cr_rv_right": "45", "cr_rh_right": "7.5"}) == {
        "r_k1": 7.5, "l_k1": None, "r_k2": 7.5, "l_k2": None, "r_axis": None, "l_axis": None,
    }
    full = migration.build_exam_data_from_eye_tests({}, {
        "obj_k_r_dpt1": "7.5", "obj_k_r_dpt2": "45",
        "obj_k_l_mm1": "7.8", "obj_k_l_mm2": "43.27",
    })["keratometer-full"]
    assert full["r_dpt_k1"] == 7.5
    assert full["r_dpt_k2"] == 45
    assert full["l_mm_k1"] == 7.8
    assert full["l_mm_k2"] == 43.27


def test_keratometer_keeps_softoptic_mm_and_diopters_as_entered():
    compact = migration.build_exam_data_from_eye_tests({}, {
        "obj_k_r_dpt1": "45.61", "obj_k_r_mm1": "7.39",
        "obj_k_l_dpt1": "44.41",
    })["keratometer"]
    # 337.5 / 45.61 would be 7.40; the recorded mm reading wins, and the diopters stay as entered.
    assert compact["r_k1"] == 7.39
    assert compact["r_k1_d"] == 45.61
    # A diopter-only reading still gets its mm value, with the original diopters kept beside it.
    assert compact["l_k1"] == 7.6
    assert compact["l_k1_d"] == 44.41


def test_softoptic_subjective_keeps_j_and_pinhole():
    subjective = migration.build_exam_data_from_eye_tests({}, {
        "sub_r_va": "45", "sub_r_j": "4", "sub_l_j": "5", "sub_r_ph": "99", "sub_l_ph": "99",
    })["subjective"]
    assert subjective["r_j"] == migration.normalize_j_value("4")
    assert subjective["l_j"] == migration.normalize_j_value("5")
    assert subjective["r_ph"] == "99"


def test_softoptic_bino_tab_components():
    data = migration.build_exam_data_from_eye_tests({}, {
        "bino_ct_fv_exo_p": "1", "bino_ct_nv_exo_p": "2", "bino_ct_fv_hp_e": "L", "bino_ct_fv_hp_p": "5",
        "bino_ct_nv_ht_e": "R", "bino_ct_nv_ht_p": "7",
        "bino_ocular": "full", "bino_acc_r": "21", "bino_acc_l": "222", "bino_cnp_cm": "1", "bino_cnp_eye": "R",
        "bino_rg_selection": "D", "bino_rg_prish": "2.00", "bino_rg_baseh": "In", "bino_rg_prisv": "3.00", "bino_rg_basev": "UPR",
    })
    grid = data["softoptic-cover-test-softoptic-cover-test-bino"]
    assert grid["card_instance_id"] == "softoptic-cover-test-bino"
    assert (grid["fv_exo_phoria"], grid["nv_exo_phoria"]) == (1.0, 2.0)
    assert (grid["fv_hyper_phoria_eye"], grid["fv_hyper_phoria"]) == ("L", 5.0)
    assert (grid["nv_hyper_tropia_eye"], grid["nv_hyper_tropia"]) == ("R", 7.0)
    ocular = data["softoptic-ocular-mot"]
    assert (ocular["ocular_motility"], ocular["acc_r"], ocular["acc_l"], ocular["cnp_cm"], ocular["cnp_eye"]) == ("full", 21.0, 222.0, 1.0, "R")
    rg = data["softoptic-rg"]
    assert (rg["rg_status"], rg["pr_h"], rg["base_h"], rg["pr_v"], rg["base_v"]) == ("diplopia", 2.0, "In", 3.0, "UPR")


def test_softoptic_rg_default_selection_is_not_imported():
    # "1" is OpticSoft's unselected default; it must not become a status.
    assert "softoptic-rg" not in migration.build_exam_data_from_eye_tests({}, {"bino_rg_selection": "1"})
    rg = migration.build_exam_data_from_eye_tests({}, {"bino_rg_selection": "S", "bino_rg_supp_eye": "L"})["softoptic-rg"]
    assert (rg["rg_status"], rg["suppressed_eye"]) == ("suppression", "L")


def test_keratometer_full_preserves_out_of_range_values():
    full = migration.build_exam_data_from_eye_tests({}, {
        "obj_k_r_mm1": "23",
        "obj_k_r_mm2": "56",
        "obj_k_r_mer1": "67",
        "obj_k_r_mer2": "157",
        "obj_k_l_mm1": "24",
        "obj_k_l_mm2": "57",
        "obj_k_l_mer1": "68",
        "obj_k_l_mer2": "158",
        "obj_k_r_dis": "0",
    })["keratometer-full"]
    assert full["r_mm_k1"] == 23.0
    assert full["r_mm_k2"] == 56.0
    assert full["r_mer_k1"] == 67.0
    assert full["r_astig"] is False
    compact = migration.build_exam_data_from_eye_tests({}, {
        "obj_k_r_mm1": "23",
        "obj_k_r_mm2": "56",
        "obj_k_r_mer1": "67",
        "obj_k_l_mm1": "24",
        "obj_k_l_mm2": "57",
        "obj_k_l_mer1": "68",
    })["keratometer"]
    assert compact["r_k1"] == 23.0
    assert compact["r_k2"] == 56.0
    assert compact["r_axis"] == 67


def test_referrer_resolves_latest_active_full_hierarchy(tmp_path):
    fixtures = {
        "optic_tv_incoming_source_a.csv": (["code", "source_name"], [["1", "Doctor"]]),
        "optic_tv_incoming_source_b.csv": (["code", "source_name", "level_a"], [["2", "Clinic", "1"]]),
        "optic_tv_incoming_source_c.csv": (["code", "source_name", "level_a", "level_b"], [["3", "Campaign", "1", "2"]]),
        "account_incoming_source.csv": (
            ["code", "account_code", "source_date", "level_a", "level_b", "level_c", "source_remark", "is_active"],
            [["1", "101", "2020-01-01", "1", "2", "3", "old", "1"], ["2", "101", "2021-01-01", "1", "2", "3", "friend", "1"]],
        ),
    }
    for filename, (fields, rows) in fixtures.items():
        with (tmp_path / filename).open("w", newline="", encoding="utf-8") as handle:
            writer = csv.writer(handle); writer.writerow(fields); writer.writerows(rows)
    assert migration.load_incoming_source_referrers(str(tmp_path))["101"] == "Doctor / Clinic / Campaign — friend"


def test_default_layout_contains_expected_cards():
    layout = json.loads(migration.build_default_migrated_layout_data())
    assert layout["version"] == 2
    assert layout["grid"]["columns"] == 24
    card_ids = [item["id"] for item in layout["items"]]
    assert "old-refraction-1" in card_ids
    assert "sensation-vision-stability-1" in card_ids
    widths = {item["id"]: item["w"] for item in layout["items"]}
    assert widths["keratometer-1"] == 6
    assert widths["maddox-rod-1"] == 11
    assert widths["maddox-wing-1"] == 6
    assert widths["rg-balance-1"] == 8
    assert widths["retinoscop-1"] == 11
    contact_fit_layout = json.loads(migration.build_contact_fit_layout_data())
    assert next(item["w"] for item in contact_fit_layout["items"] if item["id"] == "maddox-rod-1") == 10
    assert next(item["w"] for item in contact_fit_layout["items"] if item["id"] == "maddox-wing-1") == 8


def test_write_legacy_blob_file_persists_content(tmp_path, monkeypatch):
    monkeypatch.setattr("backend.migration.pipeline.common.MIGRATED_FILES_DIR", str(tmp_path))
    path, size, mime_type, saved_name = migration.write_legacy_blob_file(
        "abc123",
        "report.pdf",
        "0x255044462d312e340a",
    )

    assert path is not None
    assert size == 9
    assert mime_type == "application/pdf"
    assert saved_name == "report.pdf"
    assert (tmp_path / "abc123.pdf").read_bytes() == bytes.fromhex("255044462d312e340a")


def test_migrate_lookups_imports_into_selected_clinic(tmp_path):
    csv_path = tmp_path / "optic_tv_lens_color.csv"
    with csv_path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=["name"])
        writer.writeheader()
        writer.writerow({"name": "Blue"})

    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    with SessionLocal() as db:
        company = Company(name="A", owner_full_name="Owner A")
        db.add(company)
        db.flush()
        selected = Clinic(company_id=company.id, name="Selected", unique_id="selected")
        other = Clinic(company_id=company.id, name="Other", unique_id="other")
        db.add_all([selected, other])
        db.commit()

        migration.migrate_lookups(db, str(tmp_path), [selected.id])

        assert db.query(LookupColor).filter_by(clinic_id=selected.id, name="Blue").count() == 1
        assert db.query(LookupColor).filter_by(clinic_id=other.id, name="Blue").count() == 0


def test_regular_order_keeps_opticsoft_glasses_type_and_lab_note_in_their_fields(tmp_path):
    with (tmp_path / "optic_glasses_presc.csv").open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=["code", "account_code", "branch_code", "presc_date", "glasses_function", "presc_remark", "order_remarks"])
        writer.writeheader()
        writer.writerow({"code": "1", "account_code": "101", "branch_code": "A", "presc_date": "2026-06-01", "glasses_function": "קריאה", "presc_remark": "לחצי שנה\\x0d\\x0a640", "order_remarks": ""})
        writer.writerow({"code": "2", "account_code": "101", "branch_code": "A", "presc_date": "2026-06-02", "glasses_function": "שמש", "presc_remark": "", "order_remarks": "הערה"})

    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    with SessionLocal() as db:
        company = Company(name="A", owner_full_name="Owner A")
        db.add(company)
        db.flush()
        clinic = Clinic(company_id=company.id, name="A", unique_id="a")
        db.add(clinic)
        db.flush()
        user = User(company_id=company.id, clinic_id=clinic.id, username="admin", role_level=4, is_active=True)
        client = Client(company_id=company.id, clinic_id=clinic.id, first_name="A")
        db.add_all([user, client])
        db.commit()

        migration.migrate_regular_orders(db, str(tmp_path), {"101": client.id}, {"A": clinic.id}, user.id)

        reading, sun = [order.order_data for order in db.query(Order).order_by(Order.order_date)]
        assert reading["final-prescription"]["add_type"] == "read"
        # The lab note goes to the lab note field only, with its line break.
        assert reading["details"]["lens_order_notes"] == "לחצי שנה\n640"
        assert reading["details"]["notes"] is None
        # Sun glasses have no glasses type; the tab keeps OpticSoft's name.
        assert "add_type" not in sun.get("final-prescription", {})
        assert sun["lens_frame_tabs"][0]["type"] == "שמש"
        assert sun["details"]["notes"] == "הערה"


@pytest.mark.parametrize("configured_frame_lists", [False, True])
def test_migrate_lookups_keeps_lens_frame_and_contact_lens_colors_apart(tmp_path, configured_frame_lists):
    for filename, name in (("optic_tv_lens_color.csv", "Brown 80%"), ("optic_tv_contact_color.csv", "Aqua")):
        with (tmp_path / filename).open("w", newline="", encoding="utf-8") as handle:
            writer = csv.DictWriter(handle, fieldnames=["name"])
            writer.writeheader()
            writer.writerow({"name": name})
    _write_csv(tmp_path / "optic_glasses_presc.csv", [
        {"code": str(index), "frame_color": "Matte black", "frame_supplier": "Order brand"}
        for index in range(1, 11)
    ])
    if configured_frame_lists:
        _write_csv(tmp_path / "optic_tv_frame_supplier.csv", [{"name": "Configured brand"}])
        _write_csv(tmp_path / "optic_tv_frame_color.csv", [{"name": "Configured color"}])

    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    with SessionLocal() as db:
        company = Company(name="A", owner_full_name="Owner A")
        db.add(company)
        db.flush()
        clinic = Clinic(company_id=company.id, name="A", unique_id="a")
        db.add(clinic)
        db.commit()

        migration.migrate_lookups(db, str(tmp_path), [clinic.id])

        names = lambda model: [name for (name,) in db.query(model.name).filter_by(clinic_id=clinic.id)]
        assert names(LookupColor) == ["Brown 80%"]
        assert names(LookupContactLensColor) == ["Aqua"]
        assert names(LookupFrameColor) == ["Configured color" if configured_frame_lists else "Matte black"]
        assert names(LookupManufacturer) == ["Configured brand" if configured_frame_lists else "Order brand"]


def test_migrate_lookups_puts_contact_lens_models_in_the_contact_lens_model_list(tmp_path):
    with (tmp_path / "optic_tv_contact_model.csv").open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=["name"])
        writer.writeheader()
        writer.writerow({"name": "Acuvue Oasys"})

    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    with SessionLocal() as db:
        company = Company(name="A", owner_full_name="Owner A")
        db.add(company)
        db.flush()
        clinic = Clinic(company_id=company.id, name="A", unique_id="a")
        db.add(clinic)
        db.commit()

        migration.migrate_lookups(db, str(tmp_path), [clinic.id])

        assert [name for (name,) in db.query(LookupContactLensModel.name).filter_by(clinic_id=clinic.id)] == ["Acuvue Oasys"]


def test_lens_check_reads_bc_with_opticsoft_implied_point(tmp_path):
    with (tmp_path / "optic_contact_lens_chk.csv").open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=["account_code", "contact_presc_code", "tested_eye", "lens_bc_1", "lens_bc_2"])
        writer.writeheader()
        writer.writerow({"account_code": "101", "contact_presc_code": "7", "tested_eye": "R", "lens_bc_1": "84", "lens_bc_2": ""})
        writer.writerow({"account_code": "101", "contact_presc_code": "7", "tested_eye": "L", "lens_bc_1": "765", "lens_bc_2": ""})

    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    with SessionLocal() as db:
        company = Company(name="A", owner_full_name="Owner A")
        db.add(company)
        db.flush()
        clinic = Clinic(company_id=company.id, name="A", unique_id="a")
        db.add(clinic)
        db.flush()
        client = Client(company_id=company.id, clinic_id=clinic.id, first_name="A")
        db.add(client)
        db.flush()
        order = ContactLensOrder(client_id=client.id, company_id=company.id, clinic_id=clinic.id, order_data={})
        db.add(order)
        db.commit()

        migration.enrich_from_contact_lens_chk(db, str(tmp_path), {"101": client.id}, {"7": order.id})

        exam = db.get(ContactLensOrder, order.id).order_data["contact-lens-exam"]
        assert (exam["r_bc"], exam["l_bc"]) == (8.4, 7.65)


def test_migrate_lookups_puts_contact_lens_suppliers_with_the_suppliers(tmp_path):
    for filename, name in (("optic_tv_contact_manuf.csv", "Bausch"), ("optic_tv_lens_supplier.csv", "Shamir")):
        with (tmp_path / filename).open("w", newline="", encoding="utf-8") as handle:
            writer = csv.DictWriter(handle, fieldnames=["name"])
            writer.writeheader()
            writer.writerow({"name": name})

    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    with SessionLocal() as db:
        company = Company(name="A", owner_full_name="Owner A")
        db.add(company)
        db.flush()
        clinic = Clinic(company_id=company.id, name="A", unique_id="a")
        db.add(clinic)
        db.commit()

        migration.migrate_lookups(db, str(tmp_path), [clinic.id])

        # Contact lens suppliers get their own list, apart from the glasses lens suppliers and the frame brands.
        assert [name for (name,) in db.query(LookupContactLensSupplier.name).filter_by(clinic_id=clinic.id)] == ["Bausch"]
        assert [name for (name,) in db.query(LookupSupplier.name).filter_by(clinic_id=clinic.id)] == ["Shamir"]
        assert db.query(LookupManufacturer).filter_by(clinic_id=clinic.id, name="Bausch").count() == 0


def test_migrate_medical_logs_skips_empty_memos_and_uses_note_text(tmp_path):
    csv_path = tmp_path / "account_memos.csv"
    with csv_path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(
            handle,
            fieldnames=[
                "account_code",
                "branch_code",
                "memo_date",
                "memo_type",
                "memo_reason",
                "memo_remark",
            ],
        )
        writer.writeheader()
        writer.writerow(
            {
                "account_code": "101",
                "branch_code": "A",
                "memo_date": "2026-06-01",
                "memo_type": "'בדיקת ראיה'",
                "memo_reason": "''",
                "memo_remark": "'Patient note'",
            }
        )
        writer.writerow(
            {
                "account_code": "101",
                "branch_code": "A",
                "memo_date": "2026-06-02",
                "memo_type": "'בדיקת ראיה'",
                "memo_reason": "'Follow up'",
                "memo_remark": "''",
            }
        )
        writer.writerow(
            {
                "account_code": "101",
                "branch_code": "A",
                "memo_date": "2026-06-03",
                "memo_type": "'בדיקת ראיה'",
                "memo_reason": "''",
                "memo_remark": "''",
            }
        )

    chart_csv_path = tmp_path / "account_chart.csv"
    with chart_csv_path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(
            handle,
            fieldnames=[
                "account_code",
                "account_type",
                "chart_text",
                "is_active",
                "last_action",
            ],
        )
        writer.writeheader()
        writer.writerow(
            {
                "account_code": "101",
                "account_type": "CUST",
                "chart_text": "15/06/2026 גילין\\x0d\\x0a\\x0d\\x0a25/06/2026  גךחןם 2\\x0d\\x0a",
                "is_active": "1",
                "last_action": "2026-06-15 15:19:17.357",
            }
        )

    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    with SessionLocal() as db:
        company = Company(name="A", owner_full_name="Owner A")
        db.add(company)
        db.flush()
        clinic = Clinic(company_id=company.id, name="Selected", unique_id="selected")
        db.add(clinic)
        db.flush()
        user = User(company_id=company.id, clinic_id=clinic.id, username="admin", role_level=4, is_active=True)
        client = Client(company_id=company.id, clinic_id=clinic.id, first_name="A")
        db.add_all([user, client])
        db.commit()

        migration.migrate_medical_logs(
            db,
            str(tmp_path),
            {"101": client.id},
            {None: clinic.id, "": clinic.id, "A": clinic.id},
            user.id,
        )

        logs = db.query(MedicalLog).order_by(MedicalLog.log_date).all()
        assert [(log.log_date.isoformat() if log.log_date else None, log.log) for log in logs] == [
            ("2026-06-01", "Patient note"),
            ("2026-06-02", "Follow up"),
            ("2026-06-15", "גילין"),
            ("2026-06-25", "גךחןם 2"),
        ]


def test_resolve_existing_clinic_accepts_unique_id():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    with SessionLocal() as db:
        company = Company(name="A", owner_full_name="Owner A")
        db.add(company)
        db.flush()
        clinic = Clinic(
            company_id=company.id,
            name="Selected",
            unique_id="fec7a931df1047a7b75f0bf32b0c02c6",
        )
        db.add(clinic)
        db.commit()

        resolved = migration.resolve_existing_clinic(
            db,
            "fec7a931df1047a7b75f0bf32b0c02c6",
        )

        assert resolved.id == clinic.id


def test_resolve_migration_clinic_id_falls_back_to_target_clinic():
    branch_to_clinic = {None: 23, "": 23, "A": 23}

    assert migration.resolve_migration_clinic_id(branch_to_clinic, "A") == 23
    assert migration.resolve_migration_clinic_id(branch_to_clinic, None) == 23
    assert migration.resolve_migration_clinic_id(branch_to_clinic, "") == 23


def test_regular_order_migrates_lookup_lens_frame_billing_and_payments(tmp_path):
    with (tmp_path / "optic_tv_order_type.csv").open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=["code", "name"])
        writer.writeheader()
        writer.writerow({"code": "31", "name": "רגילה"})

    with (tmp_path / "optic_glasses_presc.csv").open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(
            handle,
            fieldnames=[
                "code",
                "account_code",
                "branch_code",
                "presc_date",
                "order_type",
                "lens_supplier",
                "lens_mater",
                "lens_color",
                "lens_coat",
                "frame_supply_by",
                "total_sum",
                "discount_sum",
                "advance_sum",
                "num_payments",
            ],
        )
        writer.writeheader()
        writer.writerow(
            {
                "code": "506",
                "account_code": "101",
                "branch_code": "A",
                "presc_date": "2026-06-01",
                "order_type": "31",
                "lens_supplier": "ספק",
                "lens_mater": "חומר",
                "lens_color": "צבע",
                "lens_coat": "ציפוי",
                "frame_supply_by": "0",
                "total_sum": "233.00",
                "discount_sum": "0.00",
                "advance_sum": "22.00",
                "num_payments": "0",
            }
        )

    with (tmp_path / "optic_presc_prices.csv").open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(
            handle,
            fieldnames=[
                "presc_code",
                "item_code",
                "code",
                "item_name",
                "item_price",
                "item_qty",
                "line_discount",
                "line_after_discount",
                "supplyby",
                "supplied",
            ],
        )
        writer.writeheader()
        writer.writerow(
            {
                "presc_code": "506",
                "item_code": "",
                "code": "6",
                "item_name": "תיאור",
                "item_price": "233.00",
                "item_qty": "1.0",
                "line_discount": "0.0000",
                "line_after_discount": "233.00",
                "supplyby": "0",
                "supplied": "1",
            }
        )

    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    with SessionLocal() as db:
        company = Company(name="A", owner_full_name="Owner A")
        db.add(company)
        db.flush()
        clinic = Clinic(company_id=company.id, name="Selected", unique_id="selected")
        db.add(clinic)
        db.flush()
        user = User(company_id=company.id, clinic_id=clinic.id, username="admin", role_level=4, is_active=True)
        client = Client(company_id=company.id, clinic_id=clinic.id, first_name="A")
        db.add_all([user, client])
        db.commit()

        migration.migrate_regular_orders(
            db,
            str(tmp_path),
            {"101": client.id},
            {None: clinic.id, "": clinic.id, "A": clinic.id},
            user.id,
        )

        order = db.query(Order).one()
        assert order.type == "רגילה"
        tab = order.order_data["lens_frame_tabs"][0]
        assert tab["lens"]["right_supplier"] == "ספק"
        assert tab["lens"]["left_supplier"] == "ספק"
        assert tab["lens"]["right_material"] == "חומר"
        assert tab["lens"]["left_color"] == "צבע"
        assert tab["lens"]["right_coating"] == "ציפוי"
        assert tab["frame"]["supplied_by"] == "חנות"

        billing = db.query(Billing).filter_by(order_id=order.id).one()
        assert billing.installment_count is None
        assert billing.prepayment_amount == 22.0
        assert db.query(BillingPayment).filter_by(billing_id=billing.id, amount=22.0).count() == 1
        line_item = db.query(OrderLineItem).filter_by(billings_id=billing.id).one()
        assert line_item.sku == "6"
        assert line_item.description == "תיאור"
        assert line_item.price == 233.0
        assert line_item.quantity == 1.0
        assert line_item.line_total == 233.0
        assert line_item.supplied is True


def _write_csv(path, rows):
    with path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)


def test_regular_order_resolves_opticsoft_fulfillment_codes(tmp_path):
    account = {"account_type": "", "account_code": "", "acc_name": "", "first_name": "", "last_name": "", "is_active": "1"}
    _write_csv(
        tmp_path / "account.csv",
        [
            {**account, "account_type": "SITE", "account_code": "1", "acc_name": "אופטיקה הראל-ירושלים"},
            {**account, "account_type": "WORK", "account_code": "2", "acc_name": "הראל שלומי"},
            {**account, "account_type": "WORK", "account_code": "363", "first_name": "יעל", "last_name": "אלבז"},
            {**account, "account_type": "WORK", "account_code": "9", "acc_name": "עובד לשעבר", "is_active": "0"},
            {**account, "account_type": "CUST", "account_code": "2", "acc_name": "לקוח"},
        ],
    )
    _write_csv(tmp_path / "optic_tv_order_status.csv", [{"code": "18", "name": "יש להזמין"}])
    _write_csv(
        tmp_path / "optic_glasses_presc.csv",
        [
            {
                "code": "164291",
                "account_code": "101",
                "branch_code": "1",
                "presc_date": "2026-07-29",
                "advisor_code": "2",
                "giver_code": "363",
                "tech_code": "77",
                "order_status": "18",
                "supply_branch": "1",
                "end_of_warranty": "2026-07-30",
                "frame_supplier": "GIPSY",
                "frame_manuf": "18 פייר מרקטינג",
                # OpticSoft's sample order: R Plano +22.50 x3 ESO, L +35.75 -50.25 x4 Down, DIAM 34/44 and 45/55.
                "right_sph": "Plano", "right_cyl": "+225 ", "right_base": "ESO", "right_diam": "3444",
                "left_sph": "+3575", "left_cyl": "-5025", "left_base": "Down", "left_diam": "4555",
                "pd_far": "64.00", "pd_near": "61.00",
            }
        ],
    )
    _write_csv(tmp_path / "optic_tv_frame_manuf.csv", [{"code": "18", "name": "18 פייר מרקטינג"}])

    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    with SessionLocal() as db:
        company = Company(name="A", owner_full_name="Owner A")
        db.add(company)
        db.flush()
        clinic = Clinic(company_id=company.id, name="Selected", unique_id="selected")
        db.add(clinic)
        db.flush()
        user = User(company_id=company.id, clinic_id=clinic.id, username="admin", role_level=4, is_active=True)
        client = Client(company_id=company.id, clinic_id=clinic.id, first_name="A")
        db.add_all([user, client])
        db.commit()

        migration.migrate_lookups(db, str(tmp_path), [clinic.id])
        migration.migrate_regular_orders(db, str(tmp_path), {"101": client.id}, {"1": clinic.id}, user.id)

        assert sorted(name for (name,) in db.query(LookupAdvisor.name).filter_by(clinic_id=clinic.id)) == [
            "אלבז יעל",
            "הראל שלומי",
        ]
        order_data = db.query(Order).one().order_data
        details = order_data["details"]
        assert details["advisor"] == "הראל שלומי"
        assert details["delivered_by"] == "אלבז יעל"
        assert details["technician"] == "77"  # unknown codes stay as imported
        assert details["order_status"] == "יש להזמין"
        assert details["delivery_clinic_id"] == clinic.id
        assert details["delivery_location"] == "אופטיקה הראל-ירושלים"
        prescription = order_data["final-prescription"]
        assert (prescription["r_sph"], prescription["r_cyl"], prescription["r_base"]) == (0.0, 22.5, "ESO")
        assert (prescription["l_sph"], prescription["l_cyl"], prescription["l_base"]) == (35.75, -50.25, "DOWN")
        # OpticSoft swaps the names: pd_near (61) is the far PD, pd_far (64) the near PD.
        assert (prescription["comb_pd_far"], prescription["comb_pd_close"]) == (61.0, 64.0)
        assert "comb_pd" not in prescription
        tab = order_data["lens_frame_tabs"][0]
        assert (tab["lens"]["right_diameter"], tab["lens"]["left_diameter"]) == ("34/44", "45/55")
        assert tab["lens"]["warranty_expiration"] == "2026-07-30"
        assert tab["frame"]["warranty_expiration"] == "2026-07-30"
        # OpticSoft keeps the brand in frame_supplier and the supplier in frame_manuf.
        assert (tab["frame"]["manufacturer"], tab["frame"]["supplier"]) == ("GIPSY", "18 פייר מרקטינג")
        assert [name for (name,) in db.query(LookupFrameSupplier.name).filter_by(clinic_id=clinic.id)] == ["18 פייר מרקטינג"]
        assert not db.query(LookupSupplier).filter_by(clinic_id=clinic.id).count()
        # One order is too few for a typed brand to become a lookup.
        assert not db.query(LookupManufacturer).filter_by(clinic_id=clinic.id).count()


def test_frame_brand_lookups_skip_rarely_typed_brands():
    counts = Counter({"GIPSY": 10, "2 B.IN": 9, None: 40})
    assert migration_steps.frame_brand_lookup_names(counts) == ["GIPSY"]


def test_contact_order_migrates_type_aliases_price_rows_and_installments(tmp_path):
    with (tmp_path / "optic_contact_presc.csv").open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(
            handle,
            fieldnames=[
                "code",
                "account_code",
                "branch_code",
                "presc_date",
                "right_type",
                "left_type",
                "total_sum",
                "discount_sum",
                "advance_sum",
                "num_payments",
            ],
        )
        writer.writeheader()
        writer.writerow(
            {
                "code": "508",
                "account_code": "101",
                "branch_code": "A",
                "presc_date": "2026-06-02",
                "right_type": "2222",
                "left_type": "2222",
                "total_sum": "221.00",
                "discount_sum": "0.00",
                "advance_sum": "0.00",
                "num_payments": "2",
            }
        )

    with (tmp_path / "optic_presc_prices.csv").open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(
            handle,
            fieldnames=[
                "presc_code",
                "code",
                "item_name",
                "item_price",
                "item_qty",
                "line_discount",
                "line_after_discount",
            ],
        )
        writer.writeheader()
        writer.writerow(
            {
                "presc_code": "508",
                "code": "8",
                "item_name": "מצמנהנצתיטוא",
                "item_price": "221.00",
                "item_qty": "1.0",
                "line_discount": "0.0000",
                "line_after_discount": "221.00",
            }
        )

    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    with SessionLocal() as db:
        company = Company(name="A", owner_full_name="Owner A")
        db.add(company)
        db.flush()
        clinic = Clinic(company_id=company.id, name="Selected", unique_id="selected")
        db.add(clinic)
        db.flush()
        user = User(company_id=company.id, clinic_id=clinic.id, username="admin", role_level=4, is_active=True)
        client = Client(company_id=company.id, clinic_id=clinic.id, first_name="A")
        db.add_all([user, client])
        db.commit()

        migration.migrate_contact_lens_orders(
            db,
            str(tmp_path),
            {"101": client.id},
            {None: clinic.id, "": clinic.id, "A": clinic.id},
            user.id,
        )

        order = db.query(ContactLensOrder).one()
        details = order.order_data["contact-lens-details"]
        assert details["r_lens_type"] == "2222"
        assert details["l_lens_type"] == "2222"
        assert details["r_type"] == "2222"
        assert details["l_type"] == "2222"

        billing = db.query(Billing).filter_by(contact_lens_id=order.id).one()
        assert billing.installment_count == 2
        assert db.query(BillingPayment).filter_by(billing_id=billing.id).count() == 0
        line_item = db.query(OrderLineItem).filter_by(billings_id=billing.id).one()
        assert line_item.sku == "8"
        assert line_item.description == "מצמנהנצתיטוא"
        assert line_item.price == 221.0


def test_contact_order_is_dated_when_it_was_ordered(tmp_path):
    with (tmp_path / "optic_contact_presc.csv").open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=["code", "account_code", "branch_code", "presc_date", "order_date"])
        writer.writeheader()
        writer.writerow({"code": "1", "account_code": "101", "branch_code": "A", "presc_date": "2000-02-20", "order_date": "2001-02-13"})
        writer.writerow({"code": "2", "account_code": "101", "branch_code": "A", "presc_date": "2003-05-01", "order_date": ""})

    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    with SessionLocal() as db:
        company = Company(name="A", owner_full_name="Owner A")
        db.add(company)
        db.flush()
        clinic = Clinic(company_id=company.id, name="A", unique_id="a")
        db.add(clinic)
        db.flush()
        user = User(company_id=company.id, clinic_id=clinic.id, username="admin", role_level=4, is_active=True)
        client = Client(company_id=company.id, clinic_id=clinic.id, first_name="A")
        db.add_all([user, client])
        db.commit()

        migration.migrate_contact_lens_orders(db, str(tmp_path), {"101": client.id}, {"A": clinic.id}, user.id)

        # The order date, or the prescription date when OpticSoft has none.
        assert sorted(str(order.order_date) for order in db.query(ContactLensOrder)) == ["2001-02-13", "2003-05-01"]


def test_contact_order_without_billing_data_does_not_require_price_trace(tmp_path):
    with (tmp_path / "optic_contact_presc.csv").open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(
            handle,
            fieldnames=["code", "account_code", "branch_code", "presc_date"],
        )
        writer.writeheader()
        writer.writerow(
            {
                "code": "no-billing",
                "account_code": "101",
                "branch_code": "A",
                "presc_date": "2026-06-03",
            }
        )

    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    with SessionLocal() as db:
        company = Company(name="A", owner_full_name="Owner A")
        db.add(company)
        db.flush()
        clinic = Clinic(company_id=company.id, name="Selected", unique_id="selected")
        db.add(clinic)
        db.flush()
        user = User(company_id=company.id, clinic_id=clinic.id, username="admin", role_level=4, is_active=True)
        client = Client(company_id=company.id, clinic_id=clinic.id, first_name="A")
        db.add_all([user, client])
        db.commit()

        migration.migrate_contact_lens_orders(
            db,
            str(tmp_path),
            {"101": client.id},
            {None: clinic.id, "": clinic.id, "A": clinic.id},
            user.id,
        )

        assert db.query(ContactLensOrder).count() == 1
        assert db.query(Billing).count() == 0


def test_subjective_softoptic_maps_vertical_prism_and_dual_writes_horizontal():
    from backend.migration.pipeline.common import (
        _build_final_subjective_component,
        _build_subjective_component,
    )

    subjective = _build_subjective_component(
        {},
        {
            "sub_r_sph": "+100",
            "sub_r_prish": "2",
            "sub_r_baseh": "IN",
            "sub_r_prisv": "1",
            "sub_r_basev": "UP",
        },
    )
    assert subjective["r_pris"] == 2.0
    assert subjective["r_pr_h"] == 2.0
    assert subjective["r_base"] == "IN"
    assert subjective["r_base_h"] == "IN"
    assert subjective["r_pr_v"] == 1.0
    assert subjective["r_base_v"] == "UP"

    final_subjective = _build_final_subjective_component(
        {},
        {
            "sub_f_r_sph": "+125",
            "sub_f_r_prish": "3",
            "sub_f_r_baseh": "OUT",
            "sub_f_r_prisv": "0.5",
            "sub_f_r_basev": "DOWN",
        },
    )
    assert final_subjective["r_pris"] == 3.0
    assert final_subjective["r_pr_h"] == 3.0
    assert final_subjective["r_pr_v"] == 0.5
    assert final_subjective["r_base_v"] == "DOWN"



def test_softoptic_details_keep_fields_without_a_prysm_card():
    data = migration.build_exam_data_from_eye_tests({}, {
        "old2_pa": "1",
        "old2_ffa": "3",
        "old2_source": "מקור",
        "sub_f_df": "4",
        "test_board": " + = FCC ",
        "sb_mid_fa": "222",
        "sb_mid_fa_add": "2",
        "fun_r_macula": "12",
        "fun_l_diska": "43",
        "ishihara_test": "1",
        "ishihara_rem": "ראה",
        "bio_r_iop": "1",
        "bio_r_cornia": "ok",
        "bio_shirmer_r": "1",
        "bio_shirmer_l": "0",
        "anam_c_lens_rem": "ok",
        "anam_start_before": "4",
        "anam_start_before_p": "7",
        "anam_remarks": "ראה טוב",
        "test_remark": "אחר",
    })

    assert data["softoptic-details-old-ref-2"] == {"pa": "1", "ffa": "3", "source": "מקור", "card_instance_id": "old-ref-2"}
    assert data["softoptic-details-final"]["df"] == "4"
    assert data["softoptic-details-final"]["test_board"] == "+ = FCC"
    assert data["softoptic-details-subjective"]["comb_fa"] == "222"
    assert data["softoptic-details-subjective"]["comb_fa_tuning"] == "2"
    assert data["softoptic-details-fundus"]["r_macula"] == "12"
    assert data["softoptic-details-fundus"]["l_disc"] == "43"
    assert data["softoptic-details-fundus"]["ishihara_rem"] == "ראה"
    bio = data["softoptic-details-bio"]
    assert (bio["r_iop"], bio["r_cornea"], bio["r_schirmer"]) == ("1", "ok", "1")
    assert "l_schirmer" not in bio
    anamnesa = data["softoptic-details-anamnesa"]
    assert (anamnesa["started_before"], anamnesa["started_unit"]) == ("4", "7")
    assert anamnesa["contact_lens_notes"] == "ok"
    assert anamnesa["exam_remark"] == "אחר"
    assert "softoptic-details-old-ref-1" not in data


def test_softoptic_defaults_alone_add_no_details_and_wearing_numbers_are_not_dates():
    data = migration.build_exam_data_from_eye_tests({}, {
        "ishihara_test": "1",
        "test_board": "FCC",
        "anam_medicine": "x",
        "anam_start_before": "4",
        "anam_stop_before": "2026-01-02",
    })

    assert "softoptic-details-fundus" not in data
    assert "softoptic-details-final" not in data
    assert "started_wearing_since" not in data["anamnesis"] or data["anamnesis"]["started_wearing_since"] is None
    assert data["anamnesis"]["stopped_wearing_since"] == "2026-01-02"


def test_softoptic_prescription_values_read_like_opticsoft_shows_them():
    common = migration_common
    assert [common.parse_softoptic_power(v) for v in ("+225 ", "-0050", "Plano", "Balan", "   ", "+3575")] == [22.5, -0.5, 0.0, "Balance", None, 35.75]
    assert [common.parse_softoptic_base(v) for v in ("Down", "up", "ln", "IN", "ESO", " ")] == ["DOWN", "UP", "IN", "IN", "ESO", None]
    assert [common.parse_softoptic_lens_diameter(v) for v in ("3444", " 70", "708 ", "0   ", "")] == ["34/44", "70", "70/80", None, None]
    assert [common.parse_softoptic_lens_diameter(v) for v in ("65.5", "65,5", "65  ")] == ["65.5", "65.5", "65"]


def test_referral_keeps_its_opticsoft_notes_and_prescription(tmp_path):
    with (tmp_path / "optic_reference.csv").open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=["code", "account_code", "branch_code", "reference_date", "address_to", "reference_remark", "presc_code"])
        writer.writeheader()
        writer.writerow({"code": "7", "account_code": "101", "branch_code": "A", "reference_date": "2026-06-01", "address_to": "ד\"ר כהן", "reference_remark": "חשד לגלאוקומה", "presc_code": "55"})
        writer.writerow({"code": "8", "account_code": "101", "branch_code": "A", "reference_date": "2026-06-02", "address_to": "", "reference_remark": "", "presc_code": ""})
    with (tmp_path / "optic_glasses_presc.csv").open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=["code", "account_code", "right_sph", "right_cyl", "right_ax", "right_read", "left_sph", "left_cyl", "left_ax", "left_read", "pd_near", "pd_far"])
        writer.writeheader()
        writer.writerow({"code": "55", "account_code": "101", "right_sph": "-0525", "right_cyl": "-0150", "right_ax": "90", "right_read": "2.00", "left_sph": "Plano", "left_cyl": "-0075", "left_ax": "180", "left_read": "2.00", "pd_near": "63", "pd_far": "60"})
        writer.writerow({"code": "56", "account_code": "101", "right_sph": "+0100"})

    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    with SessionLocal() as db:
        company = Company(name="A", owner_full_name="Owner A")
        db.add(company)
        db.flush()
        clinic = Clinic(company_id=company.id, name="A", unique_id="a")
        db.add(clinic)
        db.flush()
        user = User(company_id=company.id, clinic_id=clinic.id, username="admin", role_level=4, is_active=True)
        client = Client(company_id=company.id, clinic_id=clinic.id, first_name="A")
        db.add_all([user, client])
        db.commit()

        migration_steps.migrate_referrals(db, str(tmp_path), {"101": client.id}, {"A": clinic.id}, user.id)

        with_rx, plain = db.query(Referral).order_by(Referral.date).all()
        assert (with_rx.referral_notes, with_rx.recipient) == ("חשד לגלאוקומה", 'ד"ר כהן')
        assert with_rx.referral_data["compact-prescription"] == {
            "r_sph": -5.25, "r_cyl": -1.5, "r_ax": 90, "r_ad": 2.0,
            "l_sph": 0.0, "l_cyl": -0.75, "l_ax": 180, "l_ad": 2.0, "comb_pd": 63.0,
        }
        assert plain.referral_notes == "" and plain.referral_data == {}
