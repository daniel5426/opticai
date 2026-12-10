"""OptiTech sales (tblCrdBuys + tblCrdBuysCatNums) as the billing of imported orders.

OptiTech keeps a sale apart from its work (tblCrdBuysWorks, imported as an
order) and has no key between them. A sale belongs to the work of the same
client on the same date; when the client has several works that day, the
work whose frame model appears in the sale's items. Sales without a single
such work are reported, not imported. The sale's PayedFor is the amount paid
(OptiTech's payment table is not used by these clinics).

Only adds billing: an order group that already has one (a re-run, or billing
entered in Prysm) is left as it is.
"""
from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import date
from typing import Any, Dict, Iterable, List, Mapping, Optional, Tuple

from sqlalchemy.orm import Session

try:
    from models import Billing, BillingPayment, OrderGroupEntry, OrderLineItem
except ModuleNotFoundError:
    from backend.models import Billing, BillingPayment, OrderGroupEntry, OrderLineItem

from .reader import iter_exported_rows
from .records import clean_text, parse_access_date, parse_floatish, parse_intish
from .trace import load_trace_links

BATCH_SIZE = 200


@dataclass
class WorkSale:
    lines: List[Dict[str, Any]] = field(default_factory=list)
    payments: List[Tuple[float, Optional[date]]] = field(default_factory=list)
    notes: List[str] = field(default_factory=list)


def sale_line(row: Mapping[str, Any]) -> Dict[str, Any]:
    """One item; a credit (negative price or quantity) is stored as Prysm stores a discount line."""
    price = parse_floatish(row.get("Price")) or 0.0
    quantity = parse_floatish(row.get("Quantity")) or 1.0
    discount = parse_floatish(row.get("Discount")) or 0.0
    amount = round(price * quantity - discount, 2)
    description = clean_text(row.get("CatNum"))
    if price >= 0 and quantity >= 0 and discount >= 0 and amount >= 0:
        return {"description": description or "פריט", "price": price, "quantity": quantity,
                "discount": discount or None, "line_total": amount}
    return {"description": description or "הנחה", "price": None, "quantity": 1.0,
            "discount": abs(amount), "line_total": amount}


def _day(value: Any) -> Optional[date]:
    return parse_access_date(value)


def build_sales_by_work(
    buys: Iterable[Mapping[str, Any]],
    items: Iterable[Mapping[str, Any]],
    works: Iterable[Mapping[str, Any]],
) -> Tuple[Dict[int, WorkSale], Counter, List[Dict[str, Any]]]:
    works_by_day: Dict[Tuple[Optional[int], Optional[date]], List[Mapping[str, Any]]] = defaultdict(list)
    for work in works:
        if parse_intish(work.get("Canceled")):
            continue
        works_by_day[(parse_intish(work.get("PerId")), _day(work.get("WorkDate")))].append(work)
    items_by_buy: Dict[Optional[int], List[Mapping[str, Any]]] = defaultdict(list)
    for item in items:
        items_by_buy[parse_intish(item.get("BuyId"))].append(item)

    stats: Counter = Counter()
    skipped: List[Dict[str, Any]] = []
    by_work: Dict[int, WorkSale] = {}
    for buy in buys:
        buy_id = parse_intish(buy.get("BuyId"))
        if parse_intish(buy.get("Canceled")):
            stats["canceled"] += 1
            continue
        lines = items_by_buy.get(buy_id, [])
        paid = parse_floatish(buy.get("PayedFor")) or 0.0
        if not lines and not paid:
            stats["empty"] += 1
            continue
        key = (parse_intish(buy.get("PerId")), _day(buy.get("BuyDate")))
        candidates = works_by_day.get(key, [])
        if len(candidates) > 1:
            text = " ".join((clean_text(line.get("CatNum")) or "").lower() for line in lines)
            candidates = [w for w in candidates if (clean_text(w.get("FModel")) or "").lower() and (clean_text(w.get("FModel")) or "").lower() in text]
        if len(candidates) != 1:
            reason = "no_work" if not works_by_day.get(key) else "several_works"
            stats[f"skipped_{reason}"] += 1
            skipped.append({"domain": "sales", "reason": f"sale_{reason}", "source_buy_id": buy_id,
                            "source_per_id": key[0], "source_value": key[1].isoformat() if key[1] else None})
            continue
        stats["matched"] += 1
        sale = by_work.setdefault(parse_intish(candidates[0].get("WorkId")), WorkSale())
        note = clean_text(buy.get("Comment"))
        if note:
            sale.notes.append(note)
        if paid:
            sale.payments.append((paid, key[1]))
        sale.lines.extend(sale_line(line) for line in sorted(lines, key=lambda r: parse_intish(r.get("CatId")) or 0))
    return by_work, stats, skipped


def import_sales_billing(
    db: Session,
    *,
    clinic_id: int,
    commit_each_batch: bool = False,
) -> Tuple[Dict[str, int], List[Dict[str, Any]]]:
    by_work, stats, skipped = build_sales_by_work(
        iter_exported_rows("tblCrdBuys"), iter_exported_rows("tblCrdBuysCatNums"), iter_exported_rows("tblCrdBuysWorks"))
    if not by_work:
        return {**stats, "billings_created": 0}, skipped

    targets: Dict[int, Tuple[str, int]] = {}
    for model in ("Order", "ContactLensOrder"):
        for raw_ref, link in load_trace_links(db, clinic_id=clinic_id, target_model=model, source_table="tblCrdBuysWorks").items():
            work_id = parse_intish(raw_ref.rsplit("=", 1)[-1])
            if work_id is not None:
                targets[work_id] = (model, link.target_id)

    pending = [(work_id, sale) for work_id, sale in by_work.items() if work_id in targets]
    stats["work_not_imported"] = len(by_work) - len(pending)
    created = 0
    for start in range(0, len(pending), BATCH_SIZE):
        batch = pending[start:start + BATCH_SIZE]
        order_ids = [targets[w][1] for w, _ in batch if targets[w][0] == "Order"]
        contact_ids = [targets[w][1] for w, _ in batch if targets[w][0] == "ContactLensOrder"]
        entries = db.query(OrderGroupEntry).filter(
            (OrderGroupEntry.order_id.in_(order_ids or [-1])) | (OrderGroupEntry.contact_lens_id.in_(contact_ids or [-1]))).all()
        group_of = {("Order", e.order_id) if e.order_id else ("ContactLensOrder", e.contact_lens_id): e.group_id for e in entries}
        billed_groups = {row[0] for row in db.query(Billing.order_group_id).filter(Billing.order_group_id.in_(list(group_of.values()) or [-1]))}
        billed_orders = {row[0] for row in db.query(Billing.order_id).filter(Billing.order_id.in_(order_ids or [-1]))}
        billed_contacts = {row[0] for row in db.query(Billing.contact_lens_id).filter(Billing.contact_lens_id.in_(contact_ids or [-1]))}
        for work_id, sale in batch:
            model, target_id = targets[work_id]
            group_id = group_of.get((model, target_id))
            if group_id in billed_groups or target_id in (billed_orders if model == "Order" else billed_contacts):
                stats["already_billed"] += 1
                continue
            total = round(sum(line["line_total"] for line in sale.lines), 2)
            paid = round(sum(amount for amount, _ in sale.payments), 2)
            billing = Billing(
                order_group_id=group_id,
                order_id=target_id if model == "Order" else None,
                contact_lens_id=target_id if model == "ContactLensOrder" else None,
                total_before_discount=max(total, 0.0), total_after_discount=max(total, 0.0),
                prepayment_amount=paid or None, notes="; ".join(sale.notes) or None,
                currency="ILS", line_subtotal_offset=0, line_total_offset=0,
            )
            db.add(billing)
            db.flush()
            for line in sale.lines:
                db.add(OrderLineItem(billings_id=billing.id, currency="ILS", manually_edited=True, **line))
            for amount, paid_at in sale.payments:
                db.add(BillingPayment(billing_id=billing.id, amount=amount, paid_at=paid_at or date.today(), kind="payment", currency="ILS"))
            created += 1
        db.flush()
        if commit_each_batch:
            db.commit()
    return {**stats, "billings_created": created}, skipped
