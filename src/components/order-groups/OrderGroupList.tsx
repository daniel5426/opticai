import { ClinicTableHead, ClinicTableCell } from "@/components/RecordClinicColumn";
import { useCompanyClinicFilter } from "@/hooks/client/useCompanyClinicFilter";
import { importedOrderName } from "@/lib/opticplus-cards";
import React, {useEffect,useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {Link,useNavigate} from '@tanstack/react-router';
import {ClientSearchFields} from '@/components/client-search-fields';
import {EMPTY_CLIENT_SEARCH,clientSearchExportFields,hasClientSearch,useClientSearchFields,type ClientSearchFields as ClientSearchValues} from '@/lib/client-search-fields';
import {useTranslation} from 'react-i18next';
import {ORDER_STATUS_OPTIONS} from '@/lib/order-status';
import {SortableTableHead} from '@/components/sortable-table-head';
import {ActiveColumnFilters,ClinicFilterDefault,ColumnFiltersProvider,FilterableHeaderLabel,useColumnFilterState} from '@/components/column-filter';
import {serializeColumnFilters,type ColumnFilterDefinition,type ColumnFilters} from '@/lib/column-filters';
import {Trash2,Eye,ChevronDown} from 'lucide-react';
import {loadOrderGroupCapabilities,type OrderGroup} from '@/lib/order-groups';
import {apiClient} from '@/lib/api-client';
import { orderNumber } from '@/lib/order-number';
import {loadOrderList,loadLegacyOrderCount,removeOrderListRow,type OrderListPage} from '@/lib/order-list-compat';
import {onBillingPaymentsChanged} from '@/lib/billing-events';
import {useAppLocale} from '@/localization/use-app-locale';
import {useUser} from '@/contexts/UserContext';
import {Button} from '@/components/ui/button';
import {TableRow,TableHead,TableCell} from '@/components/ui/table';
import {TableListLayout} from '@/components/table-list-layout';
import {CustomModal} from '@/components/ui/custom-modal';
import {AddOrderMenu} from './AddOrderMenu';
import {OrderGroupPaymentCell} from './OrderGroupPaymentCell';
import {LoadError} from '@/components/LoadError';
import {OrderRowPrintButton} from './OrderRowPrintButton';
import {NotifyClientButton} from '@/components/client-messages/NotifyClientButton';
import {useLatestOrderMessages} from '@/lib/client-messages';
import {toast} from 'sonner';
import { clientFullName } from "@/lib/client-name";

export function useOrderGroupCapabilities(enabled=true) {
 return useQuery({queryKey:['order-group-capabilities'],enabled,staleTime:60000,queryFn:loadOrderGroupCapabilities});
}
export function OrderGroupList({clientId,enabled=true,clientSearchFields,onClientSearchFieldsChange}:{clientId?:number;enabled?:boolean;
 /** The orders page passes its URL's client search fields; without them the fields are hidden. */
 clientSearchFields?:ClientSearchValues;onClientSearchFieldsChange?:(fields:ClientSearchValues)=>void}) {
 const {t}=useTranslation();const {locale,direction}=useAppLocale();const {currentClinic,currentUser}=useUser();const navigate=useNavigate();const cache=useQueryClient();
 const capabilities=useOrderGroupCapabilities(enabled);const backend=capabilities.data?.available?'groups':'legacy';
 const [kind,setKind]=useState('all'),[status,setStatus]=useState('all'),[sort,setSort]=useState({key:'date',direction:'desc' as 'asc'|'desc'});
 const statusKeys=['orderGroupStatusProduction','orderGroupStatusLenses','orderGroupStatusFrame','orderGroupStatusShipping','orderGroupStatusCollection','orderGroupStatusDelivered'];
 const statusLabel=(value:string)=>{const index=ORDER_STATUS_OPTIONS.indexOf(value as any);return index>=0?t(statusKeys[index]):value};
 const [page,setPage]=useState(1),[search,setSearch]=useState(''),[q,setQ]=useState('');
 const columnFilterState=useColumnFilterState(undefined,undefined);const filters=serializeColumnFilters(columnFilterState.filters);
 const setColumnFilters=(next:ColumnFilters)=>{columnFilterState.setFilters(next);setPage(1)};
 const columnFilterDefinitions=React.useMemo<ColumnFilterDefinition[]>(()=>[{key:'clinic',label:t('companyClients.clinic'),kind:'options'},{key:'number',label:t('orderGroupOrderNumber'),kind:'text',placeholder:t('columnFilters.fullNumberPlaceholder')},{key:'date',label:t('orderGroupGroupDate'),kind:'date'},{key:'clients',label:t('orderGroupClients'),kind:'text'},{key:'kinds',label:t('orderGroupKinds'),kind:'options',options:[{value:'regular',label:t('orderGroupGlasses')},{value:'contact',label:t('orderGroupContact')},{value:'products',label:t('orderGroupProducts')}]},{key:'status',label:t('orderGroupStatus'),kind:'options',options:ORDER_STATUS_OPTIONS.map(value=>({value,label:statusLabel(value)}))},{key:'payer',label:t('orderGroupPayer'),kind:'text'},{key:'balance',label:t('orderGroupBalance'),kind:'options',options:[{value:'paid',label:t('orderGroupPaid')},{value:'partial',label:t('orderGroupPartiallyPaid')},{value:'unpaid',label:t('orderGroupUnpaid')}]}],[t]);const [removing,setRemoving]=useState<OrderGroup|null>(null);const [expanded,setExpanded]=useState<Set<number>>(()=>new Set());const [deleting,setDeleting]=useState(false);
 useEffect(()=>{const timer=setTimeout(()=>{setQ(search);setPage(1)},300);return()=>clearTimeout(timer)},[search]);
 // The orders page keeps the client fields in its URL; a client's own orders tab needs none.
 const showClientFields=Boolean(!clientId&&clientSearchFields&&onClientSearchFieldsChange)&&backend==='groups';
 const clientFields=showClientFields&&clientSearchFields?clientSearchFields:EMPTY_CLIENT_SEARCH;
 const clientSearch=useClientSearchFields(clientFields,fields=>{onClientSearchFieldsChange?.(fields);setPage(1)});
 const clinicFilter = useCompanyClinicFilter(Boolean(clientId), columnFilterState.filters.clinic);
 const selectedClinicId = clinicFilter.clinicId;
 useEffect(()=>setPage(1),[selectedClinicId,clientId]);
 const query=useQuery<OrderListPage>({queryKey:['order-groups',currentUser?.company_id,selectedClinicId,clientId,page,q,kind,status,sort.direction,backend,filters,clientFields],enabled:enabled&&Boolean(currentClinic?.id)&&Boolean(capabilities.data),queryFn:()=>loadOrderList(backend,{clinicId:selectedClinicId,clientId,page,q,kind,status,direction:sort.direction,filters,clientFields})});
 const count=useQuery({queryKey:['order-group-count',currentUser?.company_id,selectedClinicId,q,kind,status,filters],enabled:enabled&&backend==='legacy'&&!clientId&&query.data?.total===null,queryFn:()=>loadLegacyOrderCount({clinicId:selectedClinicId,page,q,kind,status,direction:sort.direction,filters})});
 useEffect(()=>onBillingPaymentsChanged(()=>{void cache.invalidateQueries({queryKey:['order-groups']});void cache.invalidateQueries({queryKey:['order-group-count']});void cache.invalidateQueries({queryKey:['order-group-quick-payment']})}),[cache]);
 const open=(group:OrderGroup)=>{const target=clientId||group.payer_client_id||group.entries[0]?.order.client_id;if(target)navigate({to:'/clients/$clientId/orders/$orderId',params:{clientId:String(target),orderId:group.legacy_order?String(group.legacy_order.id):`group-${group.id}`},search:{type:group.legacy_order?.kind==='contact'?'contact':undefined} as any})};
 const openEntry=(group:OrderGroup,entry:OrderGroup['entries'][number])=>{const target=entry.order.client_id||clientId;if(target)navigate({to:'/clients/$clientId/orders/$orderId',params:{clientId:String(target),orderId:`group-${group.id}`},search:{entry:entry.id} as any})};
 const toggle=(id:number)=>setExpanded(previous=>{const next=new Set(previous);if(next.has(id))next.delete(id);else next.add(id);return next});
 const formatDate=(value?:string)=>value?new Date(`${String(value).slice(0,10)}T12:00:00`).toLocaleDateString(locale==='he'?'he-IL':locale==='fr'?'fr-FR':'en-US'):'';
 const entryName=(entry:OrderGroup['entries'][number])=>importedOrderName(t,entry.order.type)||t(entry.kind==='regular'?'orderGroupGlasses':'orderGroupContact');
 const entryStatus=(entry:OrderGroup['entries'][number])=>entry.kind==='contact'?entry.order.order_status:entry.order.order_data?.details?.order_status;
 const latestMessage=useLatestOrderMessages((query.data?.items??[]).flatMap(group=>group.entries).map(entry=>({kind:entry.kind,id:entry.order.id})));
 const notifyButton=(entry:OrderGroup['entries'][number])=><NotifyClientButton kind={entry.kind} orderId={entry.order.id} latest={latestMessage(entry.kind,entry.order.id)}/>;
 // A collapsed group is one notice only when every order is for the same client and at the same status.
 const sharedNotice=(group:OrderGroup)=>group.entries.length>0&&group.entries.every(entry=>entry.order.client_id===group.entries[0].order.client_id&&entryStatus(entry)===entryStatus(group.entries[0]));
 const remove=async()=>{if(!removing)return;setDeleting(true);try{await removeOrderListRow(backend,removing);setRemoving(null);if(query.data?.items.length===1&&page>1)setPage(page-1);await cache.invalidateQueries({queryKey:['order-groups']});await cache.invalidateQueries({queryKey:['order-group-count']});await cache.invalidateQueries({queryKey:['client']})}catch{toast.error(t('orderGroupConflict'))}finally{setDeleting(false)}};
 const clientLink=(group:OrderGroup,id:number)=>{const client=group.clients.find(client=>client.id===id);return client?<Link to="/clients/$clientId" params={{clientId:String(id)}} search={{tab:'orders'}} className="rounded-sm text-blue-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={event=>event.stopPropagation()}>{clientFullName(client)}</Link>:null};
 const headerSelects = [
   {
     key: 'kind', columnKey: 'kinds', showInColumn: backend === 'legacy',
     value: kind, onChange: (value: string) => { setKind(value); setPage(1); },
     placeholder: t('orderGroupKinds'),
     options: [{ value: 'all', label: t('orderGroupAllKinds') }, { value: 'regular', label: t('orderGroupGlasses') }, { value: 'contact', label: t('orderGroupContact') }, ...(backend === 'groups' ? [{ value: 'products', label: t('orderGroupProducts') }] : [])],
   },
   {
     key: 'status', columnKey: 'status', showInColumn: backend === 'legacy',
     value: status, onChange: (value: string) => { setStatus(value); setPage(1); },
     placeholder: t('orderGroupStatus'),
     options: [{ value: 'all', label: t('orderGroupAllStatuses') }, ...ORDER_STATUS_OPTIONS.map(value => ({ value, label: statusLabel(value) }))],
   },
 ];
 const headerClass='text-start';
 return <ClinicFilterDefault clinicId={clientId ? undefined : clinicFilter.currentClinicId}><ColumnFiltersProvider filters={columnFilterState.filters} definitions={backend==='groups'?columnFilterDefinitions:columnFilterDefinitions.slice(0,1)} onChange={setColumnFilters} headerSelects={headerSelects}><TableListLayout fillHeight columnCount={8} loading={capabilities.isPending||query.isLoading}
 emptyState={!capabilities.isError&&!query.isError&&!query.data?.items.length?t('orderGroupNone'):undefined}
 toolbar={{filterSummary:<ActiveColumnFilters/>,exportConfig:!clientId?{table:'orders',clinicId:selectedClinicId,sort:`date_${sort.direction}`,columnFilters:filters,clientFields:clientSearchExportFields(clientFields)}:undefined,hasActiveFilters:Boolean(search.trim())||(showClientFields&&hasClientSearch(clientSearch.values)),onReset:()=>{setSearch('');setQ('');setPage(1);clientSearch.clear()},searchValue:search,
searchFields:showClientFields?<ClientSearchFields values={clientSearch.values} onChange={clientSearch.setField}/>:undefined,
onSearchChange:setSearch,
searchPlaceholder:t('orderGroupSearch'),
actions:<AddOrderMenu clientId={clientId} products={backend==='groups'} disabled={!capabilities.data||(currentUser?.role_level||1)<2}/>}}
 header={<TableRow><TableHead className={headerClass}><FilterableHeaderLabel filterKey="number">{t('orderGroupOrderNumber')}</FilterableHeaderLabel></TableHead><SortableTableHead className={headerClass} sortKey="date" sort={sort} onSortChange={value=>{setSort(value);setPage(1)}}>{t('orderGroupGroupDate')}</SortableTableHead><ClinicTableHead /><TableHead className={headerClass}><FilterableHeaderLabel filterKey="clients">{t('orderGroupClients')}</FilterableHeaderLabel></TableHead><TableHead className={headerClass}><FilterableHeaderLabel filterKey="kinds">{t('orderGroupKinds')}</FilterableHeaderLabel></TableHead><TableHead className={headerClass}><FilterableHeaderLabel filterKey="status">{t('orderGroupStatus')}</FilterableHeaderLabel></TableHead><TableHead className={headerClass}><FilterableHeaderLabel filterKey="payer">{t('orderGroupPayer')}</FilterableHeaderLabel></TableHead><TableHead className={headerClass}><FilterableHeaderLabel filterKey="balance">{t('orderGroupBalance')}</FilterableHeaderLabel></TableHead><TableHead className={headerClass}/></TableRow>}
 pagination={{page,pageSize:25,total:query.data?.total??count.data??null,hasMore:query.data?.hasMore,loading:capabilities.isPending||query.isFetching,onPageChange:setPage}}>
 {(capabilities.isError||query.isError)?<TableRow><TableCell colSpan={9}><LoadError message={t('orderGroupLoadError')} onRetry={()=>void (capabilities.isError?capabilities:query).refetch()}/></TableCell></TableRow>:query.data?.items.map(group=>{const isGroup=!group.legacy_order&&group.entries.length>1;const isOpen=isGroup&&expanded.has(group.id);return <React.Fragment key={`${group.legacy_order?.kind||'group'}:${group.id}`}><TableRow className={`cursor-pointer ${isOpen?'bg-muted/40 hover:bg-muted/50':''}`} onClick={()=>open(group)}><TableCell className="px-3 py-2 tabular-nums whitespace-nowrap">{group.entries.map(entry=>orderNumber(entry.order)).filter(Boolean).join(', ')}</TableCell><TableCell className="px-3 py-2 whitespace-nowrap">{group.opened_date?new Date(`${group.opened_date}T12:00:00`).toLocaleDateString(locale==='he'?'he-IL':locale==='fr'?'fr-FR':'en-US'):''}</TableCell><ClinicTableCell clinicId={group.clinic_id}/><TableCell className="px-3 py-2">{Array.from(new Set(group.entries.map(entry=>entry.order.client_id))).map((id,index)=><React.Fragment key={id}>{index>0?', ':''}{clientLink(group,id)}</React.Fragment>)}</TableCell><TableCell className="px-3 py-2">{isGroup?<button type="button" aria-expanded={isOpen} aria-label={t(isOpen?'orderGroupCollapse':'orderGroupExpand')} onClick={event=>{event.stopPropagation();toggle(group.id)}} className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${isOpen?'border-primary/30 bg-primary/10 text-primary':'bg-background hover:bg-muted'}`}><ChevronDown className={`size-3.5 transition-transform duration-200 ${isOpen?'rotate-180':''}`}/>{t('orderGroupEntryCount',{count:group.entries.length})}</button>:group.entries.map(entryName).join(', ')}</TableCell><TableCell className="px-3 py-2"><div className="flex items-center gap-1"><span>{Array.from(new Set(group.entries.map(entry=>entry.kind==='contact'?entry.order.order_status:entry.order.order_data?.details?.order_status))).filter(Boolean).map(value=>statusLabel(value as string)).join(', ')}</span>{sharedNotice(group)&&notifyButton(group.entries[0])}</div></TableCell><TableCell className="px-3 py-2">{clientLink(group,group.payer_client_id)}</TableCell><TableCell className="px-3 py-2 tabular-nums whitespace-nowrap"><OrderGroupPaymentCell group={group} backend={backend}/></TableCell><TableCell className="px-3 py-2"><div className="flex items-center gap-2"><Button variant="ghost" size="icon-sm" aria-label={t('orderGroupOpen')} title={t('orderGroupOpen')} onClick={event=>{event.stopPropagation();open(group)}}><Eye className="size-4"/></Button><OrderRowPrintButton entries={group.entries} label={t(isGroup?'orderGroupPrintAll':'orderGroupPrint')}/><Button variant="ghost" size="icon-sm" aria-label={t('orderGroupDelete')} disabled={!capabilities.data||(currentUser?.role_level||1)<2} onClick={event=>{event.stopPropagation();setRemoving(group)}}><Trash2 className="h-4 w-4 text-red-600"/></Button></div></TableCell></TableRow>{isOpen&&group.entries.map((entry,index)=><TableRow key={entry.id??`position-${entry.position}`} className="bg-muted/20 hover:bg-muted/40 cursor-pointer text-sm" onClick={()=>openEntry(group,entry)}><TableCell className="text-muted-foreground px-3 py-2 tabular-nums whitespace-nowrap">{orderNumber(entry.order)}</TableCell><TableCell className="text-muted-foreground relative px-3 py-2 whitespace-nowrap"><span aria-hidden="true" className={`bg-primary/30 absolute start-5 w-px ${index===group.entries.length-1?'top-0 h-1/2':'inset-y-0'}`}/><span aria-hidden="true" className="bg-primary/30 absolute start-5 top-1/2 h-px w-3"/><span className="ps-6">{formatDate(entry.order.order_date)}</span></TableCell><TableCell/><TableCell className="px-3 py-2">{clientLink(group,entry.order.client_id)}</TableCell><TableCell className="px-3 py-2 font-medium">{entryName(entry)}</TableCell><TableCell className="text-muted-foreground px-3 py-2"><div className="flex items-center gap-1"><span>{entryStatus(entry)?statusLabel(entryStatus(entry)):''}</span>{notifyButton(entry)}</div></TableCell><TableCell/><TableCell/><TableCell className="px-3 py-2"><div className="flex items-center gap-2"><Button variant="ghost" size="icon-sm" aria-label={t('orderGroupOpenEntry')} title={t('orderGroupOpenEntry')} onClick={event=>{event.stopPropagation();openEntry(group,entry)}}><Eye className="size-4"/></Button><OrderRowPrintButton entries={[entry]} label={t('orderGroupPrint')}/></div></TableCell></TableRow>)}</React.Fragment>})}
 </TableListLayout>
 <CustomModal isOpen={Boolean(removing)} onClose={()=>setRemoving(null)} onConfirm={()=>void remove()} isLoading={deleting} title={t('orderGroupDelete')} description={t('orderGroupDeleteConfirm')} confirmText={t('orderGroupDelete')} cancelText={t('cancel')} direction={direction}/>
 </ColumnFiltersProvider></ClinicFilterDefault>;
}
