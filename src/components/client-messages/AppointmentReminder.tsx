import React from 'react';
import { useTranslation } from 'react-i18next';
import { BellOff, BellRing, MailCheck, MailWarning } from 'lucide-react';
import { messageError, useReminderStates, type MessageSummary } from '@/lib/client-messages';
import { useAppLocale } from '@/localization/use-app-locale';
import { LOW_BALANCE, LowBalanceCard } from './LowBalanceCard';

function useReminderText() {
  const { t } = useTranslation();
  const { locale } = useAppLocale();
  return (reminder: MessageSummary) => [
    t(`clientMessages.reminderStatus.${reminder.state}`),
    reminder.channel && t(`clientMessages.${reminder.channel}`),
    reminder.state === 'unavailable' ? '' : new Date(reminder.at).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' }),
    (reminder.state === 'failed' || reminder.state === 'cancelled') && reminder.error ? messageError(reminder.error) : '',
  ].filter(Boolean).join(' · ');
}

const look = (state: MessageSummary['state']) =>
  state === 'sent' ? { Icon: MailCheck, tone: 'text-emerald-600 dark:text-emerald-400' }
  : state === 'failed' ? { Icon: MailWarning, tone: 'text-destructive' }
  : state === 'unavailable' || state === 'cancelled' ? { Icon: BellOff, tone: 'text-muted-foreground' }
  : { Icon: BellRing, tone: 'text-muted-foreground' };

export function ReminderIcon({ reminder }: { reminder: MessageSummary }) {
  const text = useReminderText()(reminder);
  const { Icon, tone } = look(reminder.state);
  return <span role="img" aria-label={text} title={text}><Icon className={`size-3.5 ${tone}`} /></span>;
}

/** One quiet line in an appointment's window; nothing when the clinic sends no reminders. */
export function AppointmentReminder({ appointment }: { appointment?: { id?: number; date?: string; time?: string } | null }) {
  const reminder = useReminderStates(appointment ? [appointment] : [])[String(appointment?.id)];
  const describe = useReminderText();
  if (!reminder) return null;
  const { Icon, tone } = look(reminder.state);
  const unpaid = (reminder.state === 'failed' || reminder.state === 'cancelled') && reminder.error === LOW_BALANCE;
  return (
    <div className="space-y-2">
      <p className="flex items-center gap-2 text-sm">
        <Icon className={`size-4 shrink-0 ${tone}`} aria-hidden="true" />
        <span>{describe(unpaid ? { ...reminder, error: null } : reminder)}</span>
      </p>
      {unpaid && <LowBalanceCard />}
    </div>
  );
}
