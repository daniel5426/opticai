from models import User
from tests.test_table_search import _client, _seed, _session_factory


def test_employee_id_number_is_scoped_validated_and_kept_out_of_public_user_lists():
    SessionLocal = _session_factory()
    with SessionLocal() as db:
        ids = _seed(db)
        owner = db.get(User, ids["current_user_id"])
        worker = User(company_id=owner.company_id, clinic_id=ids["clinic_id"], username="worker", full_name="Worker", role_level=1)
        db.add(worker)
        db.commit()
        owner_id, worker_id, clinic_id = owner.id, worker.id, ids["clinic_id"]

    with _client(SessionLocal, owner_id) as client:
        assert client.put(f"/api/v1/users/{worker_id}/national-id", json={"national_id": " 345393839 "}).json()["national_id"] == "345393839"
        assert client.put(f"/api/v1/users/{worker_id}/national-id", json={"national_id": "12-34"}).status_code == 422
        assert client.get("/api/v1/users/national-ids", params={"user_ids": f"{worker_id},{owner_id},x"}).json() == {str(worker_id): "345393839", str(owner_id): None}
        assert client.put(f"/api/v1/users/{worker_id}", json={"full_name": "Changed", "national_id": "bad"}).status_code == 422
        assert client.get(f"/api/v1/users/{worker_id}").json()["full_name"] == "Worker"
        assert client.put(f"/api/v1/users/{worker_id}", json={"full_name": "Worker two", "national_id": "001234567"}).status_code == 200
        assert client.get("/api/v1/users/national-ids", params={"user_ids": str(worker_id)}).json() == {str(worker_id): "001234567"}
        # Not in the user schemas, so not in public or general user lists.
        assert "national_id" not in client.get(f"/api/v1/users/clinic/{clinic_id}/public").json()[0]
        assert "national_id" not in client.get(f"/api/v1/users/{worker_id}").json()

    with _client(SessionLocal, worker_id) as client:
        # A worker sees and edits only their own ID number.
        assert client.get("/api/v1/users/national-ids", params={"user_ids": f"{worker_id},{owner_id}"}).json() == {str(worker_id): "001234567"}
        assert client.put(f"/api/v1/users/{owner_id}/national-id", json={"national_id": "1"}).status_code == 403
        assert client.put(f"/api/v1/users/{worker_id}/national-id", json={"national_id": ""}).json()["national_id"] is None
