from tests.test_scope_hardening import _client, _seed, _session_factory


def test_calendar_lists_the_company_ceo_for_a_regular_worker():
    SessionLocal = _session_factory()
    ids = _seed(SessionLocal)

    with _client(SessionLocal, ids["clinic_user"]) as client:
        response = client.get("/api/v1/dashboard/home", params={"clinic_id": ids["clinic_a"]})

    assert response.status_code == 200
    by_id = {user["id"]: user for user in response.json()["users"]}
    # The CEO has no clinic of their own; a worker booking can still pick them.
    assert ids["ceo"] in by_id and by_id[ids["ceo"]]["is_active"] is True
    assert {ids["clinic_manager"], ids["clinic_user"], ids["clinic_peer"]} <= set(by_id)
    # Never another company's people.
    assert ids["other_manager"] not in by_id and ids["other_user"] not in by_id
