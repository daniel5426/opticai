import React, { useEffect, useRef, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Loader2, Mail, MessageSquareText } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { money } from '@/lib/campaigns';
import { clientMessages, latestOrderMessagesKey, messageError, type MessageChannel, type MessageQuote, type MessageSummary, type OrderMessageContext } from '@/lib/client-messages';
import type { OrderKind } from '@/lib/order-groups';
import { useAppLocale } from '@/localization/use-app-locale';
import { LOW_BALANCE, LowBalanceCard } from './LowBalanceCard';

export interface NotifyTarget {
  kind: OrderKind;
  orderId: number;
  /** The status chosen on screen, which may not be saved yet; the ready message follows it. */
  status?: string;
}

export function NotifyClientDialog({ target, onClose }: { target: NotifyTarget | null; onClose: () => void }) {
  const { t } = useTranslation();
  const { direction } = useAppLocale();
  const path = target && `/orders/${target.kind}/${target.orderId}`;
  const context = useQuery({
    queryKey: ['client-messages-order', path, target?.status],
    enabled: Boolean(target), staleTime: 0, gcTime: 0, refetchOnWindowFocus: false,
    queryFn: () => clientMessages<OrderMessageContext>(`${path}${target?.status === undefined ? '' : `?status=${encodeURIComponent(target.status)}`}`),
  });
  return (
    <Dialog open={Boolean(target)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent dir={direction} onClick={(event) => event.stopPropagation()}>
        <DialogHeader>
          <DialogTitle>{context.data ? t('clientMessages.notifyTitle', { name: context.data.client_name }) : t('clientMessages.notify')}</DialogTitle>
          <DialogDescription>{t('clientMessages.serviceHint')}</DialogDescription>
        </DialogHeader>
        {context.isError ? (
          <div className="flex items-center justify-between gap-3 text-sm">
            <span>{t('clientMessages.loadError')}</span>
            <Button variant="outline" onClick={() => void context.refetch()}>{t('clientMessages.retry')}</Button>
          </div>
        ) : context.data && path ? (
          <NotifyForm key={path} path={path} context={context.data} onClose={onClose} />
        ) : (
          <div className="space-y-3"><Skeleton className="h-9 w-40" /><Skeleton className="h-28 w-full" /></div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function NotifyForm({ path, context, onClose }: { path: string; context: OrderMessageContext; onClose: () => void }) {
  const { t } = useTranslation();
  const { locale, direction } = useAppLocale();
  const cache = useQueryClient();
  const of = (channel: MessageChannel) => context.contacts.filter((contact) => contact.channel === channel);
  const [channel, setChannel] = useState<MessageChannel>(context.contacts[0]?.channel ?? 'sms');
  const [destination, setDestination] = useState(context.contacts[0]?.destination ?? '');
  const [content, setContent] = useState(context.text);
  const [quoted, setQuoted] = useState(context.text);
  const [sending, setSending] = useState(false);
  // One key per opening: retrying after a lost answer returns the first message instead of sending another.
  const requestKey = useRef(crypto.randomUUID());
  useEffect(() => {
    const timer = setTimeout(() => setQuoted(content), 350);
    return () => clearTimeout(timer);
  }, [content]);
  const ready = Boolean(destination) && Boolean(quoted.trim());
  const quote = useQuery({
    queryKey: ['client-messages-quote', path, channel, quoted], enabled: ready, gcTime: 0, placeholderData: keepPreviousData,
    refetchOnWindowFocus: false, queryFn: () => clientMessages<MessageQuote>(`${path}/quote`, { channel, content: quoted }),
  });
  const current = ready && quoted === content && !quote.isFetching && !quote.isPlaceholderData ? quote.data : undefined;
  const problem = !content.trim() ? undefined : quote.isError ? 'generic' : current?.errors[0];
  const contacts = of(channel);

  const choose = (next: MessageChannel) => {
    if (!next || next === channel) return;
    setChannel(next);
    setDestination(of(next)[0]?.destination ?? '');
  };
  const send = async () => {
    if (!current || sending) return;
    setSending(true);
    try {
      await clientMessages<MessageSummary>(`${path}/send`, { channel, destination, content, request_key: requestKey.current, expected_cost: current.cost });
      void cache.invalidateQueries({ queryKey: latestOrderMessagesKey });
      toast.success(t('clientMessages.sent'));
      onClose();
    } catch (error) {
      const latest = await quote.refetch();
      // The refreshed price shows the balance card by itself; a second notice would only repeat it.
      if (!latest.data?.errors.includes(LOW_BALANCE)) toast.error(messageError(error));
    } finally {
      setSending(false);
    }
  };

  if (!context.contacts.length) return <p className="text-sm">{t('clientMessages.noContact')}</p>;
  return (
    <>
      <div className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <ToggleGroup type="single" variant="outline" dir={direction} value={channel} aria-label={t('clientMessages.channel')} onValueChange={(value) => choose(value as MessageChannel)}>
            {(['sms', 'email'] as const).map((value) => (
              <ToggleGroupItem key={value} value={value} className="gap-1.5 px-3" disabled={!of(value).length}
                title={of(value).length ? undefined : t(value === 'sms' ? 'clientMessages.noMobile' : 'clientMessages.noEmail')}>
                {value === 'sms' ? <MessageSquareText className="size-4" /> : <Mail className="size-4" />}
                {t(`clientMessages.${value}`)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <Select dir={direction} value={destination} onValueChange={setDestination} disabled={contacts.length < 2}>
            <SelectTrigger aria-label={t('clientMessages.to')} className="min-w-0 flex-1"><SelectValue /></SelectTrigger>
            <SelectContent>
              {contacts.map((contact) => (
                <SelectItem key={contact.destination} value={contact.destination}>
                  <bdi dir="ltr">{contact.destination}</bdi>
                  {!contact.own && <span className="text-muted-foreground">{t('clientMessages.family', { name: contact.name })}</span>}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="notify-client-message">{t('clientMessages.message')}</Label>
          <Textarea id="notify-client-message" noBorder={false} dir="auto" rows={5} maxLength={3000} value={content} onChange={(event) => setContent(event.target.value)} />
          <div className="text-muted-foreground flex min-h-5 items-center justify-between gap-3 text-xs tabular-nums">
            <span>{channel === 'sms' ? t('clientMessages.characters', { count: content.length }) : ''}</span>
            {current && !problem && <span>{t('clientMessages.cost')}: {current.cost ? <bdi>{money(current.cost, locale)}</bdi> : t('clientMessages.included')}</span>}
          </div>
          {problem === LOW_BALANCE ? <LowBalanceCard onLeave={onClose} /> : problem && <p role="alert" className="text-destructive text-sm">{messageError(problem)}</p>}
        </div>
        {context.history.length > 0 && (
          <div className="space-y-1.5 border-t pt-3 text-xs">
            <div className="text-muted-foreground">{t('clientMessages.previous')}</div>
            <ul className="max-h-28 space-y-1 overflow-y-auto">
              {context.history.map((row) => (
                <li key={row.id} className="flex items-baseline justify-between gap-3" title={row.content}>
                  <span className="min-w-0 truncate">{[t(`clientMessages.${row.channel}`), row.sent_by].filter(Boolean).join(' · ')} · <bdi dir="ltr">{row.destination}</bdi></span>
                  <span className={row.state === 'failed' ? 'text-destructive shrink-0' : 'text-muted-foreground shrink-0'}>{t(`clientMessages.state.${row.state}`)} · {new Date(row.at).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' })}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{t('clientMessages.cancel')}</Button>
        <Button disabled={!current || Boolean(problem) || sending} onClick={() => void send()}>
          {sending && <Loader2 className="size-4 animate-spin" />}{t('clientMessages.send')}
        </Button>
      </DialogFooter>
    </>
  );
}
