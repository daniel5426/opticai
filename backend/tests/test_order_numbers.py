from types import SimpleNamespace

from services import order_numbers


def test_order_number_of_prefers_the_clinic_number_then_the_old_systems():
    assert order_numbers.order_number_of({"details": {"order_number": "46208"}, "legacy_source": {"legacy_order_id": 7}}) == 46208
    assert order_numbers.order_number_of({"legacy_source": {"legacy_order_id": "45752"}}) == 45752
    assert order_numbers.order_number_of({"details": {"order_number": "A-1"}}) is None
    assert order_numbers.order_number_of(None) is None


class _FakeSession:
    """Just what assign_order_numbers reads: the new rows and the clinic's numbers."""

    def __init__(self, new, clinic_max):
        self.new = new
        self._max = clinic_max

    def get_bind(self):
        return SimpleNamespace(dialect=SimpleNamespace(name="sqlite"))


def test_new_orders_continue_the_clinics_numbering(monkeypatch):
    from models import ContactLensOrder, Order

    first = Order(clinic_id=62, order_data={"details": {"bag_number": "3"}})
    second = ContactLensOrder(clinic_id=62, order_data={})
    other_clinic = Order(clinic_id=5, order_data={})
    imported = Order(clinic_id=62, order_data={"legacy_source": {"legacy_order_id": 45753}})
    session = _FakeSession([first, second, other_clinic, imported], {62: 45752, 5: None})
    monkeypatch.setattr(order_numbers, "_clinic_max_number", lambda db, clinic_id: db._max[clinic_id])

    order_numbers.assign_order_numbers(session)

    assert first.order_data == {"details": {"bag_number": "3", "order_number": "45753"}}
    assert second.order_data["details"]["order_number"] == "45754"
    # A clinic with no imported numbers keeps going by id; imports keep their own number.
    assert other_clinic.order_data == {}
    assert imported.order_data == {"legacy_source": {"legacy_order_id": 45753}}
