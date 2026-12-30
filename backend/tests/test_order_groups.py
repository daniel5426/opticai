from datetime import date
import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from database import Base
from models import Company, Clinic, User, Client, Order, Billing, BillingPayment, OrderLineItem, OrderGroup, OrderGroupEntry
from services.order_group_service import save_group, get_group, group_dict, ensure_standalone_group, group_write


@pytest.fixture
def context():
    engine = create_engine("sqlite:///:memory:", poolclass=StaticPool, connect_args={"check_same_thread": False})
    @event.listens_for(engine, "connect")
    def foreign_keys(connection, _record):
        connection.execute("PRAGMA foreign_keys=ON")
    Base.metadata.create_all(engine)
    db = sessionmaker(bind=engine, autoflush=False)()
    company = Company(name="Test", owner_full_name="Owner")
    db.add(company); db.flush()
    clinic = Clinic(company_id=company.id, name="Test", unique_id="test")
    db.add(clinic); db.flush()
    user = User(company_id=company.id, clinic_id=clinic.id, role_level=2, username="worker")
    clients = [Client(company_id=company.id, clinic_id=clinic.id, first_name=name) for name in ("One", "Two")]
    db.add_all([user, *clients]); db.commit()
    yield db, user, clinic, clients
    db.close()


def payload(clinic, clients):
    return {"clinic_id": clinic.id, "payer_client_id": clients[0].id,
        "entries": [{"client_key": str(index), "kind": kind, "order": {"client_id": clients[index].id, "type": kind, "order_date": str(date.today())}} for index, kind in enumerate(("regular", "contact"))],
        "billing": {"currency": "ILS", "notes": "retain", "discount_amount": 10, "discount_percent": 10},
        "line_items": [{"description": "User's price", "price": 100, "quantity": 1, "source_client_key": "0", "manually_edited": True}]}


def test_mixed_group_single_bill_idempotency_and_discount(context):
    db, user, clinic, clients = context
    first = save_group(db, user, payload(clinic, clients), creation_key="same-key")
    repeat = save_group(db, user, payload(clinic, clients), creation_key="same-key")
    assert first["id"] == repeat["id"]
    assert [entry["kind"] for entry in first["entries"]] == ["regular", "contact"]
    assert first["billing"]["total_after_discount"] == 90  # Amount and percent represent the same discount.
    assert db.query(Billing).count() == 1
    assert first["billing"]["order_id"] is None
    assert first["legacy_write_protected"]


def test_priceless_line_discount_lowers_total_without_going_negative(context):
    db, user, clinic, clients = context
    first = save_group(db, user, payload(clinic, clients), creation_key="discount-line")
    lines = first['line_items']
    before = first['billing']['total_after_discount']
    discount_line = {'description': 'הנחה', 'price': 0, 'quantity': 1, 'discount': 30, 'currency': 'ILS'}
    result = save_group(db, user, {'revision': first['revision'], 'billing': first['billing'],
        'line_items': [*lines, discount_line]}, group_id=first['id'])
    assert next(line for line in result['line_items'] if line['description'] == 'הנחה')['line_total'] == -30
    assert result['billing']['total_after_discount'] == before - 30
    oversized = [{**line, 'discount': 100000} if line['description'] == 'הנחה' else line for line in result['line_items']]
    result = save_group(db, user, {'revision': result['revision'], 'billing': result['billing'],
        'line_items': oversized}, group_id=first['id'])
    assert result['billing']['total_before_discount'] == 0
    assert result['billing']['total_after_discount'] == 0


def test_existing_discount_line_survives_metadata_and_other_price_edits(context):
    db, user, clinic, clients = context
    first = save_group(db, user, payload(clinic, clients), creation_key="legacy-discount")
    with group_write(db):
        billing = db.get(Billing, first['billing']['id'])
        billing.discount_amount = 0
        billing.discount_percent = 0
        billing.total_before_discount = 70
        billing.total_after_discount = 70
        discount = OrderLineItem(billings_id=billing.id, price=0, quantity=1,
                                 discount=30, line_total=-30, currency='ILS')
        db.add(discount)
        db.commit()
    current = group_dict(db, db.get(OrderGroup, first['id']))
    lines = current['line_items']
    next(line for line in lines if line['id'] == discount.id)['line_total'] = 999
    result = save_group(db, user, {'revision': current['revision'],
        'billing': {**current['billing'], 'notes': 'Metadata edit'}, 'line_items': lines}, group_id=first['id'])
    assert next(line for line in result['line_items'] if line['id'] == discount.id)['line_total'] == -30
    assert result['billing']['total_after_discount'] == 70
    next(line for line in lines if line['id'] != discount.id)['price'] = 120
    result = save_group(db, user, {'revision': result['revision'],
        'billing': result['billing'], 'line_items': lines}, group_id=first['id'])
    assert next(line for line in result['line_items'] if line['id'] == discount.id)['line_total'] == -30
    assert result['billing']['total_after_discount'] == 90


def test_remove_tab_keeps_bill_items_and_payments(context):
    db, user, clinic, clients = context
    first = save_group(db, user, payload(clinic, clients), creation_key="remove")
    with group_write(db):
        billing = db.get(Billing, first["billing"]["id"])
        billing.prepayment_amount = 30
        db.add(BillingPayment(billing_id=billing.id, amount=30, paid_at=date.today()))
        db.commit()
    removed_id = first["entries"][0]["id"]
    result = save_group(db, user, {"revision": first["revision"], "removed_entry_ids": [removed_id]}, group_id=first["id"])
    assert len(result["entries"]) == 1
    assert result["billing"]["total_after_discount"] == 90
    assert result["billing"]["prepayment_amount"] == 30
    assert result["line_items"][0]["description"] == "User's price"
    assert result["line_items"][0]["source_entry_id"] is None
    assert db.query(BillingPayment).count() == 1
    final = save_group(db, user, {"revision": result["revision"], "removed_entry_ids": [result["entries"][0]["id"]]}, group_id=first["id"])
    assert final["entries"] == []
    assert final["billing"]["id"] == billing.id


def test_stale_revision_and_cross_group_item_rejected(context):
    db, user, clinic, clients = context
    first = save_group(db, user, payload(clinic, clients), creation_key="conflict")
    with pytest.raises(HTTPException) as conflict:
        save_group(db, user, {"revision": 0}, group_id=first["id"])
    assert conflict.value.status_code == 409
    second = save_group(db, user, payload(clinic, clients), creation_key="second")
    with pytest.raises(HTTPException) as invalid:
        save_group(db, user, {"revision": first["revision"], "billing": first["billing"], "line_items": second["line_items"]}, group_id=first["id"])
    assert invalid.value.status_code == 422
    db.rollback()


def test_legacy_group_writes_blocked_but_single_orders_work(context):
    db, user, clinic, clients = context
    first = save_group(db, user, payload(clinic, clients), creation_key="legacy")
    order = db.get(Order, first["entries"][0]["order"]["id"])
    order.type = "overwrite"
    with pytest.raises(HTTPException) as error:
        db.flush()
    assert error.value.status_code == 409
    db.rollback()
    single = Order(client_id=clients[0].id, clinic_id=clinic.id, type="single")
    db.add(single)
    group = ensure_standalone_group(db, single)
    db.commit()
    single.type = "updated"
    db.commit()
    assert not group.legacy_write_protected
    assert group.revision > 1


def test_group_delete_restore_preserves_shared_history(context):
    from services.trash_service import move_to_trash, restore_item
    db, user, clinic, clients = context
    first = save_group(db, user, payload(clinic, clients), creation_key="trash")
    with group_write(db):
        trash = move_to_trash(db, user, "order_group", first["id"])
    assert db.query(OrderGroup).count() == 0
    with group_write(db):
        restore_item(db, user, trash.id)
    restored = group_dict(db, get_group(db, user, first["id"]))
    assert len(restored["entries"]) == 2
    assert restored["billing"]["id"] == first["billing"]["id"]


def test_manual_paid_amount_creates_adjustment_without_replacing_history(context):
    db, user, clinic, clients = context
    first = save_group(db, user, payload(clinic, clients), creation_key="manual-payment")
    billing = {**first["billing"], "prepayment_amount": 25}
    next_group = save_group(db, user, {"revision": first["revision"], "billing": billing, "line_items": first["line_items"]}, group_id=first["id"])
    assert next_group["billing"]["prepayment_amount"] == 25
    assert db.query(BillingPayment).one().kind == "adjustment"
    billing["prepayment_amount"] = 15
    final = save_group(db, user, {"revision": next_group["revision"], "billing": billing, "line_items": next_group["line_items"]}, group_id=first["id"])
    assert final["billing"]["prepayment_amount"] == 15
    assert sorted(row.amount for row in db.query(BillingPayment).all()) == [-10, 25]


def test_orm_import_creation_is_linked_without_startup_schema_changes(context):
    db, user, clinic, clients = context
    imported = Order(client_id=clients[0].id, clinic_id=clinic.id, type="imported")
    db.add(imported);db.commit()
    entry = db.query(OrderGroupEntry).filter(OrderGroupEntry.order_id == imported.id).one()
    assert db.get(OrderGroup, entry.group_id).payer_client_id == clients[0].id


def test_paid_balance_counted_once_for_payer_across_both_kinds(context):
    from EndPoints.orders import _attach_billing_summaries
    from models import ContactLensOrder
    db, user, clinic, clients = context
    data = payload(clinic, clients)
    data["entries"][1]["order"]["client_id"] = clients[0].id
    first = save_group(db, user, data, creation_key="payer-balance")
    regular = db.get(Order, first["entries"][0]["order"]["id"])
    contact = db.get(ContactLensOrder, first["entries"][1]["order"]["id"])
    _attach_billing_summaries(db, [regular])
    _attach_billing_summaries(db, [contact], contact=True)
    assert regular.billing_total_after_discount == 90
    assert contact.billing_total_after_discount == 0


def test_grouped_invoice_survives_physical_member_purge(context):
    from services.trash_service import _purge
    from models import TrashJob
    from unittest.mock import Mock
    db, user, clinic, clients = context
    first = save_group(db, user, payload(clinic, clients), creation_key="purge-tab")
    order_id = first["entries"][0]["order"]["id"]
    save_group(db, user, {"revision": first["revision"], "removed_entry_ids": [first["entries"][0]["id"]]}, group_id=first["id"])
    deleted = db.query(Order).execution_options(include_deleted=True).filter(Order.id == order_id).one()
    job = TrashJob(trash_item_id=deleted.trash_item_id, job_type="purge", generation=1)
    db.add(job);db.flush();_purge(db,job,Mock());db.commit()
    assert db.get(Billing, first["billing"]["id"])
    assert db.query(OrderLineItem).count() == 1


@pytest.mark.parametrize('path', ['order','contact','status','delete_order','delete_contact','invoice','delete_invoice','item','move_item','delete_item','payment','delete_payment','client','full','full_contact'])
def test_legacy_mutations_use_safe_group_adapters(context, path):
    from EndPoints import orders as orders_api, billing as billing_api, clients as clients_api
    from schemas import OrderUpdate, ContactLensOrderUpdate, BillingUpdate, OrderLineItemUpdate, BillingPaymentCreate
    db, user, clinic, clients = context
    first = save_group(db, user, payload(clinic, clients), creation_key='guard-'+path)
    regular, contact = first['entries']; invoice = first['billing']; item = first['line_items'][0]
    with group_write(db):
        payment = BillingPayment(billing_id=invoice['id'],amount=5,paid_at=date.today())
        db.get(Billing, invoice['id']).prepayment_amount = 5
        db.add(payment);db.commit()
    single = Order(client_id=clients[0].id,clinic_id=clinic.id,type='independent')
    db.add(single);db.commit()
    standalone = Billing(order_id=single.id,currency='ILS');db.add(standalone);db.commit()
    actions = {
        'order': lambda: orders_api.update_order(regular['order']['id'],OrderUpdate(type='changed'),db,user),
        'contact': lambda: orders_api.update_contact_lens_order(contact['order']['id'],ContactLensOrderUpdate(type='changed'),db,user),
        'status': lambda: orders_api.update_contact_lens_order(contact['order']['id'],ContactLensOrderUpdate(order_status='changed'),db,user),
        'delete_order': lambda: orders_api.delete_order(regular['order']['id'],db,user),
        'delete_contact': lambda: orders_api.delete_contact_lens_order(contact['order']['id'],db,user),
        'invoice': lambda: billing_api.update_billing(invoice['id'],BillingUpdate(discount_amount=2),db,user),
        'delete_invoice': lambda: billing_api.delete_billing(invoice['id'],db,user),
        'item': lambda: billing_api.update_order_line_item(item['id'],OrderLineItemUpdate(price=2),db,user),
        'move_item': lambda: billing_api.update_order_line_item(item['id'],OrderLineItemUpdate(billings_id=standalone.id),db,user),
        'delete_item': lambda: billing_api.delete_order_line_item(item['id'],db,user),
        'payment': lambda: billing_api.create_billing_payment(invoice['id'],BillingPaymentCreate(amount=3,paid_at=date.today()),db,user),
        'delete_payment': lambda: billing_api.delete_billing_payment(invoice['id'],payment.id,db,user),
        'client': lambda: clients_api.delete_client(clients[0].id,db,user),
        'full': lambda: orders_api.upsert_order_full({'order':regular['order'],'billing':invoice,'line_items':first['line_items']},db,user),
        'full_contact': lambda: orders_api.upsert_contact_lens_order_full({'order':contact['order'],'billing':invoice,'line_items':first['line_items']},db,user),
    }
    rejected = {'invoice', 'delete_invoice', 'move_item', 'full', 'full_contact'}
    if path in rejected:
        with pytest.raises(HTTPException) as error:
            actions[path]()
        assert error.value.status_code == (422 if path == 'move_item' else 409)
        db.rollback()
        assert db.get(Billing,invoice['id']).total_after_discount == 90
        assert db.query(BillingPayment).count() == 1
    else:
        actions[path]()
        group = db.get(OrderGroup, first['id'])
        assert group.legacy_write_protected
        assert group.payer_client_id == clients[0].id
        shared = db.get(Billing, invoice['id'])
        assert shared.order_id is None and shared.contact_lens_id is None
        assert db.query(BillingPayment).count() == (2 if path == 'payment' else 0 if path == 'delete_payment' else 1)
        if path in {'item', 'delete_item'}:
            assert shared.total_after_discount == 0
        else:
            assert shared.total_after_discount == 90


def test_removal_with_ui_billing_payload_preserves_manual_history(context):
    db,user,clinic,clients=context
    first=save_group(db,user,payload(clinic,clients),creation_key='removal-ui')
    result=save_group(db,user,{'revision':first['revision'],'removed_entry_ids':[first['entries'][0]['id']], 'billing':first['billing'],'line_items':first['line_items']},group_id=first['id'])
    assert result['billing']['total_after_discount']==90
    assert result['line_items'][0]['manually_edited']
    assert result['line_items'][0]['source_entry_id'] is None
    assert result['line_items'][0]['source_slot'] is None


def test_billing_metadata_edit_does_not_recalculate_historical_invoice(context):
    db,user,clinic,clients=context
    first=save_group(db,user,payload(clinic,clients),creation_key='history-total')
    with group_write(db):
        db.get(Billing,first['billing']['id']).total_after_discount=88.88;db.commit()
    result=save_group(db,user,{'revision':first['revision'],'billing':{**first['billing'],'notes':'updated'},'line_items':first['line_items']},group_id=first['id'])
    assert result['billing']['total_after_discount']==88.88


@pytest.mark.parametrize("amount", [225, -25])
def test_total_only_imported_line_survives_metadata_save_and_ignores_sent_total(context, amount):
    db, user, clinic, clients = context
    first = save_group(db, user, payload(clinic, clients), creation_key='imported-total')
    with group_write(db):
        line = db.get(OrderLineItem, first['line_items'][0]['id'])
        line.price = line.quantity = line.discount = None
        line.line_total = amount
        line.source_slot = '1:gpricet'
        line.manually_edited = False
        db.commit()
    first = group_dict(db, db.get(OrderGroup, first['id']))
    result = save_group(db, user, {
        'revision': first['revision'], 'billing': {**first['billing'], 'notes': 'updated'},
        'line_items': [{**first['line_items'][0], 'description': 'Readable source product', 'line_total': 99999}],
    }, group_id=first['id'])
    assert result['line_items'][0]['line_total'] == amount
    assert result['billing']['total_after_discount'] == first['billing']['total_after_discount']
    assert db.query(BillingPayment).count() == 0
    changed = save_group(db, user, {
        'revision': result['revision'], 'billing': result['billing'],
        'line_items': [{**result['line_items'][0], 'price': 15, 'quantity': 2}],
    }, group_id=result['id'])
    assert changed['line_items'][0]['line_total'] == 30


def test_group_schema_rejects_invalid_financial_values_and_preserves_clinical_extras():
    from schemas import OrderGroupSave
    from pydantic import ValidationError
    with pytest.raises(ValidationError):OrderGroupSave(billing={'discount_percent':101})
    with pytest.raises(ValidationError):OrderGroupSave(line_items=[{'price':'not money'}])
    value=OrderGroupSave(entries=[{'kind':'contact','order':{'client_id':1,'l_model':'retained','order_data':{'unknown':1}}}])
    assert value.model_dump(exclude_unset=True)['entries'][0]['order']['l_model']=='retained'


def test_client_deletion_keeps_other_clients_and_shared_invoice(context):
    from EndPoints.order_groups import delete_group_client, restore_group_records
    db,user,clinic,clients=context
    first=save_group(db,user,payload(clinic,clients),creation_key='client-history')
    result=delete_group_client(clients[0].id,db,user)
    current=group_dict(db,get_group(db,user,first['id']))
    assert len(current['entries'])==1
    assert current['entries'][0]['order']['client_id']==clients[1].id
    assert current['billing']['id']==first['billing']['id']
    assert current['line_items'][0]['source_entry_id'] is None
    assert current['line_items'][0]['manually_edited']
    restore_group_records(result['trash_item_id'],db,user)
    assert len(group_dict(db,get_group(db,user,first['id']))['entries'])==2


def test_shared_group_analytics_counts_invoice_once(context):
    from services.analytics_service import build_company_analytics, resolve_analytics_window
    db,user,clinic,clients=context
    first=save_group(db,user,payload(clinic,clients),creation_key='analytics-once')
    report=build_company_analytics(db,company_id=clinic.company_id,window=resolve_analytics_window(date.today(),date.today()),currency='ILS')
    metrics={item['key']:item['value'] for item in report['metrics']}
    assert metrics['sales']==90
    assert metrics['outstanding']==90
    assert report['order_mix']==[{'type':'order_group','count':1}]


def test_same_group_lists_once_for_participants_and_payer(context):
    from EndPoints.order_groups import list_groups
    db,user,clinic,clients=context
    extra=Client(company_id=clinic.company_id,clinic_id=clinic.id,first_name='Payer')
    db.add(extra);db.commit()
    data=payload(clinic,clients);data['payer_client_id']=extra.id
    first=save_group(db,user,data,creation_key='list-once')
    for client in [*clients,extra]:
        result=list_groups(client_id=client.id,clinic_id=clinic.id,limit=25,offset=0,q=None,kind=None,status=None,order='date_desc',client_fields=None,db=db,user=user)
        assert result['total']==1
        assert result['items'][0]['id']==first['id']


def test_postgres_concurrent_saves_preserve_revision_and_atomicity():
    import os
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier
    import sqlalchemy as sa
    url=os.getenv('TEST_ORDER_GROUP_DATABASE_URL')
    if not url:pytest.skip('Isolated PostgreSQL not configured')
    admin=sa.create_engine(url)
    with admin.begin() as connection:connection.execute(sa.text('CREATE SCHEMA group_concurrency_test'))
    engine=sa.create_engine(url,connect_args={'options':'-csearch_path=group_concurrency_test'})
    factory=sessionmaker(bind=engine,autoflush=False)
    try:
        Base.metadata.create_all(engine)
        with factory() as db:
            company=Company(name='Concurrent',owner_full_name='Owner');db.add(company);db.flush()
            clinic=Clinic(company_id=company.id,name='Concurrent',unique_id='concurrent');db.add(clinic);db.flush()
            user=User(company_id=company.id,clinic_id=clinic.id,role_level=2,username='tester')
            clients=[Client(company_id=company.id,clinic_id=clinic.id,first_name=name) for name in ('One','Two')]
            db.add_all([user,*clients]);db.commit()
            result=save_group(db,user,payload(clinic,clients),creation_key='concurrent')
            group_id,revision,user_id=result['id'],result['revision'],user.id
        barrier=Barrier(2)
        def write():
            with factory() as db:
                user=db.get(User,user_id)
                # Preload the group to ensure row locking refreshes cached revisions.
                db.get(OrderGroup,group_id);barrier.wait()
                try:
                    return save_group(db,user,{'revision':revision},group_id=group_id)['revision']
                except HTTPException as error:
                    db.rollback();return error.status_code
        with ThreadPoolExecutor(max_workers=2) as pool:results=list(pool.map(lambda _:write(),range(2)))
        assert sorted(results)==[revision+1,409]
        with factory() as db:
            assert db.get(OrderGroup,group_id).revision==revision+1
            assert db.query(Billing).count()==1
            assert db.query(OrderLineItem).count()==1
    finally:
        engine.dispose()
        with admin.begin() as connection:connection.execute(sa.text('DROP SCHEMA group_concurrency_test CASCADE'))
        admin.dispose()



def test_read_only_users_cannot_write_shared_payments(context):
    from EndPoints.order_groups import add_payment
    from schemas import BillingPaymentCreate
    db,user,clinic,clients=context
    first=save_group(db,user,payload(clinic,clients),creation_key='payment-permission')
    user.role_level=1;db.commit()
    with pytest.raises(HTTPException) as error:
        add_payment(first['id'],BillingPaymentCreate(amount=5,paid_at=date.today()),first['revision'],db,user)
    assert error.value.status_code==403
    assert db.query(BillingPayment).count()==0


def test_group_endpoints_create_and_add_orders_without_enablement(context):
    from EndPoints.order_groups import capabilities, create_group, update_group
    from schemas import OrderGroupSave
    db,user,clinic,clients=context
    assert capabilities(db)=={'available':True,'workspace_enabled':True,'creation_enabled':True}
    data=OrderGroupSave.model_validate(payload(clinic,clients))
    first=create_group(data,'always-available',db,user)
    repeated=create_group(data,'always-available',db,user)
    assert repeated['id']==first['id']
    updated=update_group(first['id'],OrderGroupSave.model_validate({
        'revision':first['revision'],
        'entries':[{'client_key':'extra','kind':'regular','order':{'client_id':clients[0].id,'type':'Reading'}}],
    }),db,user)
    assert len(updated['entries'])==3
    assert updated['billing']==first['billing']


def test_legacy_single_order_full_save_and_shared_reads_remain_compatible(context):
    from EndPoints.orders import upsert_order_full, get_order
    from EndPoints.billing import get_billing_by_order, get_billing_by_contact_lens
    from services.order_group_service import group_for_order
    db,user,clinic,clients=context
    saved=upsert_order_full({
        'order':{'client_id':clients[0].id,'clinic_id':clinic.id,'type':'Distance','order_data':{'legacy':{'retained':True}}},
        'billing':{'currency':'ILS','total_after_discount':75},
        'line_items':[{'description':'Legacy item','price':75,'quantity':1,'line_total':75}],
    },db,user)
    order=get_order(saved['order'].id,db,user)
    billing=get_billing_by_order(order.id,db,user)
    updated=upsert_order_full({'order':{'id':order.id,'type':'Reading'}},db,user)
    assert updated['order'].type=='Reading'
    assert updated['order'].order_data['legacy']=={'retained':True}
    assert get_billing_by_order(order.id,db,user).id==billing.id
    assert not group_for_order(db,order.id).legacy_write_protected
    shared=save_group(db,user,payload(clinic,clients),creation_key='legacy-shared-read')
    assert get_billing_by_order(shared['entries'][0]['order']['id'],db,user).id==shared['billing']['id']
    assert get_billing_by_contact_lens(shared['entries'][1]['order']['id'],db,user).id==shared['billing']['id']


def list_history(db, user, clinic, **overrides):
    from EndPoints.order_groups import list_groups
    options = dict(client_id=None, clinic_id=clinic.id, limit=25, offset=0,
                   q=None, kind=None, status=None, order='date_desc', client_fields=None, db=db, user=user)
    return list_groups(**(options | overrides))


def test_history_includes_unlinked_legacy_orders_with_billing_without_writes(context):
    from models import ContactLensOrder
    from sqlalchemy import insert
    from EndPoints.order_groups import link_imported_order
    db, user, clinic, clients = context
    # Core imports bypass ORM creation hooks, as does data predating groups.
    db.execute(insert(Order).values(company_id=clinic.company_id, id=70, client_id=clients[0].id, clinic_id=clinic.id,
                                   type='Distance', order_date=date(2024, 1, 1),
                                   order_data={'details': {'order_status': 'ready'}}))
    db.execute(insert(ContactLensOrder).values(company_id=clinic.company_id, id=70, client_id=clients[1].id, clinic_id=clinic.id,
                                              type='Contact', order_date=date(2024, 2, 1), order_status='ready'))
    db.execute(insert(Billing).values(id=80, order_id=70, currency='EUR',
                                     total_after_discount=100, prepayment_amount=30))
    db.commit()
    result = list_history(db, user, clinic)
    assert result['total'] == 2
    assert [row['legacy_order']['kind'] for row in result['items']] == ['contact', 'regular']
    assert result['items'][1]['billing']['id'] == 80
    assert result['items'][1]['billing']['prepayment_amount'] == 30
    assert db.query(OrderGroup).count() == 0
    assert db.get(Billing, 80).order_group_id is None
    assert list_history(db, user, clinic, client_id=clients[0].id)['total'] == 1
    assert list_history(db, user, clinic, kind='contact')['items'][0]['legacy_order']['kind'] == 'contact'
    assert list_history(db, user, clinic, q='Distance')['total'] == 1
    assert list_history(db, user, clinic, q='Two')['total'] == 1
    clients[1].last_name = 'Cohen'
    db.commit()
    # A full name is matched word by word across first and last name.
    assert list_history(db, user, clinic, q='Two Cohen')['total'] == 1
    assert list_history(db, user, clinic, q=' two  cohen ')['total'] == 1
    assert list_history(db, user, clinic, q='One Cohen')['total'] == 0
    assert list_history(db, user, clinic, q='   ')['total'] == 2
    assert list_history(db, user, clinic, status='ready')['total'] == 2
    assert list_history(db, user, clinic, status='missing')['total'] == 0
    assert list_history(db, user, clinic, order='date_asc', limit=1)['items'][0]['legacy_order']['kind'] == 'regular'
    assert list_history(db, user, clinic, limit=1, offset=1)['items'][0]['legacy_order']['kind'] == 'regular'
    linked = link_imported_order('regular', 70, db, user)
    assert linked['billing']['id'] == 80
    assert list_history(db, user, clinic)['total'] == 2
    assert len([row for row in list_history(db, user, clinic)['items'] if row.get('legacy_order')]) == 1


def test_history_excludes_deleted_and_other_clinic_orders(context):
    from sqlalchemy import insert
    from datetime import datetime, timezone
    db, user, clinic, clients = context
    other = Clinic(company_id=clinic.company_id, name='Other', unique_id='other')
    db.add(other); db.commit()
    for order_id, clinic_id, deleted in ((71, clinic.id, True), (72, other.id, False)):
        db.execute(insert(Order).values(company_id=clinic.company_id, id=order_id, client_id=clients[0].id, clinic_id=clinic_id,
                                       deleted_at=datetime.now(timezone.utc) if deleted else None))
    saved = save_group(db, user, payload(clinic, clients), creation_key='deleted-history')
    with group_write(db):
        db.get(OrderGroup, saved['id']).deleted_at = datetime.now(timezone.utc)
        db.commit()
    assert list_history(db, user, clinic)['total'] == 0


def test_capabilities_reflect_migration_readiness(context):
    from EndPoints.order_groups import capabilities
    from EndPoints.orders import _shared_page_billing
    from services.order_group_service import order_groups_available
    from sqlalchemy.orm import Session
    from sqlalchemy import text
    db, user, clinic, clients = context
    assert capabilities(db)['available'] is True
    old_engine = create_engine('sqlite:///:memory:')
    with old_engine.begin() as connection:
        connection.execute(text('CREATE TABLE orders (id INTEGER PRIMARY KEY)'))
    with Session(old_engine) as old_db:
        assert capabilities(old_db) == {'available': False, 'workspace_enabled': False, 'creation_enabled': False}
        rows = [{'id': 7, 'billing_total_after_discount': 100, 'billing_prepayment_amount': 30}]
        assert _shared_page_billing(old_db, rows) is rows
        assert not order_groups_available(old_db)
    old_engine.dispose()



def test_table_quick_payment_uses_one_shared_invoice_and_rejects_stale_retry(context):
    from EndPoints.order_groups import add_payment, payments
    from schemas import BillingPaymentCreate
    db, user, clinic, clients = context
    saved = save_group(db, user, payload(clinic, clients), creation_key='table-quick-payment')
    result = add_payment(saved['id'], BillingPaymentCreate(amount=25, paid_at=date.today(), kind='payment'), saved['revision'], db, user)
    assert result['group']['revision'] == saved['revision'] + 1
    assert result['group']['billing']['id'] == saved['billing']['id']
    assert result['group']['billing']['total_after_discount'] == 90
    assert result['group']['billing']['prepayment_amount'] == 25
    assert len(result['group']['entries']) == 2
    assert db.query(Billing).count() == 1
    assert len(payments(saved['id'], db, user)) == 1
    with pytest.raises(HTTPException) as stale:
        add_payment(saved['id'], BillingPaymentCreate(amount=25, paid_at=date.today()), saved['revision'], db, user)
    assert stale.value.status_code == 409
    assert db.query(BillingPayment).count() == 1
    assert db.get(Billing, saved['billing']['id']).prepayment_amount == 25


def test_history_column_filters_cover_groups_and_unlinked_orders(context):
    import json
    from sqlalchemy import insert
    db, user, clinic, clients = context
    group = save_group(db, user, payload(clinic, clients), creation_key='column-filters')
    db.execute(insert(Order).values(id=90, client_id=clients[1].id, company_id=clinic.company_id, clinic_id=clinic.id, type='Reading',
                                   order_date=date(2024, 3, 1), order_data={'details': {'order_status': 'ready'}}))
    db.commit()
    total = lambda filters, **extra: list_history(db, user, clinic, filters=json.dumps(filters), **extra)['total']

    assert total({}) == 2
    assert total({'clinic': [str(clinic.id)]}) == 2
    assert total({'clinic': [str(clinic.id + 100000)]}) == 0
    assert total({'clients': 'two'}) == 2          # Two is in the group and owns the unlinked order
    assert total({'clients': 'one'}) == 1
    assert total({'payer': 'one'}) == 1            # group payer
    assert total({'payer': 'two'}) == 1            # unlinked order's own client
    assert total({'kinds': ['contact']}) == 1
    assert total({'kinds': ['regular', 'contact']}) == 2
    assert total({'status': ['ready']}) == 1
    assert total({'status': ['ready', 'missing']}) == 1
    assert total({'date': {'from': '2024-03-01', 'to': '2024-03-01'}}) == 1
    assert total({'date': {'to': '2024-02-28'}}) == 0
    assert total({'kinds': ['contact']}, kind='regular') == 0  # toolbar and column filter must both match
    assert total({'clients': 'two', 'kinds': ['regular'], 'date': {'to': '2024-12-31'}}) == 1
    assert group['id'] in [row['id'] for row in list_history(db, user, clinic, filters=json.dumps({'payer': 'one'}))['items']]


def test_history_filters_by_order_number_and_payment_status(context):
    import json
    from models import ContactLensOrder
    from sqlalchemy import insert
    db, user, clinic, clients = context
    group = save_group(db, user, payload(clinic, clients), creation_key='number-and-balance')
    base = dict(company_id=clinic.company_id, client_id=clients[1].id, clinic_id=clinic.id, order_date=date(2024, 3, 1))
    for order_id, data in ((90, {'legacy_source': {'legacy_order_id': 45752}}), (91, {'details': {'order_number': '45753'}}), (92, {}), (93, {})):
        db.execute(insert(Order).values(id=order_id, type='Reading', order_data=data, **base))
    db.execute(insert(ContactLensOrder).values(id=95, type='Contact', order_data={'details': {'order_number': '45754'}}, **base))
    bills = [dict(id=901, order_id=90, total_after_discount=100, prepayment_amount=100), dict(id=902, order_id=91, total_after_discount=100, prepayment_amount=30),
             dict(id=903, order_id=92, total_after_discount=0, prepayment_amount=0), dict(id=904, contact_lens_id=95, total_after_discount=50, prepayment_amount=None),
             dict(id=905, order_id=91, total_after_discount=10, prepayment_amount=10)]  # a second bill is not the one shown
    for bill in bills:
        db.execute(insert(Billing).values(currency='ILS', **bill))
    db.commit()
    def found(filters):
        result = list_history(db, user, clinic, filters=json.dumps(filters))
        assert result['total'] == len(result['items'])
        return {(row['legacy_order']['kind'], row['id']) if row.get('legacy_order') else ('group', row['id']) for row in result['items']}

    assert found({'number': '45752'}) == {('regular', 90)}
    assert found({'number': ' 45753 '}) == {('regular', 91)}
    assert found({'number': '45754'}) == {('contact', 95)}
    assert found({'number': '4575'}) == set()   # the whole number only
    assert found({'number': '90'}) == set()     # 90 goes by its old number, not by its id
    assert found({'number': '92'}) == {('regular', 92)}
    assert found({'number': 'abc'}) == set()
    glasses = next(entry['order'] for entry in group['entries'] if entry['kind'] == 'regular')
    assert ('group', group['id']) in found({'number': str(glasses['id'])})

    group_row = ('group', group['id'])
    assert found({'balance': ['unpaid']}) == {group_row, ('contact', 95)}
    assert found({'balance': ['partial']}) == {('regular', 91)}
    assert found({'balance': ['paid']}) == {('regular', 90)}
    assert found({'balance': ['paid', 'partial', 'unpaid']}) == {group_row, ('regular', 90), ('regular', 91), ('contact', 95)}
    assert found({'balance': ['paid'], 'number': '45753'}) == set()
    db.query(Billing).filter(Billing.order_group_id == group['id']).update({'prepayment_amount': 90}); db.commit()
    assert group_row in found({'balance': ['paid']})
    with pytest.raises(HTTPException):
        found({'number': [1]})


def test_billing_patch_is_small_and_skips_clinical_and_line_queries(context):
    from services.order_group_service import patch_group_billing
    db, user, clinic, clients = context
    first = save_group(db, user, payload(clinic, clients), creation_key='patch-performance')
    statements = []
    def record(_conn, _cursor, statement, _params, _context, _many):
        statements.append(statement.lower())
    event.listen(db.bind, 'before_cursor_execute', record)
    try:
        old = save_group(db, user, {'revision': first['revision'], 'billing': {**first['billing'], 'installment_count': 2}, 'line_items': first['line_items']}, group_id=first['id'])
        old_count = len(statements)
        statements.clear()
        result = patch_group_billing(db, user, first['id'], {'revision': old['revision'], 'billing': {'installment_count': 3}})
        new_count = len(statements)
    finally:
        event.remove(db.bind, 'before_cursor_execute', record)
    assert result['billing']['installment_count'] == 3
    assert result['billing']['total_after_discount'] == first['billing']['total_after_discount']
    assert set(result) == {'id', 'revision', 'payer_client_id', 'billing'}
    assert not any('from orders' in sql or 'from order_group_entries' in sql or 'order_line_item' in sql or 'contact_lens_orders' in sql for sql in statements)
    assert new_count < old_count
    print(f'Invoice metadata queries: {old_count} -> {new_count}')
    with pytest.raises(HTTPException) as error:
        patch_group_billing(db, user, first['id'], {'revision': old['revision'], 'billing': {'installment_count': 4}})
    assert error.value.status_code == 409
    db.rollback()


def test_billing_patch_http_validation_payments_and_scope(context):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from EndPoints.order_groups import router
    from auth import get_current_user
    from database import get_db
    db, user, clinic, clients = context
    first = save_group(db, user, payload(clinic, clients), creation_key='patch-http')
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[get_current_user] = lambda: user
    with TestClient(app) as client:
        url = f"/order-groups/{first['id']}/billing"
        for invalid in ({'entries': []}, {'billing': {'prepayment_amount': -1}}, {'billing': {'installment_count': 1.5}}, {'billing': {'currency': 'USD'}}):
            assert client.patch(url, json={'revision': 1, **invalid}).status_code == 422
        paid = client.patch(url, json={'revision': 1, 'billing': {'prepayment_amount': 20}})
        assert paid.status_code == 200, paid.text
        assert paid.json()['billing']['prepayment_amount'] == 20
        assert db.query(BillingPayment).filter(BillingPayment.billing_id == first['billing']['id']).one().amount == 20
        discounted = client.patch(url, json={'revision': 2, 'billing': {'discount_amount': 30, 'discount_percent': 30}})
        assert discounted.status_code == 200, discounted.text
        assert discounted.json()['billing']['total_after_discount'] == 70
        changed_lines = [{**first['line_items'][0], 'price': 120}]
        edited = client.patch(url, json={'revision': 3, 'line_items': changed_lines})
        assert edited.status_code == 200, edited.text
        assert edited.json()['line_items'][0]['line_total'] == 120
        assert edited.json()['billing']['total_after_discount'] == 90
        user.role_level = 1
        assert client.patch(url, json={'revision': 4, 'billing': {'installment_count': 5}}).status_code == 403
        user.role_level = 2
        other_company = Company(name='Other', owner_full_name='Other')
        db.add(other_company); db.flush()
        user.company_id = other_company.id
        user.clinic_id = None
        db.commit()
        assert client.patch(url, json={'revision': 4, 'billing': {'installment_count': 5}}).status_code == 403


def test_discount_patch_matches_full_save_for_imported_totals(context):
    from services.order_group_service import patch_group_billing
    db, user, clinic, clients = context
    groups = [save_group(db, user, payload(clinic, clients), creation_key=f'header-{index}') for index in range(2)]
    with group_write(db):
        for group in groups:
            billing = db.get(Billing, group['billing']['id'])
            billing.total_before_discount = 70
            billing.total_after_discount = 55
            billing.line_subtotal_offset = None
            billing.line_total_offset = None
        db.commit()
    for discount in (30, 0, 120, 0):
        current = [group_dict(db, db.get(OrderGroup, group['id'])) for group in groups]
        changes = {'discount_amount': discount, 'discount_percent': 0}
        full = save_group(db, user, {'revision': current[0]['revision'], 'billing': changes, 'line_items': current[0]['line_items']}, group_id=groups[0]['id'])
        patch = patch_group_billing(db, user, groups[1]['id'], {'revision': current[1]['revision'], 'billing': changes})
        for field in ('total_before_discount', 'total_after_discount', 'line_subtotal_offset', 'line_total_offset'):
            assert patch['billing'][field] == full['billing'][field]


def test_item_percentage_discount_reprices_and_fixed_amount_can_replace_it(context):
    db, user, clinic, clients = context
    request = payload(clinic, clients)
    request['billing'] = {'currency': 'ILS'}
    request['line_items'] = [{'description': 'Frame', 'price': 120, 'quantity': 2, 'discount_percent': 12.5}]
    first = save_group(db, user, request, creation_key='item-percent')
    line = first['line_items'][0]
    assert (line['discount_percent'], line['discount'], line['line_total']) == (12.5, 30, 210)
    second = save_group(db, user, {'revision': first['revision'], 'billing': first['billing'],
        'line_items': [{**line, 'price': 200}]}, group_id=first['id'])
    line = second['line_items'][0]
    assert (line['discount'], line['line_total']) == (50, 350)
    third = save_group(db, user, {'revision': second['revision'], 'billing': second['billing'],
        'line_items': [{**line, 'discount_percent': None, 'discount': 10}]}, group_id=first['id'])
    assert third['line_items'][0]['line_total'] == 390


def test_legacy_financial_edit_switches_percent_to_fixed_but_metadata_preserves_it(context):
    from services.legacy_order_compatibility import _lines
    db, user, clinic, clients = context
    request = payload(clinic, clients)
    request['line_items'][0].update(discount_percent=10)
    first = save_group(db, user, request, creation_key='old-percent-editor')
    line = first['line_items'][0]
    bill = db.get(Billing, first['billing']['id'])
    metadata = _lines(db, bill, [{'id': line['id'], 'description': 'Renamed'}], replace=True)
    assert metadata[0]['discount_percent'] == 10
    financial = _lines(db, bill, [{'id': line['id'], 'price': 250, 'discount': 15}], replace=True)
    assert financial[0]['discount_percent'] is None
    echoed = _lines(db, bill, [{**line, 'discount': 15}], replace=True)
    assert echoed[0]['discount_percent'] is None


def test_history_finds_an_order_by_its_number(context):
    from models import ContactLensOrder
    from sqlalchemy import insert
    db, user, clinic, clients = context
    db.execute(insert(Order).values(company_id=clinic.company_id, id=71, client_id=clients[0].id, clinic_id=clinic.id,
                                   type='Distance', order_date=date(2024, 1, 1),
                                   order_data={'legacy_source': {'source_system': 'optitech', 'legacy_order_id': 45752}}))
    db.execute(insert(ContactLensOrder).values(company_id=clinic.company_id, id=72, client_id=clients[1].id, clinic_id=clinic.id,
                                              type='Contact', order_date=date(2024, 2, 1),
                                              order_data={'details': {'order_number': '45753'}}))
    db.execute(insert(Order).values(company_id=clinic.company_id, id=73, client_id=clients[1].id, clinic_id=clinic.id,
                                   type='Reading', order_date=date(2024, 3, 1), order_data={}))
    db.commit()
    ids = lambda q: [row['entries'][0]['order']['id'] for row in list_history(db, user, clinic, q=q)['items']]
    assert ids('45752') == [71]  # an imported order by its old system's number
    assert ids(' 45753 ') == [72]  # a new order by its clinic number
    assert ids('73') == [73]  # an order with no number by its id
    assert ids('71') == []  # an order that has a number is not found by its id
