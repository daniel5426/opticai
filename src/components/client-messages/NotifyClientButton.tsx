import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MailCheck, MailWarning, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useUser } from '@/contexts/UserContext';
import { useClientMessagesEnabled, messageError, type MessageSummary } from '@/lib/client-messages';
import { useAppLocale } from '@/localization/use-app-locale';
import { cn } from '@/utils/tailwind';
import { NotifyClientDialog, type NotifyTarget } from './NotifyClientDialog';

/** Opens the message dialog for one order. Shows nothing until the server turns client messages on. */
export function NotifyClientButton({ kind, orderId, status, latest, variant = 'ghost', size = 'icon-sm' }: {
  kind: NotifyTarget['kind']; orderId?: number; status?: string; latest?: MessageSummary;
  variant?: 'ghost' | 'outline'; size?: 'icon' | 'icon-sm';
}) {
  const { t } = useTranslation();
  const { locale } = useAppLocale();
  const { currentUser } = useUser();
  const enabled = useClientMessagesEnabled();
  const [open, setOpen] = useState(false);
  if (!enabled || !orderId || (currentUser?.role_level || 1) < 2) return null;
  const failed = latest?.state === 'failed' || latest?.state === 'cancelled';
  const label = [t('clientMessages.notify'), latest && `${t(`clientMessages.state.${latest.state}`)} ${new Date(latest.at).toLocaleDateString(locale)}`,
    failed && latest?.error ? messageError(latest.error) : ''].filter(Boolean).join(' · ');
  const Icon = failed ? MailWarning : latest ? MailCheck : Send;
  return (
    <>
      <Button type="button" variant={variant} size={size} aria-label={label} title={label}
        onClick={(event) => { event.stopPropagation(); setOpen(true); }}>
        <Icon className={cn('size-4', failed ? 'text-destructive' : latest ? 'text-emerald-600 dark:text-emerald-400' : 'rtl:-scale-x-100')} />
      </Button>
      {open && <NotifyClientDialog target={{ kind, orderId, status }} onClose={() => setOpen(false)} />}
    </>
  );
}
