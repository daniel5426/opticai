from models import User
from tests.test_table_search import _client, _seed, _session_factory


def test_login_list_leaves_out_inactive_users_but_clinic_list_keeps_them():
    SessionLocal = _session_factory()
    with SessionLocal() as db:
        ids = _seed(db)
        owner = db.get(User, ids["current_user_id"])
        active = User(company_id=owner.company_id, clinic_id=ids["clinic_id"], username="active", full_name="Active", role_level=2)
        inactive = User(company_id=owner.company_id, clinic_id=ids["clinic_id"], username="imported", full_name="Imported examiner",
                        role_level=2, is_active=False)
        db.add_all([active, inactive])
        db.commit()
        owner_id, clinic_id, active_id, inactive_id = owner.id, ids["clinic_id"], active.id, inactive.id

    with _client(SessionLocal, owner_id) as client:
        login_ids = {u["id"] for u in client.get(f"/api/v1/users/clinic/{clinic_id}/public").json()}
        assert active_id in login_ids and inactive_id not in login_ids
        # Exams still show an inactive examiner's name from the clinic's user list.
        clinic_ids = {u["id"] for u in client.get(f"/api/v1/users/clinic/{clinic_id}").json()}
        assert {active_id, inactive_id} <= clinic_ids
