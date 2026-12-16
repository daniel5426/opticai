import React from 'react';
import { useTranslation } from 'react-i18next';
import { useUser } from '@/contexts/UserContext';
import { useAppLocale } from '@/localization/use-app-locale';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableHeader, TableHead, TableRow, TableBody, TableCell } from '@/components/ui/table';
import { campaignApi, money, type MessagingSummary, type Topup, type UsageRow, type ClinicMessaging } from '@/lib/campaigns';
import { toast } from 'sonner';
import { MessagingTopupDialog } from './MessagingTopupDialog';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { CampaignHint } from '@/components/campaigns/campaign-form-controls';
import { CircleAlert, Info, Plus, Wallet, Mail, MessageSquare } from 'lucide-react';

type LedgerRow={id:string;kind:string;amount:number;created_at:string};
export function MessagingTab({ company = false, returnedTopupId, startTopup = false, onTopupStarted }: { company?: boolean; returnedTopupId?: string; startTopup?: boolean; onTopupStarted?: () => void }) {
  const {t,i18n}=useTranslation();const {direction}=useAppLocale();const {currentClinic}=useUser();
  const locale=i18n.language.split('-')[0];const tr=(k:string)=>t(`campaign.${k}`);
  const [summary,setSummary]=React.useState<MessagingSummary|null>(null);
  const [usage,setUsage]=React.useState<{total:number;items:UsageRow[]}>({total:0,items:[]});
  const topupIntent=React.useRef<{amount:number;key:string}|null>(null);
  const [choosing, setChoosing] = React.useState(false);
  const [customTopup, setCustomTopup] = React.useState('');
  const customTopupId = React.useId();
  const [checkout, setCheckout] = React.useState<{ payment: Topup; sameTab?: boolean } | null>(null);
  const [returnCheck, setReturnCheck] = React.useState<{ id: string; status: 'paid' | 'pending' } | null>(null);
  const [payments,setPayments]=React.useState<Topup[]>([]);const [ledger,setLedger]=React.useState<LedgerRow[]>([]);
  const [error,setError]=React.useState(false);const [busy,setBusy]=React.useState(false);const [page,setPage]=React.useState(0);
  const [threshold,setThreshold]=React.useState('');
  const thresholdId=React.useId();
  const [range,setRange]=React.useState(30);const [tab,setTab]=React.useState('usage');
  const query=company?'':`clinic_id=${currentClinic?.id||0}&`;
  const refresh=React.useCallback(async()=>{
    if(!company&&!currentClinic?.id)return;
    try {
      const [value,rows]=await Promise.all([campaignApi<MessagingSummary>(`/messaging/summary?${query}`),campaignApi<{total:number;items:UsageRow[]}>(`/messaging/usage?${query}offset=${page*25}&start=${encodeURIComponent(new Date(Date.now()-range*86400000).toISOString())}`)]);
      value.included??={email:{limit:value.allowance,used:value.used,reserved:value.held,remaining:Math.max(0,value.allowance-value.used-value.held)},sms:{limit:0,used:0,reserved:0,remaining:0}};
      value.eligible_clinics??=0;
      setSummary(value);setUsage(rows);setError(false);
      if(value.can_pay){const [p,l]=await Promise.all([campaignApi<Topup[]>('/messaging/topups'),campaignApi<{items:LedgerRow[]}>('/messaging/ledger')]);setPayments(p);setLedger(l.items);}
    } catch{setError(true);}
  },[company,currentClinic?.id,query,page,range]);
  React.useEffect(()=>{void refresh();const timer=window.setInterval(()=>void refresh(),30000);return()=>window.clearInterval(timer);},[refresh]);
  // A "top up" link from elsewhere lands on the amount choice; clearing the link keeps it from reopening later.
  const canPay = summary?.can_pay;
  React.useEffect(() => {
    if (!startTopup || canPay === undefined) return;
    if (canPay) setChoosing(true);
    onTopupStarted?.();
  }, [startTopup, canPay, onTopupStarted]);
  const refreshRef = React.useRef(refresh);
  refreshRef.current = refresh;
  React.useEffect(() => {
    if (!returnedTopupId || !summary?.can_pay) return;
    let active = true;
    setTab('payments');
    setCheckout(null);
    const timer = window.setTimeout(async () => {
      try {
        const result = await campaignApi<Topup>(`/messaging/topups/${returnedTopupId}/reconcile`, {});
        if (active) setReturnCheck({ id: returnedTopupId, status: result.status === 'paid' ? 'paid' : 'pending' });
      } catch {
        if (active) setReturnCheck({ id: returnedTopupId, status: 'pending' });
      }
      if (active) void refreshRef.current();
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [returnedTopupId, summary?.can_pay]);
  const act=async(fn:()=>Promise<void>)=>{setBusy(true);try{await fn();await refresh();}catch{toast.error(tr('error'));}finally{setBusy(false);}};
  const topup = (amount: number) => void act(async () => {
    if (topupIntent.current?.amount !== amount) topupIntent.current = { amount, key: crypto.randomUUID() };
    const row = await campaignApi<Topup>('/messaging/topups', {
      amount_minor: amount,
      request_key: topupIntent.current.key,
      locale,
      return_surface: window.electronAPI?.onMessagingTopupReturn ? 'desktop' : 'web',
      return_workspace: company ? 'company' : 'clinic',
    });
    setChoosing(false);
    setTab('payments');
    if (row.payment_url) {
      topupIntent.current = null;
      setCheckout({ payment: row, sameTab: true });
    } else if (['failed', 'expired'].includes(row.status)) {
      topupIntent.current = null;
      toast.error(tr('payment_failed'));
    } else {
      toast.info(tr('payment_pending'));
    }
  });
  const returnIsPaid = payments.some(payment => payment.id === returnedTopupId && payment.status === 'paid');
  const checkedStatus = returnCheck && returnCheck.id === returnedTopupId ? returnCheck.status : 'checking';
  const returnStatus = returnIsPaid ? 'paid' : checkedStatus;
  const [shekels, agorot = ''] = customTopup.trim().split(/[.,]/);
  const customMinor = /^\d+(?:[.,]\d{0,2})?$/.test(customTopup.trim())
    ? Number(shekels) * 100 + Number(agorot.padEnd(2, '0'))
    : 0;
  const minTopup = summary?.min_topup_minor;
  const maxTopup = summary?.max_topup_minor;
  const customTopupValid = minTopup !== undefined && maxTopup !== undefined
    && customMinor >= minTopup && customMinor <= maxTopup;
  const download=()=>void act(async()=>{const result=await campaignApi<{csv:string}>(`/messaging/usage-export?${query}start=${encodeURIComponent(new Date(Date.now()-range*86400000).toISOString())}`);const url=URL.createObjectURL(new Blob(['\uFEFF'+result.csv],{type:'text/csv;charset=utf-8'}));const link=document.createElement('a');link.href=url;link.download='messaging-usage.csv';link.click();URL.revokeObjectURL(url);});
  return <section dir={direction} className="@container min-w-0 space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-semibold">{tr('usageTitle')}</h2><Button variant="outline" disabled={busy} onClick={()=>void refresh()}>{tr('refresh')}</Button></div>
    {error&&<p role="alert" className="text-destructive">{tr('error')}</p>}
    {summary && tab === 'usage' && <>
      <div className="grid gap-3 @[36rem]:grid-cols-2">
        <section className="min-w-0 space-y-5 rounded-xl bg-primary p-5 text-primary-foreground shadow-sm">
          <h3 className="flex items-center gap-2 font-semibold"><Wallet className="size-5" />{tr('walletTitle')}</h3>
          <dl className="grid grid-cols-2 gap-3">
            {([['available', summary.available], ['reserved', summary.reserved]] as const).map(([label, value]) => (
              <div key={label}>
                <dt className="text-sm">{tr(label)}</dt>
                <dd className={label === 'available' ? 'mt-1 text-3xl font-semibold tabular-nums' : 'mt-2 text-lg tabular-nums'}><bdi>{money(value, locale)}</bdi></dd>
              </div>
            ))}
          </dl>
          {summary.available < summary.low_balance && <p role="status" className="flex items-start gap-2 text-sm">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />{tr('lowBalance')}
          </p>}
          {summary.can_pay && <Button variant="secondary" disabled={busy} onClick={() => setChoosing(true)}>{tr('topup')}<Plus className="size-4" /></Button>}
        </section>

        <section className="min-w-0 space-y-3 rounded-xl bg-card p-5 shadow-sm">
          <div className="flex items-center justify-between"><h3 className="font-semibold">{tr('monthlyAllowance')}</h3><CampaignHint label={tr('cost')} text={t('campaign.extraRates', { email: money(summary.email_rate ?? 0, locale), sms: money(summary.sms_rate ?? 0, locale) })} /></div>
          {summary.period_end ? <>
            <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-sm text-muted-foreground">
              <span>{t('campaign.pooledClinics', { count: summary.eligible_clinics })}</span>
              <span>{tr('reset')} <bdi>{new Date(summary.period_end).toLocaleDateString(locale)}</bdi></span>
            </div>
            <dl className="divide-y">
              {(['email', 'sms'] as const).map(channel => {
                const { used, limit, reserved, remaining } = summary.included[channel];
                return <div key={channel} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2 text-sm">
                  <dt className="flex items-center gap-2">{channel === 'email' ? <Mail className="size-4" /> : <MessageSquare className="size-4" />}{tr(channel === 'email' ? 'includedEmail' : 'includedSms')}</dt>
                  <dd className="tabular-nums"><bdi>{used} / {limit}</bdi></dd>
                  <dd className="w-full"><div aria-hidden="true" className="my-1 h-1.5 rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{width: `${limit > 0 ? Math.min(100, (used + reserved) / limit * 100) : 0}%`}} /></div>
                    <span className="text-xs text-muted-foreground">{t('campaign.remainingUnits', {count:remaining})}</span></dd>
                  {reserved > 0 && <dd className="w-full text-xs text-muted-foreground">{t('campaign.includedChannelReserved', { count: reserved })}</dd>}
                </div>;
              })}
            </dl>
          </> : <div className="flex items-start gap-2 text-sm text-muted-foreground">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <div className="space-y-1.5">
              <p>{tr('setupPeriod')}</p>
              <p>{tr('walletWithoutAllowance')}</p>
            </div>
          </div>}
        </section>
      </div>

      {(summary.period_end || !summary.sending_enabled) && <div className="flex flex-wrap items-center gap-2 text-sm">
        {summary.sending_enabled ? (['email', 'sms'] as const).filter(channel => !summary[`${channel}_ready`] || summary[`${channel}_sending_enabled`] === false).map(channel => (
          <span key={channel} className="rounded-md bg-muted px-2.5 py-1 text-muted-foreground">
            {summary[`${channel}_sending_enabled`] === false
              ? tr(`${channel}_paused_by_owner`)
              : <>{tr(channel)} <span className="font-medium text-foreground">{tr(summary[`${channel}_ready`] ? 'ready' : 'notReady')}</span></>}
          </span>
        )) : <p role="status" className="text-muted-foreground">{tr('sending_disabled')}</p>}
      </div>}
    </>}
    <Tabs value={tab} onValueChange={setTab} dir={direction} className="min-w-0 gap-4 rounded-xl bg-card p-4 shadow-sm sm:p-5">
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <TabsList className="max-w-full shrink-0 justify-start overflow-x-auto">{['usage',...(summary?.can_pay?['payments','ledger']:[]),'settings'].map(k=><TabsTrigger className="shrink-0 whitespace-nowrap break-normal" key={k} value={k}>{tr(k)}</TabsTrigger>)}</TabsList>
        {tab==='usage'&&<div className="ms-auto flex shrink-0 items-center gap-2"><Select dir={direction} clearable={false} value={String(range)} onValueChange={value => { setPage(0); setRange(Number(value)); }}>
          <SelectTrigger aria-label={tr('usagePeriod')}><SelectValue /></SelectTrigger>
          <SelectContent dir={direction}>
            {[7, 30, 90, 365].map(days => <SelectItem key={days} value={String(days)}>{days} {tr('days')}</SelectItem>)}
          </SelectContent>
        </Select><Button variant="outline" disabled={busy} onClick={download}>{tr('export')}</Button></div>}
      </div>
      <TabsContent value="usage" className="min-w-0 space-y-3">
        <Table elevated={false}><TableHeader><TableRow>{['created_at','clinic','channel','status','cost'].map(k=><TableHead key={k}>{tr(k)}</TableHead>)}</TableRow></TableHeader><TableBody>{usage.items.map(row=><TableRow key={row.id}><TableCell>{new Date(row.created_at).toLocaleString(locale)}</TableCell><TableCell>{summary?.clinics.find(c=>c.id===row.clinic_id)?.name||row.clinic_id}</TableCell><TableCell>{tr(row.channel)}</TableCell><TableCell>{tr(row.status)}</TableCell><TableCell>{money(row.cost,locale)}</TableCell></TableRow>)}{!usage.items.length&&<TableRow><TableCell colSpan={5}>{tr('noActivity')}</TableCell></TableRow>}</TableBody></Table>
        {usage.total > 25 && <div className="flex justify-between"><Button variant="ghost" disabled={!page} onClick={()=>setPage(p=>p-1)}>‹</Button><span className="text-sm tabular-nums">{page+1} / {Math.max(1,Math.ceil(usage.total/25))}</span><Button variant="ghost" disabled={(page+1)*25>=usage.total} onClick={()=>setPage(p=>p+1)}>›</Button></div>}
      </TabsContent>
      <TabsContent value="payments" className="space-y-3">
        {returnedTopupId && summary?.can_pay && <p role="status" className="text-sm text-muted-foreground">
          {tr(returnStatus === 'paid' ? 'topupConfirmed' : returnStatus === 'checking' ? 'topupChecking' : 'paymentCheckHelp')}
        </p>}
        {summary?.can_pay && <Button onClick={() => setChoosing(true)}>{tr('topup')}<Plus className="size-4" /></Button>}<Table elevated={false}><TableHeader><TableRow>{['created_at','cost','status','actions'].map(k=><TableHead key={k}>{tr(k)}</TableHead>)}</TableRow></TableHeader><TableBody>{payments.map(p=><TableRow key={p.id}><TableCell>{new Date(p.created_at).toLocaleString(locale)}</TableCell><TableCell>{money(p.amount_minor*10000,locale)}</TableCell><TableCell>{tr(p.status)}</TableCell><TableCell><div className="flex gap-2">{p.status==='pending'&&p.payment_url&&<Button variant="outline" onClick={()=>setCheckout({ payment: p })}>{tr('continuePayment')}</Button>}{p.receipt_url&&<a href={p.receipt_url} target="_blank" rel="noreferrer" className="underline underline-offset-4">{tr('receipt')}</a>}<Button variant="ghost" disabled={busy} onClick={()=>void act(async()=>{await campaignApi(`/messaging/topups/${p.id}/reconcile`,{});})}>{tr('reconcile')}</Button></div></TableCell></TableRow>)}{!payments.length && <TableRow><TableCell colSpan={4}>{tr('noPayments')}</TableCell></TableRow>}</TableBody></Table></TabsContent>
      <TabsContent value="ledger"><Table elevated={false}><TableHeader><TableRow>{['created_at','status','cost'].map(k=><TableHead key={k}>{tr(k)}</TableHead>)}</TableRow></TableHeader><TableBody>{ledger.map(r=><TableRow key={r.id}><TableCell>{new Date(r.created_at).toLocaleString(locale)}</TableCell><TableCell>{tr(r.kind)}</TableCell><TableCell>{money(r.amount,locale)}</TableCell></TableRow>)}{!ledger.length && <TableRow><TableCell colSpan={3}>{tr('noEntries')}</TableCell></TableRow>}</TableBody></Table></TabsContent>
      <TabsContent value="settings" className="min-w-0 space-y-4">
        {summary?.can_pay&&<div className="flex flex-wrap items-end gap-3">
          <div className="space-y-2"><Label htmlFor={thresholdId} className="block font-normal leading-5">{tr('lowThreshold')}</Label><Input id={thresholdId} wrapperClassName="w-28" dir="ltr" type="number" min="0" step="0.01" suffix="₪" placeholder={String(summary.low_balance/1_000_000)} value={threshold} onChange={e=>setThreshold(e.target.value)}/></div>
          <Button variant="outline" disabled={busy||threshold===''} onClick={()=>void act(async()=>{await campaignApi('/messaging/settings',{low_balance:Math.round(Number(threshold)*1_000_000)},'PUT');setThreshold('');})}>{tr('saveSettings')}</Button>
        </div>}
        {summary?.clinics.map(c=><ClinicSettings key={c.id} value={c} canManage={summary.can_manage} canBudget={summary.can_pay} save={value=>act(async()=>{await campaignApi(`/messaging/clinics/${c.id}`,value,'PUT');})}/>)}
      </TabsContent>
    </Tabs>
    {summary?.can_pay && <Dialog open={choosing} onOpenChange={value => { if (!busy) setChoosing(value); }}>
      <DialogContent aria-describedby={undefined} dir={direction} className="sm:max-w-md">
        <DialogHeader><DialogTitle>{tr('chooseAmount')}</DialogTitle></DialogHeader>
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-2">
              <h4 className="col-span-2 text-sm font-medium">{tr('topup')}</h4>
              {summary.packs.map(p => <Button key={p} variant="outline" disabled={busy} onClick={() => topup(p)}>{money(p * 10000, locale)}</Button>)}
            </div>
            {minTopup !== undefined && maxTopup !== undefined && <form className="space-y-1" onSubmit={event => {
              event.preventDefault();
              if (!busy && customTopupValid) topup(customMinor);
            }}>
              <div className="flex flex-wrap items-end gap-2">
                <div className="space-y-1">
                  <Label htmlFor={customTopupId}>{tr('customTopup')}</Label>
                  <Input id={customTopupId} dir="ltr" inputMode="decimal" suffix="₪" wrapperClassName="w-32"
                    value={customTopup} disabled={busy} onChange={event => setCustomTopup(event.target.value)}
                    aria-describedby={`${customTopupId}-range`} aria-invalid={!!customTopup && !customTopupValid} />
                </div>
                <Button type="submit" disabled={busy || !customTopupValid}>{tr('topup')}</Button>
              </div>
              <p id={`${customTopupId}-range`} className="text-sm text-muted-foreground">
                {t('campaign.customTopupRange', { min: money(minTopup * 10000, locale), max: money(maxTopup * 10000, locale) })}
              </p>
            </form>}
          </div>
      </DialogContent>
    </Dialog>}
    {checkout&&<MessagingTopupDialog key={checkout.payment.id} payment={checkout.payment} sameTab={checkout.sameTab} onClose={()=>setCheckout(null)} onPaid={()=>{setCheckout(null);void refresh();}}/>}
  </section>;
}
function ClinicSettings({value,canManage,canBudget,save}:{value:ClinicMessaging;canManage:boolean;canBudget:boolean;save:(value:unknown)=>Promise<void>}){
  const {t}=useTranslation();const tr=(k:string)=>t(`campaign.${k}`);
  const id=React.useId();
  const [reply,setReply]=React.useState(value.reply_to||'');const [budget,setBudget]=React.useState(value.budget===null?'':String(value.budget/1_000_000));const [zone,setZone]=React.useState(value.timezone);
  return <fieldset disabled={!canManage} aria-labelledby={`${id}-title`} className="min-w-0 space-y-4 border-t pt-5">
    <h3 id={`${id}-title`} className="text-sm font-medium">{value.name}</h3>
    <div className="grid gap-4 @[36rem]:grid-cols-[2fr_1.3fr_1fr]">
      <div className="min-w-0 space-y-2"><Label htmlFor={`${id}-reply`} className="block font-normal leading-5">{tr('replyTo')}</Label><Input id={`${id}-reply`} type="email" dir="ltr" value={reply} onChange={e=>setReply(e.target.value)}/></div>
      <div className="min-w-0 space-y-2"><Label htmlFor={`${id}-zone`} className="block font-normal leading-5">{tr('timezone')}</Label><Input id={`${id}-zone`} dir="ltr" value={zone} onChange={e=>setZone(e.target.value)}/></div>
      <div className="min-w-0 space-y-2"><Label htmlFor={`${id}-budget`} className="block font-normal leading-5">{tr('budget')}</Label><Input id={`${id}-budget`} disabled={!canBudget} dir="ltr" type="number" min="0" step="0.01" suffix="₪" placeholder={tr('unlimited')} value={budget} onChange={e=>setBudget(e.target.value)}/></div>
    </div>
    <Button variant="outline" onClick={()=>void save({reply_to:reply||null,timezone:zone,budget:budget===''?null:Math.round(Number(budget)*1_000_000)})}>{tr('saveSettings')}</Button>
  </fieldset>;
}
