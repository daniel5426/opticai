"""Orders that hold only products: billing, stock, lists, dashboard and trash."""
import json
from datetime import date

import pytest
from fastapi import HTTPException

from models import Billing, CatalogProduct, CatalogVariant, InventoryBalance, Order, OrderInventoryAllocation
from services.order_group_service import group_dict, group_write, patch_group_billing, save_group
from test_order_groups import context, list_history, payload  # noqa: F401 - `context` is the shared fixture


@pytest.fixture
def stock(context):
    db, _user, clinic, _clients = context
    variants = []
    for category, name, on_hand in (("contact_lens", "Solution", 10), ("frame", "Sunglasses", 3)):
        product = CatalogProduct(company_id=clinic.company_id, category=category, model=name, normalized_key=name)
        db.add(product); db.flush()
        variant = CatalogVariant(product_id=product.id, company_id=clinic.company_id, normalized_fingerprint=name, default_retail=50, attributes={})
        db.add(variant); db.flush()
        db.add(InventoryBalance(company_id=clinic.company_id, clinic_id=clinic.id, variant_id=variant.id, on_hand=on_hand, reserved=0))
        variants.append(variant.id)
    db.commit()
    return variants


def products_payload(clinic, clients, variants=(), *, status=None, **billing):
    lines = [{"description": "Cleaning spray", "price": 20, "quantity": 2, "discount": 5, "source_client_key": "p", "source_slot": "product_free"}]
    lines += [{"description": f"Stock {index}", "price": 50, "quantity": 2, "source_client_key": "p", "source_slot": f"product_{index}"}
              for index, _variant in enumerate(variants)]
    return {"clinic_id": clinic.id, "payer_client_id": clients[0].id,
        "entries": [{"client_key": "p", "kind": "regular", "order": {
            "client_id": clients[0].id, "type": "products", "order_date": str(date.today()),
            "order_data": {"details": {"order_status": status, "notes": "Gift wrap"}}},
            "inventory_selections": [{"component": f"product_{index}", "variant_id": variant, "quantity": 2, "fulfillment_source": "inventory"}
                                     for index, variant in enumerate(variants)]}],
        "billing": {"currency": "ILS", **billing}, "line_items": lines}


def balance(db, variant):
    row = db.query(InventoryBalance).filter_by(variant_id=variant).one()
    return row.on_hand, row.reserved


def edit(db, user, saved, **changes):
    entry = saved["entries"][0]
    order = {**entry["order"], **changes.pop("order", {})}
    return save_group(db, user, {"revision": saved["revision"], "entries": [{"id": entry["id"], "kind": "regular", "order": order}],
                                 "billing": saved["billing"], "line_items": saved["line_items"], **changes}, group_id=saved["id"])


def test_create_and_edit_with_line_and_order_discounts(context):
    db, user, clinic, clients = context
    saved = save_group(db, user, products_payload(clinic, clients, discount_percent=10), creation_key="products")
    order = db.get(Order, saved["entries"][0]["order"]["id"])
    assert (order.type, saved["line_items"][0]["line_total"]) == ("products", 35)
    assert saved["billing"]["total_before_discount"] == 35
    assert saved["billing"]["total_after_discount"] == 31.5

    lines = [{**saved["line_items"][0], "discount": None, "discount_percent": 50},
             {"description": "Cloth", "price": 10, "quantity": 1, "source_entry_id": saved["entries"][0]["id"], "source_slot": "product_cloth"}]
    saved = edit(db, user, saved, line_items=lines, billing={**saved["billing"], "discount_percent": 0, "discount_amount": 4})
    assert [line["line_total"] for line in saved["line_items"]] == [20, 10]
    assert saved["billing"]["total_after_discount"] == 26


def test_payment_leaves_the_balance_the_dashboard_and_client_see(context):
    from sqlalchemy import select
    from services.clinic_finance import invoice_ledger
    db, user, clinic, clients = context
    saved = save_group(db, user, products_payload(clinic, clients), creation_key="paid")
    saved = edit(db, user, saved, billing={**saved["billing"], "prepayment_amount": 15})
    ledger = invoice_ledger(clinic_id=clinic.id)
    row = db.execute(select(ledger.c.client_id, ledger.c.total, ledger.c.paid, ledger.c.outstanding)).one()
    assert tuple(row) == (clients[0].id, 35, 15, 20)


def test_stock_follows_the_lines_until_delivery(context, stock):
    db, user, clinic, clients = context
    solution, sunglasses = stock
    saved = save_group(db, user, products_payload(clinic, clients, stock), creation_key="stock")
    assert (balance(db, solution), balance(db, sunglasses)) == ((10, 2), (3, 2))
    assert {row["component"] for row in saved["entries"][0]["inventory_selections"]} == {"product_0", "product_1"}

    # A products table edited on the invoice alone moves its stock too.
    lines = [{**line, "quantity": 5} if line["source_slot"] == "product_0" else line
             for line in saved["line_items"] if line["source_slot"] != "product_1"]
    patched = patch_group_billing(db, user, saved["id"], {"revision": saved["revision"], "billing": {}, "line_items": lines})
    assert (balance(db, solution), balance(db, sunglasses)) == ((10, 5), (3, 0))

    from models import OrderGroup
    current = group_dict(db, db.get(OrderGroup, saved["id"]))
    assert current["revision"] == patched["revision"]
    edit(db, user, current, order={"order_data": {"details": {"order_status": "נמסר ללקוח"}}})
    assert balance(db, solution) == (5, 0)


def test_too_little_stock_is_refused_and_saves_nothing(context, stock):
    db, user, clinic, clients = context
    data = products_payload(clinic, clients, stock)
    data["entries"][0]["inventory_selections"][1]["quantity"] = 4
    data["line_items"][2]["quantity"] = 4
    with pytest.raises(HTTPException) as error:
        save_group(db, user, data, creation_key="short")
    assert error.value.status_code == 409
    db.rollback()
    assert db.query(Order).count() == 0
    assert balance(db, stock[0]) == (10, 0)


def test_product_components_belong_to_products_orders_only(context, stock):
    db, user, clinic, clients = context
    data = products_payload(clinic, clients, stock)
    data["entries"][0]["order"]["type"] = "Distance"
    with pytest.raises(HTTPException) as error:
        save_group(db, user, data, creation_key="glasses")
    assert error.value.status_code == 422
    db.rollback()
    data = products_payload(clinic, clients, stock)
    data["entries"][0]["inventory_selections"][0]["component"] = "lens_right"
    with pytest.raises(HTTPException) as error:
        save_group(db, user, data, creation_key="lens")
    assert error.value.status_code == 422
    db.rollback()


def test_an_order_cannot_turn_into_a_products_order_or_back(context):
    db, user, clinic, clients = context
    glasses = save_group(db, user, payload(clinic, clients), creation_key="glasses")
    products = save_group(db, user, products_payload(clinic, clients), creation_key="products")
    for saved, wrong in ((glasses, "products"), (products, "Distance")):
        with pytest.raises(HTTPException) as error:
            edit(db, user, saved, order={"type": wrong})
        assert error.value.status_code == 422
        db.rollback()


def test_list_filters_and_finds_products_orders(context):
    from sqlalchemy import insert
    db, user, clinic, clients = context
    glasses = save_group(db, user, payload(clinic, clients), creation_key="glasses")
    products = save_group(db, user, products_payload(clinic, clients), creation_key="products")
    # An order without a type is a glasses order, also when it is listed without a group.
    db.execute(insert(Order).values(id=90, client_id=clients[1].id, company_id=clinic.company_id, clinic_id=clinic.id, type=None, order_date=date(2024, 3, 1)))
    db.commit()
    ids = lambda **options: {row["id"] for row in list_history(db, user, clinic, **options)["items"]}
    total = lambda **options: list_history(db, user, clinic, **options)["total"]
    assert total() == total(kind="all") == 3
    assert ids(kind="products") == {products["id"]}
    assert total(kind="regular") == 2 and products["id"] not in ids(kind="regular")
    assert ids(kind="contact") == {glasses["id"]}
    assert ids(filters=json.dumps({"kinds": ["products"]})) == {products["id"]}
    assert total(filters=json.dumps({"kinds": ["products", "regular"]})) == 3
    for term in ("מוצרים", "products order", "produits"):
        assert ids(q=term) == {products["id"]}
    assert products["id"] in ids(q="One")


def test_trash_and_restore_release_and_take_back_stock(context, stock):
    from services.trash_service import move_to_trash, restore_item
    db, user, clinic, clients = context
    saved = save_group(db, user, products_payload(clinic, clients, stock), creation_key="trash")
    with group_write(db):
        trash = move_to_trash(db, user, "order_group", saved["id"])
    assert list_history(db, user, clinic, kind="products")["total"] == 0
    assert balance(db, stock[0]) == (10, 0)
    with group_write(db):
        restore_item(db, user, trash.id)
    assert list_history(db, user, clinic, kind="products")["total"] == 1
    assert balance(db, stock[0]) == (10, 2)
    assert db.query(OrderInventoryAllocation).filter_by(lifecycle_state="reserved").count() == 2
    assert db.query(Billing).one().total_after_discount == 235


def test_products_order_is_not_a_prescription_source(context):
    from EndPoints.clients import get_client_orders_context
    db, user, clinic, clients = context
    glasses = save_group(db, user, payload(clinic, clients), creation_key="glasses")
    save_group(db, user, products_payload(clinic, clients), creation_key="products")
    result = get_client_orders_context(clients[0].id, db=db, current_user=user)
    assert result["latest_regular_order_id"] == glasses["entries"][0]["order"]["id"]


@pytest.mark.parametrize("quantity", [0, 1.5, None])
@pytest.mark.parametrize("delivered", [False, True])
def test_invalid_product_quantity_rolls_back_order_and_stock(context, stock, quantity, delivered):
    db, user, clinic, clients = context
    data = products_payload(clinic, clients, stock[:1], status="נמסר ללקוח" if delivered else None)
    data["line_items"][1]["quantity"] = quantity
    # Older callers may still submit a rounded selection.
    with pytest.raises(HTTPException) as error:
        save_group(db, user, data, creation_key="invalid")
    assert error.value.status_code == 422
    db.rollback()
    assert db.query(Order).count() == db.query(Billing).count() == 0
    assert balance(db, stock[0]) == (10, 0)


@pytest.mark.parametrize("delivered", [False, True])
def test_invoice_cannot_round_stock_or_rewrite_delivery(context, stock, delivered):
    db, user, clinic, clients = context
    data = products_payload(clinic, clients, stock[:1], status="נמסר ללקוח" if delivered else None)
    saved = save_group(db, user, data, creation_key="invoice")
    for quantity in ([0, 1.5, 3, None] if delivered else [0, 1.5]):
        lines = [saved["line_items"][0]]
        if quantity is not None:
            lines.append({**saved["line_items"][1], "quantity": quantity})
        with pytest.raises(HTTPException) as error:
            patch_group_billing(db, user, saved["id"], {"revision": saved["revision"], "line_items": lines})
        assert error.value.status_code == (409 if quantity in (3, None) else 422)
        db.rollback()
        assert balance(db, stock[0]) == ((8, 0) if delivered else (10, 2))
        assert db.query(Billing).one().total_after_discount == 135


def test_delivery_without_invoice_edit_checks_existing_quantity(context, stock):
    db, user, clinic, clients = context
    data = products_payload(clinic, clients, stock[:1])
    saved = save_group(db, user, data, creation_key="mismatch")
    entry = saved["entries"][0]
    order = {**entry["order"], "order_data": {"details": {"order_status": "נמסר ללקוח"}}}
    selections = [{**data["entries"][0]["inventory_selections"][0], "quantity": 3}]
    with pytest.raises(HTTPException) as error:
        save_group(db, user, {"revision": saved["revision"], "entries": [
            {"id": entry["id"], "kind": "regular", "order": order, "inventory_selections": selections}
        ]}, group_id=saved["id"])
    assert error.value.status_code == 409
    db.rollback()
    assert balance(db, stock[0]) == (10, 2)
