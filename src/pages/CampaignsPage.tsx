import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { Plus, Sparkles, Mail, MessageSquare, LayoutGrid, Rows3 } from 'lucide-react';
import { toast } from 'sonner';
import { ListPageHeader } from '@/components/list-page-header';
import { SiteHeader } from '@/components/site-header';
import { TableListLayout, TableListPageContent } from '@/components/table-list-layout';
import { TableFiltersBar } from '@/components/table-filters-bar';
import { CampaignCardsGrid } from '@/components/campaigns/CampaignCardsGrid';
import { LOW_BALANCE, useLowBalanceToast } from '@/components/client-messages/LowBalanceCard';
import { CampaignEditor, type CampaignCatalog, type CampaignDeliveries, type CampaignTestTarget } from '@/components/campaigns/campaign-editor';
import { TableRow, TableCell, TableHead } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { useUser } from '@/contexts/UserContext';
import { usePrysmAgent } from '@/contexts/PrysmAgentContext';
import { useAgentDraft } from '@/lib/agent-page-context';
import { useAppLocale } from '@/localization/use-app-locale';
import { LoadError } from '@/components/LoadError';
import { UnsavedChangesDialog } from '@/components/unsaved-changes-dialog';
import { useUnsavedChanges } from '@/hooks/shared/useUnsavedChanges';
import { campaignApi, blankCampaign, money, type CampaignDraft, type CampaignInsights, type Condition, type Quote, type Run } from '@/lib/campaigns';

type CampaignView = 'table' | 'cards';
function readCampaignView():CampaignView {
  try { return localStorage.getItem('campaigns.view')==='cards'?'cards':'table'; }
  catch { return 'table'; }
}
export default function CampaignsPage() {
  const { t, i18n } = useTranslation();
  const { direction } = useAppLocale();
  const locale = i18n.language.split('-')[0];
  const { currentClinic, currentUser } = useUser();
  const agent = usePrysmAgent();
  const navigate = useNavigate();
  const search = useSearch({strict:false}) as {campaign?:number};
  const [items,setItems] = useState<CampaignDraft[]>([]);
  const [draft,setDraft] = useState<CampaignDraft | null>(null);
  const [catalog,setCatalog] = useState<CampaignCatalog | null>(null);
  const runKey=useRef(crypto.randomUUID());
  const previousAgentRun=useRef<string | null>(null);
  const [quote,setQuote] = useState<Quote | null>(null);
  const [runs,setRuns] = useState<Run[]>([]);
  const [tab,setTab] = useState('audience');
  const [loading,setLoading] = useState(true);
  const [busy,setBusy] = useState(false);
  const [failed,setFailed] = useState<{list?:boolean;catalog?:boolean;campaign?:boolean}>({});
  const [attempt,setAttempt] = useState(0);
  const [runsFailed,setRunsFailed] = useState(false);
  const [dirty,setDirty] = useState(false);
  const [query,setQuery] = useState('');
  const [view,setView] = useState<CampaignView>(readCampaignView);
  const [confirm,setConfirm] = useState(false);
  const [retryRun,setRetryRun] = useState<string | null>(null);
  const [previewError,setPreviewError] = useState(false);
  const operation = useRef(false);
  const testRunKey = useRef({fingerprint:'',key:''});
  const editorSession = useRef(0);
  const loadedCampaign = useRef<number | undefined>(undefined);
  const openClinic = useRef(currentClinic?.id);openClinic.current=currentClinic?.id;
  // The list row a campaign was opened from, shown until the stored campaign arrives.
  const openedRow = useRef<CampaignDraft | null>(null);
  const latestDraft = useRef(draft);latestDraft.current=draft;
  const [kind,setKind] = useState('once');
  const [start,setStart] = useState('');
  const [days,setDays] = useState(1);
  const [maxCost,setMaxCost] = useState('');
  const [zone,setZone] = useState('Asia/Jerusalem');
  const [runDetails,setRunDetails] = useState<CampaignDeliveries | null>(null);
  const deliveryRequest = useRef(0);
  useAgentDraft('campaign',()=>draft);
  const tr = (key:string) => t(`campaign.${key}`);
  const canManage = (currentUser?.role_level || 1) >= 3;
  const refresh = useCallback(async () => {
    const clinicId=currentClinic?.id;
    if (!clinicId) return;
    try { const data = await campaignApi<CampaignDraft[]>(`/campaigns/?clinic_id=${clinicId}&locale=${locale}`); if(openClinic.current!==clinicId)return; setItems(data); setFailed(old=>({...old,list:false})); }
    catch { if(openClinic.current===clinicId)setFailed(old=>({...old,list:true})); } finally { setLoading(false); }
  },[currentClinic?.id,locale]);
  const untouched = !draft?.id&&JSON.stringify(draft)===JSON.stringify(blankCampaign(draft?.locale||locale,draft?.clinic_id));
  const unsaved = !!draft&&dirty&&!untouched;
  const guard = useUnsavedChanges({getSerializedState:()=>JSON.stringify(unsaved||null),isEditing:unsaved,isNewMode:false});
  // A saved campaign always reads as `null`, so one baseline is enough.
  useEffect(() => guard.setBaseline(),[]);
  const [insights,setInsights] = useState<Record<number,CampaignInsights>>({});
  // Counting an audience is the heavy part of the page, so the list shows first and fills in three at a time.
  useEffect(() => {
    let active=true;
    const waiting=items.flatMap(item=>item.id&&item.status!=='archived'?[item.id]:[]);
    const next=async():Promise<void>=>{
      const id=waiting.shift();
      if(!active||!id)return;
      try {const value=await campaignApi<CampaignInsights>(`/campaigns/${id}/insights`);if(active)setInsights(old=>({...old,[id]:value}));}
      catch { /* An older server has no counts; the campaign still works without them. */ }
      return next();
    };
    void Promise.all([next(),next(),next()]);
    return ()=>{active=false;};
  },[items]);
  useEffect(() => { const run=agent?.runtime?.controller?.activeRunId||null;if(previousAgentRun.current&&!run)void refresh();previousAgentRun.current=run; },[agent?.runtime?.controller?.activeRunId,refresh]);
  // Another clinic closes the open campaign. Another display language only reloads the list.
  useEffect(() => { editorSession.current++; loadedCampaign.current=undefined; setDraft(null); setRunDetails(null); setQuote(null); setDirty(false); setItems([]); setLoading(true); },[currentClinic?.id]);
  useEffect(() => { void refresh(); },[refresh,attempt]);
  useEffect(() => { void campaignApi<CampaignCatalog>('/campaigns/catalog').then(value=>{setCatalog(value);setFailed(old=>({...old,catalog:false}));}).catch(()=>setFailed(old=>({...old,catalog:true}))); },[attempt]);
  useEffect(() => { if (!search.campaign) { editorSession.current++; loadedCampaign.current=undefined; setDraft(null); setQuote(null); setDirty(false); } },[search.campaign,currentClinic?.id]);
  useEffect(() => { let active=true; setFailed(old=>({...old,campaign:false})); if (search.campaign && loadedCampaign.current !== search.campaign) { editorSession.current++; setRunDetails(null); void campaignApi<CampaignDraft>(`/campaigns/${search.campaign}`).then(value=>{if(active&&loadedCampaign.current!==value.id&&value.clinic_id===currentClinic?.id){loadedCampaign.current=value.id;
      const row=openedRow.current?.id===value.id?openedRow.current:null;
      if(row&&row.revision===value.revision&&row.status===value.status)return;
      // What was typed before the stored campaign arrived stays in the form.
      const typed=row?Object.entries(latestDraft.current??{}).filter(([key,typedValue])=>typedValue!==row[key as keyof CampaignDraft]):[];
      setDraft({...value,...Object.fromEntries(typed)});setDirty(typed.length>0);setQuote(null);setPreviewError(false);
      const schedule=value.schedule;setKind(typeof schedule?.kind==='string'?schedule.kind:'once');setStart(typeof schedule?.start==='string'?schedule.start:'');setZone(typeof schedule?.timezone==='string'?schedule.timezone:'Asia/Jerusalem');setDays(Number(schedule?.days)||1);setMaxCost(value.max_cost==null?'':String(value.max_cost/1_000_000));
    }}).catch(()=>{if(active)setFailed(old=>({...old,campaign:true}));}); } return()=>{active=false;}; },[search.campaign,currentClinic?.id,attempt]);
  useEffect(() => {
    setRunsFailed(false);
    if (!draft?.id) return;
    let active = true;
    const update = () => void campaignApi<Run[]>(`/campaigns/${draft.id}/runs`).then(v=>{if(active){setRuns(v);setRunsFailed(false);}}).catch(()=>{if(active)setRunsFailed(true);});
    update(); const timer = window.setInterval(update,5000);
    return ()=>{active=false;window.clearInterval(timer);};
  },[draft?.id,attempt]);
  const lowBalanceToast=useLowBalanceToast();
  const act = async (fn:()=>Promise<void>) => {
    if (operation.current) return false;
    operation.current=true;setBusy(true);
    try { await fn();return true; }
    catch(e) { const code=e instanceof Error?e.message:'';if(code===LOW_BALANCE){setConfirm(false);lowBalanceToast();return false;}toast.error(i18n.exists(`campaign.${code}`)?tr(code):tr('error'));return false; }
    finally { operation.current=false;setBusy(false); }
  };
  const change = (value:Partial<CampaignDraft>) => {setDraft(old=>old?{...old,...value}:old);setQuote(null);setPreviewError(false);setDirty(true);};
  const conditions:Condition[] = (()=>{try{return JSON.parse(draft?.filters || '[]');}catch{return [];}})();
  const setConditions = (values:Condition[]) => change({filters:JSON.stringify(values)});
  const persistDraft = async () => {
    if (!draft) throw new Error('error');
    if (!dirty && draft.id) return draft;
    const session=editorSession.current;
    const value=await campaignApi<CampaignDraft>(draft.id?`/campaigns/${draft.id}`:'/campaigns/',draft,draft.id?'PUT':'POST');
    if(session===editorSession.current){loadedCampaign.current=value.id;setDraft(value);setDirty(false);setQuote(null);if(!draft.id){guard.allowNavigationRef.current=true;try{await navigate({to:'/campaigns',search:{campaign:value.id}});}finally{guard.allowNavigationRef.current=false;}}}
    return value;
  };
  const save = () => act(async()=>{await persistDraft();toast.success(tr('saved'));await refresh();});
  const preview = (retry: string | null = retryRun) => {
    const session=editorSession.current;
    setPreviewError(false);setQuote(null);
    return act(async()=>{
      try {
        const saved=await persistDraft();
        if(session!==editorSession.current)return;
        const value=await campaignApi<Quote>(`/campaigns/${saved.id}/preview`,{retry_run:retry});
        if(session!==editorSession.current)return;
        setQuote(value);runKey.current=crypto.randomUUID();setMaxCost(current=>current||String(value.total_cost/1_000_000));
      } catch(error) {if(session===editorSession.current)setPreviewError(true);throw error;}
    });
  };
  const changeTab = (value:string) => {setTab(value);if(value==='review'&&!quote&&!operation.current)void preview();};
  const select = (value:CampaignDraft) => {
    editorSession.current++;loadedCampaign.current=undefined;openedRow.current=value;setRetryRun(null);setDraft(value);setQuote(null);setPreviewError(false);setDirty(false);setTab('audience');setRunDetails(null);setRuns([]);
    const schedule=value.schedule;
    setKind(typeof schedule?.kind==='string'?schedule.kind:'once');setStart(typeof schedule?.start==='string'?schedule.start:'');
    setZone(typeof schedule?.timezone==='string'?schedule.timezone:'Asia/Jerusalem');setDays(Number(schedule?.days)||1);setMaxCost(value.max_cost==null?'':String(value.max_cost/1_000_000));
    void navigate({to:'/campaigns',search:{campaign:value.id}});
  };
  const send = () => act(async()=>{if(!draft?.id||!quote||dirty||quote.errors.length)return;await campaignApi(`/campaigns/${draft.id}/runs`,{quote:quote.quote,request_key:runKey.current,retry_run:retryRun});setQuote(null);setRetryRun(null);setConfirm(false);setTab('results');toast.success(tr('queuedNotice'));});
  const testPreview = useCallback(async(target:CampaignTestTarget) => {
    if(!draft?.id||dirty)throw new Error('quote_stale');
    return campaignApi<Quote>(`/campaigns/${draft.id}/preview`,{tests:[target]});
  },[draft?.id,dirty]);
  const testSend = async(target:CampaignTestTarget,testQuote:Quote) => {
    if(!draft?.id||dirty||!canManage||testQuote.errors.length||!Object.values(target).some(Boolean))return false;
    const fingerprint=JSON.stringify([draft.id,draft.revision,target]);
    if(testRunKey.current.fingerprint!==fingerprint)testRunKey.current={fingerprint,key:crypto.randomUUID()};
    const sent=await act(async()=>{await campaignApi(`/campaigns/${draft.id}/runs`,{quote:testQuote.quote,request_key:testRunKey.current.key,tests:[target]});toast.success(tr('queuedNotice'));});
    if(sent)testRunKey.current={fingerprint:'',key:''};
    return sent;
  };
  const activate = () => void act(async()=>{
    if(!draft||!canManage)return;
    const session=editorSession.current;
    const saved=await persistDraft();
    if(session!==editorSession.current)return;
    const approval=await campaignApi<Quote>(`/campaigns/${saved.id}/preview`,{});
    if(session!==editorSession.current)return;
    // A repeating campaign may have nobody to write to today and still be worth scheduling.
    const blocking=approval.errors.find(code=>code!=='no_recipients'||kind==='once');
    if(blocking)throw new Error(blocking);
    const value=await campaignApi<CampaignDraft>(`/campaigns/${saved.id}/schedule`,{revision:saved.revision,quote:approval.quote,schedule:{kind,start,timezone:zone,days},max_cost:Math.round(Number(maxCost)*1_000_000)});
    if(session===editorSession.current){setDraft(value);setQuote(null);await refresh();}
  });
  const pause = () => void act(async()=>{if(!draft?.id)return;const value=await campaignApi<CampaignDraft>(`/campaigns/${draft.id}/pause`,{});setDraft(value);setQuote(null);await refresh();});
  const archive = () => void act(async()=>{if(!draft?.id)return;await campaignApi(`/campaigns/${draft.id}`,undefined,'DELETE');setDraft(null);await refresh();});
  const openDeliveries = (runId:string, page=1) => void act(async()=>{
    if(!draft?.id)return;
    const session=editorSession.current, request=++deliveryRequest.current;
    const rows=await campaignApi<CampaignDeliveries>(`/campaigns/${draft.id}/runs/${runId}/deliveries?offset=${(page-1)*50}`);
    if(session===editorSession.current&&request===deliveryRequest.current)setRunDetails({...rows,runId,page});
  });
  const closeDraft = () => guard.handleNavigationAttempt(()=>{editorSession.current++;loadedCampaign.current=undefined;setDraft(null);setDirty(false);void navigate({to:'/campaigns',search:{}});});
  const createWithAi = () => {agent?.openCampaignDraft(tr('prompt'));};
  const visibleItems=items.filter(c=>c.name.toLowerCase().includes(query.trim().toLowerCase()));
  const emptyList=failed.list&&!items.length?<LoadError onRetry={()=>setAttempt(value=>value+1)}/>:tr(items.length?'noMatches':'empty');
  const listToolbar={compact:true,searchValue:query,onSearchChange:setQuery,searchPlaceholder:tr('search'),inlineControls:
    <ToggleGroup type="single" variant="outline" dir={direction} value={view} aria-label={tr('view')} onValueChange={value=>{
      if(value!=='table'&&value!=='cards')return;
      setView(value);
      try {localStorage.setItem('campaigns.view',value);} catch { /* Keep the session choice when storage is unavailable. */ }
    }}>
      <ToggleGroupItem value="table" title={tr('tableView')} aria-label={tr('tableView')}><Rows3 className="size-4" aria-hidden="true"/></ToggleGroupItem>
      <ToggleGroupItem value="cards" title={tr('cardView')} aria-label={tr('cardView')}><LayoutGrid className="size-4" aria-hidden="true"/></ToggleGroupItem>
    </ToggleGroup>};
  return <><SiteHeader title={draft?.name || tr('title')} parentTitle={draft ? tr('title') : undefined} parentLink={draft ? "/campaigns" : undefined} hasUnsavedChanges={unsaved}/><TableListPageContent>
    {(failed.campaign||failed.catalog||(failed.list&&items.length>0))&&<LoadError className="mb-3" onRetry={()=>setAttempt(value=>value+1)}/>}
    {!draft?<div className="flex min-h-0 flex-1 flex-col gap-2.5">
      <ListPageHeader title={tr('title')} actions={<><Button variant="outline" onClick={createWithAi} disabled={!agent?.available||agent.pending||Boolean(agent.runtime?.controller?.activeRunId)||!canManage}>{tr('ai')}<Sparkles className="size-4"/></Button><Button disabled={!canManage} onClick={()=>{editorSession.current++;setKind('once');setStart('');setDays(1);setZone('Asia/Jerusalem');setMaxCost('');setRetryRun(null);setPreviewError(false);setDraft(blankCampaign(locale,currentClinic?.id));setDirty(true);setQuote(null);setRuns([]);setTab('audience');}}>{tr('new')}<Plus className="size-4"/></Button></>} className="mb-1" />
      {view==='cards'?<><TableFiltersBar {...listToolbar}/><CampaignCardsGrid items={visibleItems} insights={insights} loading={loading} emptyMessage={emptyList} onOpen={select}/></>:<TableListLayout loading={loading} columnCount={6} toolbar={listToolbar}
        header={<TableRow>{['name','channel','status','reachable','returned','next_run'].map(k=><TableHead key={k}>{tr(k)}</TableHead>)}</TableRow>} emptyState={!loading&&!visibleItems.length?emptyList:undefined}>
        {visibleItems.map(c=><TableRow key={c.id}><TableCell><button className="text-start font-medium" onClick={()=>select(c)}>{c.name}</button></TableCell><TableCell><div className="flex flex-wrap gap-3 text-sm text-muted-foreground">{c.email_enabled&&<span className="inline-flex items-center gap-1"><Mail className="size-4"/>{tr('email')}</span>}{c.sms_enabled&&<span className="inline-flex items-center gap-1"><MessageSquare className="size-4"/>{tr('sms')}</span>}</div></TableCell><TableCell><Badge variant="secondary">{tr(c.status||'needs_review')}</Badge></TableCell><TableCell className="tabular-nums">{insights[c.id!]?t('campaign.reachableOf',{reachable:insights[c.id!].reachable,matched:insights[c.id!].matched}):'—'}</TableCell><TableCell className="tabular-nums">{insights[c.id!]?.contacted?t('campaign.returnedOf',{returned:insights[c.id!].returned,contacted:insights[c.id!].contacted}):'—'}</TableCell><TableCell dir="ltr">{c.next_run?new Date(c.next_run).toLocaleString(locale):'—'}</TableCell></TableRow>)}
      </TableListLayout>}
    </div>:<CampaignEditor
      draft={draft} insights={draft.id?insights[draft.id]:undefined} catalog={catalog} tab={tab} busy={busy} dirty={dirty} canManage={canManage}
      quote={quote} previewError={previewError} runs={runs} onRetryRuns={runsFailed?()=>setAttempt(value=>value+1):undefined} deliveries={runDetails} conditions={conditions}
      kind={kind} start={start} days={days} maxCost={maxCost} zone={zone}
      onTabChange={changeTab} onChange={change} onConditions={setConditions} onBack={closeDraft} onSave={save} onPreview={()=>void preview()}
      onRequestSend={()=>setConfirm(true)} onActivate={activate} onKindChange={setKind} onStartChange={setStart} onDaysChange={setDays}
      onMaxCostChange={setMaxCost} onZoneChange={setZone}
      onTestPreview={testPreview} onTestSend={testSend}
      onPause={pause} onArchive={archive}
      onRetry={(runId)=>{setRetryRun(runId);setQuote(null);setTab('review');void preview(runId);}}
      onCancelRun={(runId)=>void act(async()=>{if(!draft.id)return;await campaignApi(`/campaigns/${draft.id}/runs/${runId}/cancel`,{});})}
      onOpenDeliveries={openDeliveries}
      onDeliveryPageChange={(page)=>{if(runDetails?.runId)openDeliveries(runDetails.runId,page);}}
    />}
    <Dialog open={confirm} onOpenChange={setConfirm}><DialogContent dir={direction}><DialogHeader><DialogTitle>{tr('confirm')}</DialogTitle><DialogDescription>{tr('confirmText')}</DialogDescription></DialogHeader><p>{tr('email')}: {quote?.emails} · {tr('sms')}: {quote?.sms} · {money(quote?.total_cost||0,locale)}</p><DialogFooter><Button variant="outline" onClick={()=>setConfirm(false)}>{tr('cancel')}</Button><Button disabled={busy} onClick={send}>{tr('send')}</Button></DialogFooter></DialogContent></Dialog>
    <UnsavedChangesDialog open={guard.showUnsavedDialog&&unsaved} onConfirm={guard.handleUnsavedConfirm} onCancel={guard.handleUnsavedCancel}/>
  </TableListPageContent></>;
}
