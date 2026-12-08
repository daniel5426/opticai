import { describe, expect, test, vi } from 'vitest';
import { applySourcePrice, applySuggestion, billingLineDisplayPrice, serializeEntry, setLensBillingLayout, type EntryWorkspace, type GroupLineItem } from '@/lib/order-groups';
import type { CatalogVariant } from '@/lib/inventory';

const variant = {id: 1,sku:'shared-sku',display_name:'Frame',default_retail:100,currency:'ILS'} as CatalogVariant;
const state = {formData:{client_id:1,type:'Distance'},contactFormData:{},lensFrameTab:{id:'first',lens:{r_model:'changed'},frame:{}},orderDetailsFormData:{notes:'clinical'},finalPrescriptionFormData:{r_sph:1},inventorySelections:[],inventorySelectionsLoaded:false};
const workspace = {key:'entry:1',kind:'regular',client:{id:1},record:{id:4,client_id:1,order_data:{unknown:{retained:true},lens_frame_tabs:[{id:'first',lens:{},frame:{}},{id:'second',lens:{r_model:'keep'},frame:{}}]}},editing:true,register:vi.fn(),onChange:vi.fn(),suggest:vi.fn()} as unknown as EntryWorkspace;

describe('order group drafts and independent billing',()=>{
 test('preserves unknown order data and other lens/frame tabs',()=>{
  const entry=serializeEntry(workspace,state);
  expect(entry.order.order_data.unknown).toEqual({retained:true});
  expect(entry.order.order_data.lens_frame_tabs).toHaveLength(2);
  expect(entry.order.order_data.lens_frame_tabs[1].lens.r_model).toBe('keep');
  expect(entry.inventory_selections).toBeUndefined();
 });
 test('keeps manually edited suggestions authoritative',()=>{
  const lines=[{id:2,billings_id:1,source_client_key:'entry:1',source_slot:'frame',price:85,manually_edited:true}] as GroupLineItem[];
  expect(applySuggestion(lines,'entry:1','frame',variant,1,'ILS')).toBe(lines);
 });
 test('the same SKU can belong to different clients and order slots',()=>{
  const first=applySuggestion([],'entry:1','frame',variant,1,'ILS');
  const next=applySuggestion(first,'entry:2','frame',variant,2,'ILS');
  expect(next).toHaveLength(2);
  expect(next.map(item=>item.quantity)).toEqual([1,2]);
 });
 test('removing a selection does not silently remove billing items',()=>{
  const lines=applySuggestion([],'entry:1','frame',variant,1,'ILS');
  expect(applySuggestion(lines,'entry:1','frame',null,1,'ILS')).toBe(lines);
 });
 test('rejects mixing currencies without changing the displayed bill',()=>{
  expect(()=>applySuggestion([],'entry:1','frame',{...variant,currency:'EUR'},1,'ILS')).toThrow('cannotMixCurrencies');
 });
});

test('order card prices update a single linked line and preserve its item discount', () => {
 const first=applySourcePrice([], 'entry:1', 'frame', 100, 'Frame', 'ILS');
 const discounted=[{...first[0],discount_percent:10,discount:10,line_total:90}];
 const next=applySourcePrice(discounted,'entry:1','frame',250,'Changed frame','ILS');
 expect(next).toHaveLength(1);
 expect(next[0]).toMatchObject({id:first[0].id,description:'Frame',price:250,discount:25,line_total:225,manually_edited:true});
 expect(applySourcePrice(next,'entry:2','frame',80,'Other frame','ILS')).toHaveLength(2);
});

test('switches between one shared charge and two eye charges without changing the total', () => {
 const key = 'entry:1';
 const [line] = applySourcePrice([], key, 'lens_both', 100, 'Lens', 'ILS');
 expect(line).toMatchObject({ price: 50, quantity: 2, line_total: 100 });
 expect(billingLineDisplayPrice(line)).toBe(100);
 const shared = [{ ...line, discount: 11.01, line_total: 88.99 }];
 const split = setLensBillingLayout(shared, key, true);
 expect(split).toMatchObject([
  { source_slot: 'lens_right', price: 50, quantity: 1, discount: 5.51, line_total: 44.49 },
  { source_slot: 'lens_left', price: 50, quantity: 1, discount: 5.50, line_total: 44.50 },
 ]);
 expect(new Set(split.map(item => item.id)).size).toBe(2);
 expect(setLensBillingLayout(split, key, false)).toMatchObject(shared);
 const changed = applySourcePrice(split, key, 'lens_left', 150, 'Lens', 'ILS');
 expect(setLensBillingLayout(changed, key, false)).toBe(changed);
});

test('an odd-cent pair price survives splitting and merging', () => {
 const key = 'entry:1';
 const pair = applySourcePrice([], key, 'lens_both', 100.01, 'Lens', 'ILS');
 const split = setLensBillingLayout(pair, key, true);
 expect(split.map(item => [item.price, item.line_total])).toEqual([[50.01, 50.01], [50, 50]]);
 expect(setLensBillingLayout(split, key, false, true)).toMatchObject(pair);
});
