"""Orders that hold only products: no prescription, lenses or frame.

A products order is an `Order` whose `type` is PRODUCTS_ORDER_TYPE, so it lives in an order group
and is billed, listed, trashed and reported like any other order, with no schema of its own. Its
products are the invoice's lines. A line picked from the catalogue names its stock allocation in
`source_slot`; a line typed by hand has none and moves no stock.
"""
import math
import re

from models import Billing, Order, OrderGroupEntry, OrderInventoryAllocation, OrderLineItem

PRODUCTS_ORDER_TYPE = "products"
# The name the app shows for the type, so a search for it finds these orders in every language.
_NAMES = ("הזמנת מוצרים", "products order", "commande de produits")
_COMPONENT = re.compile(r"^product_[a-z0-9]{1,24}$")


def is_products_order(order) -> bool:
    return isinstance(order, Order) and order.type == PRODUCTS_ORDER_TYPE


def is_product_component(component: str) -> bool:
    return bool(_COMPONENT.match(component))


def glasses_order_filter():
    """SQL: an order in `orders` that is not a products order (its type may be empty)."""
    return Order.type.is_distinct_from(PRODUCTS_ORDER_TYPE)


def names_products_order(search: str | None) -> bool:
    term = (search or "").strip().lower()
    return len(term) >= 2 and any(term in name for name in _NAMES)


def sync_product_allocations(db, user, company_id, group):
    """Make the reserved stock follow the invoice's lines: a changed quantity, or a removed product.
    Returns the allocations of the entries it changed, by entry id."""
    from services.inventory_service import ACTIVE_ALLOCATION_STATES, reconcile_order_allocations
    entries = db.query(OrderGroupEntry.id, Order).join(Order, OrderGroupEntry.order_id == Order.id).filter(
        OrderGroupEntry.group_id == group.id, Order.type == PRODUCTS_ORDER_TYPE).all()
    changed = {}
    for entry_id, order in entries:
        rows = db.query(OrderInventoryAllocation).filter(
            OrderInventoryAllocation.order_id == order.id,
            OrderInventoryAllocation.lifecycle_state.in_(ACTIVE_ALLOCATION_STATES)).all()
        if not rows:
            continue
        quantities = {slot: quantity for slot, quantity in db.query(OrderLineItem.source_slot, OrderLineItem.quantity)
                      .join(Billing, OrderLineItem.billings_id == Billing.id)
                      .filter(Billing.order_group_id == group.id, OrderLineItem.source_entry_id == entry_id)}
        wanted = [{"component": row.component, "variant_id": row.variant_id, "fulfillment_source": row.fulfillment_source,
                   "quantity": max(1, math.ceil(quantities[row.component] or 0))}
                  for row in rows if row.component in quantities]
        if [(item["component"], item["quantity"]) for item in wanted] != [(row.component, row.quantity) for row in rows]:
            changed[entry_id] = reconcile_order_allocations(
                db, order=order, current_user=user, company_id=company_id,
                selections_present=True, selections=wanted, contact=False)
    return changed
