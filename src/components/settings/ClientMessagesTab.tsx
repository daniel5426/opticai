import React, { useEffect, useRef, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { CircleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { CampaignChoice, CampaignField } from '@/components/campaigns/campaign-form-controls';
import { LOW_BALANCE, LowBalanceCard } from '@/components/client-messages/LowBalanceCard';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { TimeInput } from '@/components/ui/time';
import { clientMessages, messageError, type ClientMessageSettings } from '@/lib/client-messages';
import { useAppLocale } from '@/localization/use-app-locale';

const FIELDS = ['first_name', 'last_name', 'clinic_name', 'clinic_phone', 'clinic_address'];
const EDITABLE = ['language', 'reminder_enabled', 'reminder_channel', 'reminder_days', 'reminder_time', 'reminder_text', 'order_ready_text'] as const;
const editable = (value: ClientMessageSettings) => Object.fromEntries(EDITABLE.map((key) => [key, value[key]])) as unknown as ClientMessageSettings;

/** Appointment reminders and order update texts. They belong to the clinic and save on their own. */
export function ClientMessagesTab({ clinicId, canManage }: { clinicId?: number; canManage: boolean }) {
  const { t } = useTranslation();
  const { direction } = useAppLocale();
  const query = useQuery({
    queryKey: ['client-messages-settings', clinicId], enabled: Boolean(clinicId), refetchOnWindowFocus: false,
    queryFn: () => clientMessages<ClientMessageSettings>(`/settings?clinic_id=${clinicId}`),
  });
  if (query.isError) return (
    <div dir={direction} className="flex items-center justify-between gap-3 text-sm">
      <span>{t('clientMessages.settings.loadError')}</span>
      <Button variant="outline" onClick={() => void query.refetch()}>{t('clientMessages.retry')}</Button>
    </div>
  );
  if (!query.data || !clinicId) return <div className="space-y-4"><Skeleton className="h-64 w-full" /><Skeleton className="h-40 w-full" /></div>;
  return <SettingsForm key={clinicId} clinicId={clinicId} saved={query.data} canManage={canManage} />;
}

function SettingsForm({ clinicId, saved, canManage }: { clinicId: number; saved: ClientMessageSettings; canManage: boolean }) {
  const { t } = useTranslation();
  const tr = (key: string) => t(`clientMessages.settings.${key}`);
  const { direction } = useAppLocale();
  const cache = useQueryClient();
  const [value, setValue] = useState(() => editable(saved));
  const [saving, setSaving] = useState(false);
  const patch = (next: Partial<ClientMessageSettings>) => setValue((previous) => ({ ...previous, ...next }));
  const dirty = JSON.stringify(value) !== JSON.stringify(editable(saved));
  const defaults = saved.defaults?.[value.language];

  const save = async () => {
    setSaving(true);
    try {
      const result = await clientMessages<ClientMessageSettings>(`/settings?clinic_id=${clinicId}`, value, 'PUT');
      cache.setQueryData(['client-messages-settings', clinicId], result);
      setValue(editable(result));
      void cache.invalidateQueries({ queryKey: ['client-messages-reminders'] });
      toast.success(tr('saved'));
    } catch (error) {
      toast.error(messageError(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div dir={direction} className="space-y-6">
      {!canManage && <p className="text-muted-foreground text-sm">{tr('managerOnly')}</p>}
      <fieldset disabled={!canManage} className="min-w-0 space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>{tr('reminders')}</CardTitle>
            <p className="text-muted-foreground text-sm">{tr('remindersHint')}</p>
          </CardHeader>
          <CardContent className="space-y-5">
            {saved.reminder_error === LOW_BALANCE ? <LowBalanceCard title={tr('problemBalance')} /> : saved.reminder_error && (
              <p role="alert" className="text-destructive flex items-start gap-2 text-sm">
                <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                {t('clientMessages.settings.problem', { reason: messageError(saved.reminder_error) })}
              </p>
            )}
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor="reminder-enabled">{tr('enable')}</Label>
              <Switch id="reminder-enabled" checked={value.reminder_enabled} disabled={!canManage} onCheckedChange={(reminder_enabled) => patch({ reminder_enabled })} />
            </div>
            {value.reminder_enabled && (
              <>
                <div className="grid gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_8rem]">
                  <CampaignField id="reminder-channel" label={tr('channel')}>
                    <CampaignChoice id="reminder-channel" label={tr('channel')} disabled={!canManage} value={value.reminder_channel}
                      onValueChange={(reminder_channel) => patch({ reminder_channel: reminder_channel as ClientMessageSettings['reminder_channel'] })}
                      options={['sms_or_email', 'sms', 'email'].map((option) => ({ value: option, label: tr(option) }))} />
                  </CampaignField>
                  <CampaignField id="reminder-days" label={tr('days')}>
                    <CampaignChoice id="reminder-days" label={tr('days')} disabled={!canManage} value={String(value.reminder_days)}
                      onValueChange={(days) => patch({ reminder_days: Number(days) as 1 | 2 })}
                      options={[1, 2].map((day) => ({ value: String(day), label: tr(`day${day}`) }))} />
                  </CampaignField>
                  <CampaignField id="reminder-time" label={tr('time')}>
                    <TimeInput id="reminder-time" value={value.reminder_time} onChange={(event) => patch({ reminder_time: event.target.value })} />
                  </CampaignField>
                </div>
                <p className="text-muted-foreground text-sm">{tr('saturday')}</p>
                <MessageText id="reminder-text" label={tr('text')} clinicId={clinicId} language={value.language} sms={value.reminder_channel !== 'email'} disabled={!canManage}
                  fields={['first_name', 'last_name', 'date', 'time', ...FIELDS.slice(2)]} value={value.reminder_text} standard={defaults?.reminder_text ?? ''} onChange={(reminder_text) => patch({ reminder_text })} />
              </>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{tr('orders')}</CardTitle>
            <p className="text-muted-foreground text-sm">{tr('orderHint')}</p>
          </CardHeader>
          <CardContent className="space-y-5">
            <MessageText id="order-ready-text" label={tr('orderReady')} clinicId={clinicId} language={value.language} sms disabled={!canManage} fields={FIELDS}
              value={value.order_ready_text} standard={defaults?.order_ready_text ?? ''} onChange={(order_ready_text) => patch({ order_ready_text })} />
          </CardContent>
        </Card>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <CampaignField id="client-message-language" label={tr('language')} className="w-56">
            <CampaignChoice id="client-message-language" label={tr('language')} disabled={!canManage} value={value.language}
              onValueChange={(language) => patch({ language: language as ClientMessageSettings['language'] })}
              options={[{ value: 'he', label: 'עברית' }, { value: 'en', label: 'English' }, { value: 'fr', label: 'Français' }]} />
          </CampaignField>
          {canManage && <Button disabled={!dirty || saving} onClick={() => void save()}>{tr('save')}</Button>}
        </div>
      </fieldset>
    </div>
  );
}

/** A null value means the built-in text, which follows the chosen language and the clinic's details. */
function MessageText({ id, label, clinicId, language, sms, fields, value, standard, disabled, onChange }: {
  id: string; label: string; clinicId: number; language: string; sms: boolean; fields: string[]; value: string | null; standard: string; disabled: boolean;
  onChange: (value: string | null) => void;
}) {
  const { t } = useTranslation();
  const tr = (key: string) => t(`clientMessages.settings.${key}`);
  const input = useRef<HTMLTextAreaElement>(null);
  const text = value ?? standard;
  const [shown, setShown] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => setShown(text), 350);
    return () => clearTimeout(timer);
  }, [text]);
  const preview = useQuery({
    queryKey: ['client-messages-preview', clinicId, language, shown], enabled: Boolean(shown.trim()), placeholderData: keepPreviousData, refetchOnWindowFocus: false,
    queryFn: () => clientMessages<{ text: string; sms_units: number | null }>('/settings/preview', { clinic_id: clinicId, language, text: shown }),
  });
  const insert = (field: string) => {
    const start = input.current?.selectionStart ?? text.length, end = input.current?.selectionEnd ?? text.length;
    onChange(`${text.slice(0, start)}{${field}}${text.slice(end)}`);
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label htmlFor={id} className="font-normal">{label}</Label>
        <div className="flex items-center gap-2">
          {value !== null && !disabled && <Button variant="ghost" size="sm" onClick={() => onChange(null)}>{tr('restore')}</Button>}
          <CampaignChoice label={tr('insert')} placeholder={tr('insert')} value="" disabled={disabled} className="w-44" onValueChange={insert}
            options={fields.map((field) => ({ value: field, label: tr(`placeholders.${field}`) }))} />
        </div>
      </div>
      <Textarea id={id} ref={input} noBorder={false} dir="auto" rows={3} maxLength={1000} disabled={disabled} value={text} onChange={(event) => onChange(event.target.value)} />
      {preview.data && text.trim() && (
        <div className="bg-muted/50 space-y-1 rounded-lg p-3 text-sm">
          <div className="text-muted-foreground text-xs">{tr('preview')}</div>
          <p dir="auto" className="whitespace-pre-wrap">{preview.data.text}</p>
          {sms && preview.data.sms_units === null && <p role="alert" className="text-destructive">{tr('tooLong')}</p>}
        </div>
      )}
    </div>
  );
}
