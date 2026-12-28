import { LoadError } from "@/components/LoadError";
import { SaveStatus } from "@/components/SaveStatus";
import { useSaveController } from "@/hooks/shared/useSaveController";
import { recalculateLineBilling } from "@/lib/discounts";
import { importedOrderName } from "@/lib/opticplus-cards";
import { createPortal, flushSync } from "react-dom";
import { useSettings } from "@/hooks/useSettings";
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Plus } from 'lucide-react';
import { LegacyOrderDetailPage, type OrderDetailPageProps } from '@/pages/OrderDetailPage';
import { SiteHeader } from '@/components/site-header';
import { ClientSpaceLayout } from '@/layouts/ClientSpaceLayout';
import { ClientSelectModal } from '@/components/ClientSelectModal';
import { BillingTab } from '@/components/BillingTab';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { CustomModal } from '@/components/ui/custom-modal';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { UnsavedChangesDialog } from '@/components/unsaved-changes-dialog';
import { OrderField } from '@/components/orders/layout/OrderSheet';
import { lensDetailsMatch } from '@/components/orders/regular/types';
import { ProductsOrderEntry } from './ProductsOrderEntry';
import { isProductsOrder, newOrderKind, PRODUCTS_ORDER_TYPE, type NewOrderKind } from '@/lib/products-order';
import { AddEntryMenu, type OrderOnScreen } from './AddEntryMenu';
import { OrderGroupPanelSkeleton, OrderGroupTabs, OrderGroupToolbar } from './OrderGroupChrome';
import { useKeyboardSave } from "@/hooks/shared/useKeyboardSave";
import { useUnsavedChanges } from '@/hooks/shared/useUnsavedChanges';
import { useAppLocale } from '@/localization/use-app-locale';
import { useClientSidebar } from '@/contexts/ClientSidebarContext';
import { useUser } from '@/contexts/UserContext';
import { getClientById } from '@/lib/db/clients-db';
import { inputSyncManager } from '@/components/exam/shared/OptimizedInputs';
import { billingOnlyLines, groupRequest, applySuggestion, applySourcePrice, hasCode, loadOrderGroupCapabilities, maybeStored, onlyPaymentsChanged, refusedLine, setLensBillingLayout, settleLineAmounts, type BillingSourceSlot, type OrderGroup, type GroupEntry, type GroupLineItem, type EntryHandle, type EntrySource, type OrderKind } from '@/lib/order-groups';
import { continueSave, linesFor, mayFollowLostSave, mergeOrderSave, recoverSave, resendLost, sendSave, type GroupSave, type UnconfirmedSave } from '@/lib/order-save';
import type { Billing, BillingPayment, Client, Order } from '@/lib/db/schema-interface';
import { printOrderGroup } from '@/lib/order-docx/print-order-group';
import { exportOrderToDocx } from '@/lib/order-docx/export-order-to-docx';
import { cn } from '@/utils/tailwind';
import { toast } from 'sonner';
import { clientFullName } from "@/lib/client-name";
import { OffersQuestion } from "@/components/client-messages/OffersQuestion";
import { NotifyClientButton } from "@/components/client-messages/NotifyClientButton";
import { NotifyClientDialog, type NotifyTarget } from "@/components/client-messages/NotifyClientDialog";
import { useClientMessagesEnabled, useLatestOrderMessages } from "@/lib/client-messages";

const readyForPickup=(entry?:GroupEntry)=>(entry?.kind==='contact'?entry.order.order_status:entry?.order.order_data?.details?.order_status)==='ממתין לאיסוף לקוח';
interface DraftEntry extends GroupEntry { key: string; client: Client; /** Where an added order takes its prescription from. */ source?: EntrySource }
type SavedBilling = Pick<OrderGroup,'id'|'revision'|'payer_client_id'|'billing'>&{line_items?:GroupLineItem[]};
interface Problem { key: string; values?: Record<string, unknown> }
/** Why a save failed, in words; a refused invoice line is named. */
const saveProblem=(reason:unknown,sent:GroupLineItem[],shown=sent):Problem=>{
 if(hasCode(reason,'invalid_product_quantity'))return{key:'productsOrder.invalidQuantity'};
 if(hasCode(reason,'delivered_product_quantity'))return{key:'productsOrder.deliveredQuantity'};
 const refused=refusedLine(reason,sent,shown);
 if(refused)return{key:refused.description?'orderGroupLineRefused':'orderGroupLineRefusedUnnamed',values:refused};
 return{key:hasCode(reason,'order_group_conflict')?'orderGroupConflictKept':maybeStored(reason)?'saveStatus.unknown':'orderGroupSaveError'};
};
const billingOf=(value?:string):{billing:Billing;lines:GroupLineItem[]}=>value?JSON.parse(value):{billing:{},lines:[]};
const roundMoney=(value:number)=>Math.round(value*100)/100;
const workspaceColumnClassName='mx-auto flex min-h-0 min-w-0 w-full max-w-[1024px] flex-1 flex-col overflow-hidden p-4 lg:p-5';
const workspaceSurfaceClassName='no-scrollbar flex min-h-0 w-full shrink flex-col overflow-y-auto rounded-xl border-0 bg-card shadow-sm';

function LoadingShell() {
 const {t}=useTranslation();const {direction}=useAppLocale();const noop=()=>{};
 return <><SiteHeader title={t('clients')} backLink="/clients" tabs={{activeTab:'orders',onTabChange:noop}}/><ClientSpaceLayout><div className="relative flex h-full min-h-0 flex-1" dir={direction}><div className={workspaceColumnClassName}>
 <div className="flex shrink-0 items-end gap-3"><div className="flex min-w-0 flex-1 items-end"><Skeleton className="h-10 w-44 rounded-b-none"/></div><OrderGroupToolbar direction={direction} printDisabled printing={false} onPrint={noop} billingOpen={false} billingDisabled onToggleBilling={noop} editing={false} saving={false} editDisabled onEditOrSave={noop}/></div>
 <div data-order-surface className={cn(workspaceSurfaceClassName,'rounded-ss-none')} style={{scrollbarWidth:'none'}}><OrderGroupPanelSkeleton/></div>
 </div></div></ClientSpaceLayout></>;
}

export function OrderGroupGate(props: OrderDetailPageProps) {
 const {t}=useTranslation();
 const [capabilities,setCapabilities]=useState<{available:boolean}|null>(null);const [failed,setFailed]=useState(false);const [attempt,setAttempt]=useState(0);
 useEffect(()=>{let cancelled=false;setFailed(false);loadOrderGroupCapabilities().then(value=>{if(!cancelled)setCapabilities(value)}).catch(()=>{if(!cancelled)setFailed(true)});return()=>{cancelled=true}},[attempt]);
 // The older editor must never open on a newer server because of a failed check.
 if(failed)return <LoadError message={t('orderGroupLoadError')} onRetry={()=>setAttempt(value=>value+1)} className="flex-1"/>;
 if(!capabilities)return <LoadingShell/>;
 if(!capabilities.available)return <LegacyOrderDetailPage {...props}/>;
 return <OrderGroupWorkspace {...props}/>;
}

export function OrderGroupWorkspace(props: OrderDetailPageProps) {
 const params=useParams({strict:false}) as {clientId?:string;orderId?:string};
 const search=useSearch({strict:false}) as {type?:string};
 return <OrderGroupWorkspaceContent {...props}/>;
}

function OrderGroupWorkspaceContent(props: OrderDetailPageProps) {
 const {t}=useTranslation();const {direction}=useAppLocale();const navigate=useNavigate();const queryClient=useQueryClient();
 const params=useParams({strict:false}) as {clientId?:string;orderId?:string};const search=useSearch({strict:false}) as {type?:string;entry?:number;examId?:string};
 const contextClientId=Number(props.clientId||params.clientId);const routeOrder=props.orderId||params.orderId;
 const {currentClient,isOpen:clientSidebarOpen,closeSidebar,panelMode,panelHost,openBillingPanel,resetPanelMode}=useClientSidebar();const {currentClinic,currentUser}=useUser();const {company}=useSettings();
 const [payerId,setPayerId]=useState(contextClientId);const [payerPicker,setPayerPicker]=useState(false);const [otherPayers,setOtherPayers]=useState<Client[]>([]);
 const [group,setGroup]=useState<OrderGroup|null>(null);const [entries,setEntries]=useState<DraftEntry[]>([]);const [active,setActive]=useState('');
 const [billing,setBilling]=useState<Billing>({currency:company?.default_currency||'ILS'} as Billing);const [lines,setLines]=useState<GroupLineItem[]>([]);
 const [removed,setRemoved]=useState<number[]>([]);const [snapshots,setSnapshots]=useState<Record<string,string>>({});
 const [editing,setEditing]=useState(props.mode==='new');const [loading,setLoading]=useState(true);const [problem,setProblem]=useState<Problem|null>(null);const [loadFailed,setLoadFailed]=useState(false);
 const billingOpen=clientSidebarOpen&&panelMode==='billing';
 const [removing,setRemoving]=useState<DraftEntry|null>(null);
 const [printing,setPrinting]=useState(false);
 const messagesEnabled=useClientMessagesEnabled();const [notifying,setNotifying]=useState<NotifyTarget|null>(null);const latestMessage=useLatestOrderMessages(entries.map(entry=>({kind:entry.kind,id:entry.order.id})));
 const handles=useRef(new Map<string,EntryHandle>());const pendingBaseline=useRef(false);const stateRef=useRef({group,entries,billing,lines,snapshots,payerId});stateRef.current={group,entries,billing,lines,snapshots,payerId};
 const suppressed=useRef(new Set<string>());
 // Billing lines added or changed by the orders on screen since the last order save, as "entry:slot".
 const unsavedSources=useRef(new Set<string>());
 // A save whose reply was lost, and what the server turned out to have stored for it.
 const unconfirmed=useRef<UnconfirmedSave|null>(null);const recovered=useRef<OrderGroup|null>(null);
 const orderSavePending=()=>Boolean(recovered.current||unconfirmed.current?.lost.some(item=>item.method!=='PATCH'));
 const savedBilling=useRef('');
 const workspaceBaseline=useRef<Record<string,any>|null>(null);
 // The orders as their forms opened, to tell what was changed here from what was changed elsewhere.
 const openedEntries=useRef<GroupEntry[]>([]);
 const billingSaveInFlight=useRef(false);
 const [billingSaving,setBillingSaving]=useState(false);
 const paymentOffset=useRef(0);
 const serialized=useCallback(()=>JSON.stringify({payer:stateRef.current.payerId,entries:stateRef.current.entries.map(entry=>({key:entry.key,id:entry.id,order:stateRef.current.snapshots[entry.key]||entry.order})),billing:paymentOffset.current?{...stateRef.current.billing,prepayment_amount:roundMoney((Number(stateRef.current.billing.prepayment_amount)||0)-paymentOffset.current)}:stateRef.current.billing,lines:stateRef.current.lines,removed}),[contextClientId,removed]);
 const billingDirty=JSON.stringify({billing,lines})!==savedBilling.current;
 const guard=useUnsavedChanges({getSerializedState:serialized,isEditing:editing||billingDirty,isNewMode:!group});
 const saveController=useSaveController({dirty:guard.hasUnsavedChanges,identity:contextClientId});
 const editable=(currentUser?.role_level||1)>=2;
 useEffect(()=>{if(!billing.id&&!lines.length&&company?.default_currency)setBilling(previous=>previous.currency===company.default_currency?previous:{...previous,currency:company.default_currency})},[company?.default_currency,billing.id,lines.length]);

 const hydrate=useCallback((value:OrderGroup,preferEntry?:number,preserve=false)=>{
  const previous=stateRef.current.entries;
  const next=value.entries.map(entry=>{const existing=preserve?previous.find(item=>item.id===entry.id||value.client_keys?.[item.key]===entry.id):undefined;return{...entry,key:existing?.key||`entry:${entry.id}`,client:value.clients.find(client=>client.id===entry.order.client_id)!}});
  if(preserve)for(const entry of next)handles.current.get(entry.key)?.applySaved?.(entry);
  unsavedSources.current.clear();paymentOffset.current=0;setGroup(value);setPayerId(value.payer_client_id);setEntries(next);setRemoved([]);setSnapshots({});setBilling(value.billing||({currency:company?.default_currency||'ILS'} as Billing));
  let hydratedLines: GroupLineItem[]=value.line_items.map(item=>({...item,source_client_key:item.source_entry_id?next.find(entry=>entry.id===item.source_entry_id)?.key:undefined}));
  for (const entry of next) {
   if(entry.kind!=='regular') continue;
   const lens=entry.order.order_data?.lens_frame_tabs?.[0]?.lens ?? entry.order.order_data?.lens ?? {order_id:entry.order.id};
   if(lens.billing_layout!=='split'&&lensDetailsMatch(lens)) hydratedLines=setLensBillingLayout(hydratedLines,entry.key,false);
  }
  setLines(hydratedLines);savedBilling.current=JSON.stringify({billing:value.billing||{currency:company?.default_currency||'ILS'},lines:hydratedLines});
  const requested=next.find(entry=>entry.id===preferEntry)||next.find(entry=>entry.order.client_id===contextClientId)||next[0];setActive(requested?.key||'');
  guard.baselineInitializedRef.current=false;pendingBaseline.current=true;
 },[contextClientId]);
 const newEntry=(choice:NewOrderKind,client:Client,clinicId?:number)=>{
  const kind:OrderKind=choice==='contact'?'contact':'regular';
  const type=choice==='products'?PRODUCTS_ORDER_TYPE:t(choice==='contact'?'orderGroupContact':'orderGroupGlasses');
  return{client,kind,order:{client_id:client.id,clinic_id:clinicId,type,order_date:new Date().toLocaleDateString('en-CA'),user_id:currentUser?.id}};
 };
 const loadGeneration=useRef(0);
 const load=useCallback(async(force=false)=>{
  if(!force&&stateRef.current.group&&routeOrder===`group-${stateRef.current.group.id}`&&stateRef.current.entries.some(entry=>entry.client.id===contextClientId))return;
  const request=++loadGeneration.current;const stale=()=>request!==loadGeneration.current;
  setEntries([]);setGroup(null);setSnapshots({});setRemoved([]);
  unconfirmed.current=null;recovered.current=null;unsavedSources.current.clear();
  guard.baselineInitializedRef.current=false;
  setLoading(true);setProblem(null);setLoadFailed(false);
  try{
   if(routeOrder && routeOrder!=='new'){
    let value:OrderGroup;
    if(routeOrder.startsWith('group-'))value=await groupRequest<OrderGroup>(`/${routeOrder.slice(6)}`);
    else { const path=`/resolve/${search.type==='contact'?'contact':'regular'}/${routeOrder}`; value=await groupRequest<OrderGroup>(path); if(stale())return; if(!value.entries) value=await groupRequest<OrderGroup>(path,{method:'POST'}); }
    if(stale())return;
    if(!value.entries)throw new Error('orderGroupImportPending');
    const explicit=value.entries.find(entry=>String(entry.order.id)===routeOrder&&entry.kind===(search.type==='contact'?'contact':'regular'))?.id;
    hydrate(value,search.entry||explicit);setEditing(false);
   }else{
    const client=currentClient?.id===contextClientId?currentClient:await getClientById(contextClientId);
    if(stale())return;
    if(!client)throw new Error('orderGroupClientMissing');
    setEntries([{key:'initial',position:0,...newEntry(newOrderKind(search.type),client,currentClinic?.id)}]);
    setActive('initial');setEditing(true);
   }
  }catch(reason){if(!stale()){setLoadFailed(true);setProblem({key:hasCode(reason,'orderGroupImportPending')?'orderGroupImportPending':'orderGroupLoadError'})}}finally{if(!stale())setLoading(false)}
 },[routeOrder,contextClientId,search.type,search.entry,hydrate]);
 useEffect(()=>{void load();return()=>{loadGeneration.current++}},[load]);
 const register=useCallback((key:string,handle:EntryHandle|null)=>{if(handle)handles.current.set(key,handle);else handles.current.delete(key)},[]);
 const onChange=useCallback((key:string,snapshot:string)=>{setSnapshots(previous=>previous[key]===snapshot?previous:{...previous,[key]:snapshot})},[]);
 useEffect(()=>{if(!loading&&entries.every(entry=>handles.current.get(entry.key)?.ready)&&entries.every(entry=>snapshots[entry.key])&&(!guard.baselineInitializedRef.current||pendingBaseline.current)){workspaceBaseline.current=JSON.parse(serialized());guard.setBaseline();openedEntries.current=entries.map(entry=>({...handles.current.get(entry.key)!.serialize(),id:entry.id}));pendingBaseline.current=false}},[loading,snapshots,entries,billing,lines,payerId,guard.setBaseline]);
 useEffect(()=>()=>resetPanelMode(),[resetPanelMode]);
 const markOrderLines=(key:string,previous:GroupLineItem[],next:GroupLineItem[])=>{
  for(const item of next)if(item.source_client_key===key&&item.source_slot&&JSON.stringify(item)!==JSON.stringify(previous.find(line=>line.id===item.id)))unsavedSources.current.add(`${key}:${item.source_slot}`);
  return next;
 };
 const suggest=useCallback((key:string,slot:BillingSourceSlot,variant:Parameters<typeof applySuggestion>[3],quantity:number)=>{
  if(suppressed.current.has(`${key}:${slot}`))return;
  const current=stateRef.current;
  const currency=!current.billing.id&&!current.lines.length&&variant?variant.currency:current.billing.currency||'ILS';
  if(currency!==current.billing.currency)setBilling(previous=>({...previous,currency}));
  setLines(previous=>{try{return markOrderLines(key,previous,applySuggestion(previous,key,slot,variant,quantity,currency))}catch{toast.error(t('cannotMixCurrencies'));return previous}});
 },[t]);
 const setPrice=useCallback((key:string,slot:BillingSourceSlot,value:number,description:string)=>{
  if(!Number.isFinite(value)||value<0)return;
  suppressed.current.delete(`${key}:${slot}`);
  setLines(previous=>markOrderLines(key,previous,applySourcePrice(previous,key,slot,value,description,stateRef.current.billing.currency||'ILS')));
 },[]);
 const updateLensBillingLayout=useCallback((key:string,split:boolean)=>{
  setLines(previous=>markOrderLines(key,previous,setLensBillingLayout(previous,key,split,true)));
 },[]);
 const financialLines=JSON.stringify(lines.map(item=>[item.id,item.price,item.quantity,item.discount,item.line_total]));
 const priorFinancialLines=useRef(financialLines);
 useEffect(()=>{
  const changed=priorFinancialLines.current!==financialLines;priorFinancialLines.current=financialLines;
  if(!changed||loading||JSON.stringify({billing:stateRef.current.billing,lines})===savedBilling.current)return;
  const baseline=billingOf(savedBilling.current);
  setBilling(previous=>recalculateLineBilling(previous,lines,baseline.billing,baseline.lines));
 },[financialLines,loading]);
 const entryWorkspaces=useMemo(()=>new Map(entries.map(entry=>[entry.key,{key:entry.key,kind:entry.kind,record:entry.order,client:entry.client,source:entry.source,active:entry.key===active,editing:editing&&!guard.isSaveInFlight,register,onChange,suggest,setPrice,setLensBillingLayout:updateLensBillingLayout,lines,currency:billing.currency}])),[entries,active,editing,guard.isSaveInFlight,register,onChange,suggest,setPrice,updateLensBillingLayout,lines,billing.currency]);
 const metadata=(entry:DraftEntry)=>{const snapshot=snapshots[entry.key];if(!snapshot)return entry.order;const data=JSON.parse(snapshot);return entry.kind==='regular'?data.formData:data.contactFormData};
 const save=async()=>{
  flushSync(()=>inputSyncManager.flush());if(guard.isSaveInFlight||saveController.busy.current||billingSaveInFlight.current||loading||loadFailed)return;
  const refusedPrice=document.querySelector<HTMLInputElement>('[data-order-surface] input[name$="_price"][aria-invalid="true"]');
  if(refusedPrice){refusedPrice.focus();toast.error(t('orderGroupPriceNegative'));return}
  if(group&&!guard.checkDirty())return;
  if(entries.some(entry=>!handles.current.get(entry.key)?.ready)){toast.error(t("orderGroupWait"));return;}
  const drafts=entries.map((entry,index)=>{const handle=handles.current.get(entry.key);if(!handle?.ready)throw new Error('orderGroupWait');return{...handle.serialize(),id:entry.id,position:index}});
  if(drafts.some(entry=>isProductsOrder(entry.order)&&entry.inventory_selections?.some(item=>!Number.isInteger(item.quantity)||item.quantity<1||item.quantity>2147483647))){
   toast.error(t('productsOrder.invalidQuantity'));return;
  }
  if(drafts.some(entry=>!entry.order.type)){toast.error(t('orderGroupChooseType'));return}
  if(entries.some(entry=>!entry.id&&isProductsOrder(entry.order)&&!lines.some(line=>line.source_client_key===entry.key))){toast.error(t('productsOrder.needsProduct'));return}
  const requestGeneration=loadGeneration.current;
  const billingLines=settleLineAmounts(lines,billingOf(savedBilling.current).lines);
  guard.setIsSaveInFlight(true);setProblem(null);
  try{await saveController.run(async()=>{
   const payload:GroupSave={clinic_id:group?.clinic_id||currentClinic?.id,payer_client_id:payerId,revision:group?.revision,entries:drafts,removed_entry_ids:removed,...((billing.id||lines.length||billing.prepayment_amount||billing.discount_amount||billing.discount_percent)&&(JSON.stringify({billing,lines})!==savedBilling.current||lines.some(item=>item.source_client_key&&!entries.find(entry=>entry.key===item.source_client_key)?.id))?{billing,line_items:billingLines}:{})};
   const send=()=>{const stored=recovered.current;const id=stored?.id??group?.id;return sendSave<OrderGroup>(unconfirmed,id?`/${id}`:'',id?'PUT':'POST',stored?continueSave(payload,stored,billing,billingLines):payload)};
   // An earlier save of this draft was stored although its reply was lost: continue from it, so later edits are kept.
   const value=await send().catch(async reason=>{
    if(!mayFollowLostSave(unconfirmed,reason))throw reason;
    const stored=await recoverSave<OrderGroup>(unconfirmed);
    if(requestGeneration!==loadGeneration.current)throw reason;
    recovered.current=stored;return send();
   }).catch(async reason=>{
    if(!group||!hasCode(reason,'order_group_conflict'))throw reason;
    const latest=await groupRequest<OrderGroup>(`/${group.id}`);
    const merged=mergeOrderSave(payload,{group,entries:openedEntries.current},latest,entry=>handles.current.get(entries.find(item=>item.id===entry.id)!.key)?.stockChanged?.()??true);
    if(!merged||requestGeneration!==loadGeneration.current)throw reason;
    unconfirmed.current=null;
    const value=await sendSave<OrderGroup>(unconfirmed,`/${group.id}`,'PUT',merged);
    toast.info(t('saveStatus.merged'));
    return value;
   });
   if(requestGeneration!==loadGeneration.current)return;
   recovered.current=null;
   const activeId=value.client_keys?.[active];flushSync(()=>hydrate(value,activeId,true));setEditing(true);
   queryClient.setQueryData(['order-group',value.id],value);
   const ready=messagesEnabled&&group?value.entries.find(entry=>readyForPickup(entry)&&!readyForPickup(group.entries.find(previous=>previous.id===entry.id))):undefined;
   if(ready?.order.id)toast.success(t('orderGroupSaved'),{duration:12000,description:t('clientMessages.pickupOffer',{name:clientFullName(value.clients.find(client=>client.id===ready.order.client_id)!)}),action:{label:t('clientMessages.notify'),onClick:()=>setNotifying({kind:ready.kind,orderId:ready.order.id})}});
   else toast.success(t('orderGroupSaved'));
   // A client merged into another file meanwhile: the order is in the file that stayed.
   const owners=[value.payer_client_id,...value.entries.map(entry=>entry.order.client_id)];
   if(!group){guard.allowNavigationRef.current=true;await navigate({to:'/clients/$clientId/orders/$orderId',params:{clientId:String(owners.includes(contextClientId)?contextClientId:value.payer_client_id??contextClientId),orderId:`group-${value.id}`},replace:true});}
  });}catch(reason){if(requestGeneration===loadGeneration.current){const next=saveProblem(reason,billingLines);setProblem(next);toast.error(t(next.key,next.values))}}finally{guard.setIsSaveInFlight(false)}
 };
 useKeyboardSave({enabled:editing&&!loading,isSaving:guard.isSaveInFlight,canSave:editable,onSave:save});
 const addOrder=(kind:NewOrderKind,client:Client,source?:EntrySource)=>{const key=crypto.randomUUID();setEntries(previous=>[...previous,{key,position:previous.length,...newEntry(kind,client,group?.clinic_id||currentClinic?.id),source}]);setActive(key);setEditing(true)};
 const remove=()=>{if(!removing)return;if(removing.id)setRemoved(previous=>[...previous,removing.id!]);setEntries(previous=>previous.filter(entry=>entry.key!==removing.key));if(active===removing.key)setActive(entries.find(entry=>entry.key!==removing.key)?.key||'');setRemoving(null)};
 // Payments save immediately, so while editing they adjust the draft without touching its other unsaved changes.
 const applyPaymentResult=(value:OrderGroup)=>{
  const known=stateRef.current.group;const paid=value.billing?.prepayment_amount;
  // Taking the revision of an order that also changed elsewhere would let the next save overwrite that change unseen.
  const paymentsOnly=!known||onlyPaymentsChanged(known,value);
  setGroup(previous=>paymentsOnly||!previous?value:{...previous,billing:previous.billing&&{...previous.billing,prepayment_amount:paid}});
  if(editing||billingDirty){
   const saved=JSON.parse(savedBilling.current);
   const delta=(Number(value.billing?.prepayment_amount)||0)-(Number(saved.billing?.prepayment_amount)||0);
   savedBilling.current=JSON.stringify({...saved,billing:{...saved.billing,prepayment_amount:value.billing?.prepayment_amount}});
   paymentOffset.current=roundMoney(paymentOffset.current+delta);
   setBilling(previous=>({...previous,prepayment_amount:roundMoney((Number(previous.prepayment_amount)||0)+delta)}));
  }else{
   const saved=paymentsOnly?value.billing!:{...stateRef.current.billing,prepayment_amount:paid};
   setBilling(saved);savedBilling.current=JSON.stringify({billing:saved,lines:stateRef.current.lines});pendingBaseline.current=true;
  }
  void queryClient.invalidateQueries({queryKey:["order-groups"]});
 };
 const refreshPayments=()=>groupRequest<OrderGroup>(`/${group!.id}`).then(applyPaymentResult);
 // Billing writes omit entries so an order draft is never submitted or remounted here.
 const saveBilling=async(nextBilling?:Billing,nextItems?:GroupLineItem[],nextPayer?:number)=>{
  flushSync(()=>inputSyncManager.flush());
  if(!editable||loading||guard.isSaveInFlight||billingSaveInFlight.current)return false;
  const current=stateRef.current;
  let baseline=billingOf(savedBilling.current);
  const items=settleLineAmounts(nextItems||current.lines,baseline.lines);const payer=nextPayer??current.payerId;
  let bill=nextBilling||current.billing;
  if(nextItems&&!nextBilling)bill=recalculateLineBilling(bill,items,baseline.billing,baseline.lines);
  const rememberRemoved=()=>{for(const item of current.lines)if(!items.some(next=>next.id===item.id)&&item.source_client_key&&item.source_slot)suppressed.current.add(`${item.source_client_key}:${item.source_slot}`)};
  const keepDraft=()=>{rememberRemoved();setBilling(bill);setLines(items);setPayerId(payer);return true};
  // The next order save also carries the invoice while there is no stored order to add it to.
  if(!group||orderSavePending())return keepDraft();
  // The order can still be discarded, so what it changed on the invoice waits for the order's own save.
  const fromOrder=(item:GroupLineItem)=>{
   if(!item.source_client_key)return false;
   if(item.source_slot&&unsavedSources.current.has(`${item.source_client_key}:${item.source_slot}`))return true;
   const entry=current.entries.find(entry=>entry.key===item.source_client_key);
   return entry?!entry.id:!((item.id??0)>0);
  };
  const waiting=items.some(fromOrder);
  const discountUntouched=(Number(bill.discount_amount)||0)===(Number(current.billing.discount_amount)||0)&&(Number(bill.discount_percent)||0)===(Number(current.billing.discount_percent)||0);
  const sortedLines=(list:GroupLineItem[])=>JSON.stringify([...list].sort((a,b)=>(a.id||0)-(b.id||0)));
  const requestGeneration=loadGeneration.current;
  let sent:GroupLineItem[]=[];
  const changes=(base:Pick<OrderGroup,'revision'|'payer_client_id'>)=>{
   sent=linesFor(billingOnlyLines(items,current.lines,baseline.lines,fromOrder),baseline.lines);
   const changedBilling:Record<string,unknown>={};
   for(const field of ['discount_amount','discount_percent','prepayment_amount','installment_count','notes'] as const){
    if(waiting&&discountUntouched&&field.startsWith('discount'))continue;
    const next=field==='notes'?bill[field]??null:Number(bill[field])||0;
    const prior=field==='notes'?baseline.billing[field]??null:Number(baseline.billing[field])||0;
    if(next!==prior)changedBilling[field]=next;
   }
   const itemsChanged=sortedLines(sent)!==sortedLines(baseline.lines);
   if(!itemsChanged&&!Object.keys(changedBilling).length&&payer===base.payer_client_id)return null;
   return{revision:base.revision,...(payer!==base.payer_client_id?{payer_client_id:payer}:{}),...(Object.keys(changedBilling).length?{billing:changedBilling}:{}),...(itemsChanged?{line_items:sent.map(item=>({...item,source_entry_id:item.source_entry_id??current.entries.find(entry=>entry.key===item.source_client_key)?.id,source_client_key:undefined}))}:{})};
  };
  const withKeys=(list:GroupLineItem[])=>list.map(item=>({...item,source_client_key:item.source_entry_id?current.entries.find(entry=>entry.id===item.source_entry_id)?.key:undefined}));
  const adoptSaved=(value:SavedBilling)=>{
   const lines=value.line_items?withKeys(value.line_items):baseline.lines;
   baseline={billing:value.billing!,lines};
   setGroup(previous=>previous?{...previous,id:value.id,revision:value.revision,payer_client_id:value.payer_client_id,billing:value.billing,...(value.line_items?{line_items:value.line_items}:{})}:previous);
   savedBilling.current=JSON.stringify(baseline);paymentOffset.current=0;
   if(workspaceBaseline.current){workspaceBaseline.current={...workspaceBaseline.current,billing:value.billing,lines,payer:value.payer_client_id};guard.setBaseline(workspaceBaseline.current);}
  };
  billingSaveInFlight.current=true;setBillingSaving(true);
  try{
   const send=(base:Pick<OrderGroup,'revision'|'payer_client_id'>)=>{const payload=changes(base);return payload?sendSave<SavedBilling>(unconfirmed,`/${group.id}/billing`,'PATCH',payload):Promise.resolve(null)};
   const value=await send(group).catch(async reason=>{
    if(!mayFollowLostSave(unconfirmed,reason))throw reason;
    const stored=await recoverSave<SavedBilling>(unconfirmed);
    if(requestGeneration!==loadGeneration.current)throw reason;
    adoptSaved(stored);return send(stored);
   });
   if(requestGeneration!==loadGeneration.current)return false;
   if(!value)return keepDraft();
   const before=sent;adoptSaved(value);
   const created=baseline.lines.filter(line=>!before.some(item=>item.id===line.id));
   const nextLines=waiting?items.flatMap(item=>fromOrder(item)?[item]:baseline.lines.find(line=>line.id===item.id)??created.shift()??[]):baseline.lines;
   rememberRemoved();setBilling(waiting?recalculateLineBilling(value.billing!,nextLines,value.billing!,baseline.lines):value.billing!);setLines(nextLines);setPayerId(value.payer_client_id);
   void queryClient.invalidateQueries({predicate:query=>query.queryKey[0]==='order-groups'||query.queryKey[0]==='orders'||(query.queryKey[0]==='client'&&['orders','orders-context'].includes(String(query.queryKey[2]))),refetchType:'none'});
   return true;
  }catch(reason){if(requestGeneration===loadGeneration.current){const next=saveProblem(reason,sent,items);toast.error(t(next.key,next.values))}return false}
  finally{billingSaveInFlight.current=false;setBillingSaving(false)}
 };
 const paymentAdapter={create:async(payment:{amount:number;paid_at:string;kind:'payment'},requestKey:string)=>{
  try{
   const response=await resendLost(()=>groupRequest<{payment:BillingPayment;group:OrderGroup}>(`/${group!.id}/payments?revision=${group!.revision}`,{method:'POST',headers:{'Idempotency-Key':requestKey},body:JSON.stringify(payment)}));
   applyPaymentResult(response.group);return response.payment;
  }catch(reason){
   // The payment may be stored. Continue from what the server holds, or the next save is taken for a conflict.
   if(maybeStored(reason)||hasCode(reason,'request_key_reused'))await refreshPayments().catch(()=>undefined);
   throw reason;
  }
 },remove:async(paymentId:number)=>{try{applyPaymentResult(await groupRequest<OrderGroup>(`/${group!.id}/payments/${paymentId}?revision=${group!.revision}`,{method:'DELETE'}));return true}catch(reason){toast.error(t(saveProblem(reason,[]).key));return false}}};
 const print=async(all:boolean)=>{if(!group)return;setPrinting(true);try{const chosen=all?group.entries:group.entries.filter(entry=>entries.find(draft=>draft.key===active)?.id===entry.id);await printOrderGroup(chosen)}catch{toast.error(t('orderGroupPrintError'))}finally{setPrinting(false)}};
 const exportWord=async()=>{const entry=group?.entries.find(item=>entries.find(draft=>draft.key===active)?.id===item.id);if(!entry?.order.id)return;setPrinting(true);try{await exportOrderToDocx({orderId:entry.order.id,kind:entry.kind});toast.success(t('orderGroupExportWordDone'))}catch{toast.error(t('orderGroupExportWordError'))}finally{setPrinting(false)}};
 const reorder=(from:string,to:string)=>{setEntries(previous=>{const next=[...previous];const index=next.findIndex(entry=>entry.key===from);const target=next.findIndex(entry=>entry.key===to);if(index<0||target<0)return previous;const [entry]=next.splice(index,1);next.splice(target,0,entry);return next})};
 const tabEntries=entries.map(entry=>({key:entry.key,client:entry.client,label:importedOrderName(t,metadata(entry).type)||t(entry.kind==='regular'?'orderGroupGlasses':'orderGroupContact'),values:metadata(entry)}));
 const payerOptions=Array.from(new Map([...(group?.clients||[]),...otherPayers,...entries.map(entry=>entry.client)].map(client=>[client.id,client])).values());
 const activeEntry=entries.find(entry=>entry.key===active);
 const removeLine=(id:number)=>setLines(previous=>{const line=previous.find(item=>item.id===id);if(line?.source_client_key&&line.source_slot)suppressed.current.add(`${line.source_client_key}:${line.source_slot}`);return previous.filter(item=>item.id!==id)});

 const billingProps={discountClinicId:group?.clinic_id||currentClinic?.id,billingFormData:billing,setBillingFormData:setBilling,orderLineItems:lines,setOrderLineItems:setLines as any,compactDisabled:loading||guard.isSaveInFlight||billingSaving,canPay:editable&&Boolean(group)&&!guard.isSaveInFlight&&!billingSaving&&!orderSavePending(),paymentAdapter,
  terminalChargeDisabled:billingDirty||payerId!==group?.payer_client_id,
  onTerminalPaymentChange:()=>{if(group)void refreshPayments().catch(()=>toast.error(t('orderGroupPaymentHistoryError')))},
  handleDeleteOrderLineItem:removeLine};
 // A products order on its own shows the whole invoice in its page, so it needs no billing panel.
 const soleProducts=entries.length===1&&isProductsOrder(entries[0].order);

 const pageClient=currentClient||entries.find(entry=>entry.client.id===contextClientId)?.client||group?.clients.find(client=>client.id===contextClientId);
 const orderOnScreen=():OrderOnScreen|null=>{
  const handle=activeEntry&&handles.current.get(activeEntry.key);
  if(!handle?.ready||isProductsOrder(activeEntry!.order))return null;
  flushSync(()=>inputSyncManager.flush());
  return{kind:activeEntry!.kind,order:handle.serialize().order as Order};
 };

 // The header keeps 'orders' highlighted until the unsaved-changes prompt lets the client tab open.
 const openClientTab=(tab:string)=>{if(tab!=='orders')guard.handleNavigationAttempt(()=>navigate({to:'/clients/$clientId',params:{clientId:String(contextClientId)},search:{tab}}))};
 return <><SiteHeader title={t('clients')} backLink="/clients" clientBackLink={`/clients/${contextClientId}`} examInfo={<span>{t('orderGroupTitle')}</span>} hasUnsavedChanges={guard.hasUnsavedChanges} tabs={{activeTab:'orders',onTabChange:openClientTab}}/>
 <ClientSpaceLayout><div className="relative flex h-full min-h-0 flex-1" dir={direction}>
 <div className={workspaceColumnClassName}>
 <div className="flex shrink-0 items-end gap-3">
 <OrderGroupTabs entries={tabEntries} activeKey={active} editing={editing&&!guard.isSaveInFlight} direction={direction} onSelect={setActive} onReorder={reorder} onRemove={key=>setRemoving(entries.find(entry=>entry.key===key)||null)} onMetadataChange={(key,patch)=>handles.current.get(key)?.setMetadata(patch as Record<string, unknown>)} addMenu={<AddEntryMenu client={activeEntry?.client||pageClient||undefined} getOnScreen={orderOnScreen} disabled={loading||!editable||guard.isSaveInFlight} direction={direction} onAdd={addOrder}/>}/>
 <SaveStatus hideSaved state={saveController.state==='conflict'?'clean':saveController.state} onRetry={()=>void save()}/><OrderGroupToolbar notify={activeEntry?.order.id?<NotifyClientButton key={activeEntry.key} kind={activeEntry.kind} orderId={activeEntry.order.id} latest={latestMessage(activeEntry.kind,activeEntry.order.id)} variant="outline" size="icon"/>:undefined} direction={direction} printDisabled={!group||!entries.length} printBlockedReason={guard.hasUnsavedChanges?t('orderGroupSaveBeforePrint'):undefined} printing={printing} onPrint={all=>void print(all)} onExportWord={()=>void exportWord()} billingOpen={billingOpen} billingDisabled={loading} onToggleBilling={soleProducts&&!billingOpen?undefined:()=>{if(billingOpen)closeSidebar();else openBillingPanel()}} editing={editing} saving={guard.isSaveInFlight} editDisabled={loading||!editable||(editing&&billingSaving)||loadFailed} onEditOrSave={()=>{if(editing)void save();else setEditing(true)}}/>
 </div>
 <div data-order-surface className={cn(workspaceSurfaceClassName,entries[0]?.key===active&&'rounded-ss-none')} style={{scrollbarWidth:'none'}}>
 {problem&&<div role="alert" className="flex shrink-0 items-center justify-between gap-3 border-b border-destructive/20 bg-destructive/5 px-4 py-2 text-sm text-destructive"><span>{t(problem.key,problem.values)}</span><Button variant="ghost" size="sm" onClick={()=>guard.handleNavigationAttempt(()=>void load(true))}>{t('orderGroupReload')}</Button></div>}
 {!loading&&editable&&activeEntry&&(!group||group.opened_date?.slice(0,10)===new Date().toLocaleDateString('en-CA'))&&<OffersQuestion key={`offers-${activeEntry.client.id}`} clientId={activeEntry.client.id!}/>}
 {loading?<OrderGroupPanelSkeleton/>:entries.length?entries.map(entry=><div key={entry.key} hidden={active!==entry.key} id={`order-panel-${entry.key}`} aria-labelledby={`order-tab-${entry.key}`} role="tabpanel">
 {isProductsOrder(entry.order)?<ProductsOrderEntry workspace={entryWorkspaces.get(entry.key)!} clinicId={group?.clinic_id||currentClinic?.id} sole={soleProducts} billing={billingProps}/>:<LegacyOrderDetailPage mode={entry.order.id?'view':'new'} clientId={String(entry.client.id)} orderId={entry.order.id?.toString()} examId={entry.key==='initial'?props.examId:undefined} workspace={entryWorkspaces.get(entry.key)!}/>}
 </div>):<div className="flex flex-1 flex-col items-center justify-center gap-3 py-16 text-center"><span className="flex size-11 items-center justify-center rounded-full bg-muted text-muted-foreground"><Plus className="size-5"/></span><p className="text-sm text-muted-foreground">{t('orderGroupEmpty')}</p></div>}
 </div></div>
 {billingOpen&&panelHost&&createPortal(<>
 <div className="flex h-12 shrink-0 items-center justify-center px-12"><h2 className="text-sm font-medium">{t('orderGroupBilling')}</h2></div>
 <div className="shrink-0 px-4 pb-4"><OrderField label={t('orderGroupPayer')}><Select dir={direction} disabled={!editable||loading||guard.isSaveInFlight||billingSaving} value={String(payerId)} onValueChange={value=>value==='other'?setPayerPicker(true):void saveBilling(undefined,undefined,Number(value))}><SelectTrigger aria-label={t('orderGroupPayer')}><SelectValue/></SelectTrigger><SelectContent>{payerOptions.map(client=><SelectItem key={client.id} value={String(client.id)}>{clientFullName(client)}</SelectItem>)}<SelectItem value="other">{t('orderGroupOtherPayer')}</SelectItem></SelectContent></Select></OrderField></div>
 <BillingTab compact {...billingProps} isEditing={editable} onSaveBilling={saveBilling}/>
 </>,panelHost)}
 </div></ClientSpaceLayout>
 <ClientSelectModal isOpen={payerPicker} onClose={()=>setPayerPicker(false)} onClientSelect={id=>{setPayerPicker(false);void getClientById(id).then(client=>{if(client){setOtherPayers(previous=>[...previous,client]);void saveBilling(undefined,undefined,id)}}).catch(()=>toast.error(t('orderGroupClientMissing')))}} preferredClient={pageClient}/>
 <CustomModal isOpen={Boolean(removing)} onClose={()=>setRemoving(null)} onConfirm={remove} title={t('orderGroupRemoveOrder')} description={t('orderGroupRemoveConfirm')} confirmText={t('orderGroupRemoveOrder')} cancelText={t('cancel')} direction={direction}/>
 <NotifyClientDialog target={notifying} onClose={()=>setNotifying(null)}/>
 <UnsavedChangesDialog open={guard.showUnsavedDialog} onConfirm={guard.handleUnsavedConfirm} onCancel={guard.handleUnsavedCancel}/>
 </>;
}
