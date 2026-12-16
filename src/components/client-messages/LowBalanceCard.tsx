import React from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Plus, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import { buttonVariants } from '@/components/ui/button';
import { useUser } from '@/contexts/UserContext';
import { START_TOPUP } from '@/lib/messaging-topup-return';
import { ROLE_LEVELS, isRoleAtLeast } from '@/lib/role-levels';
import { useAppLocale } from '@/localization/use-app-locale';
import { cn } from '@/utils/tailwind';

export const LOW_BALANCE = 'insufficient_balance';

/** Opens the amount choice of the message wallet. Only the company owner can pay. */
function useTopUp() {
  const navigate = useNavigate();
  const { currentUser } = useUser();
  return {
    canPay: isRoleAtLeast(currentUser?.role_level, ROLE_LEVELS.ceo),
    open: () => void navigate({ to: '/settings', search: { messaging_topup: START_TOPUP } }),
  };
}

/** For actions that have no room for the card. */
export function useLowBalanceToast() {
  const { t } = useTranslation();
  const { canPay, open } = useTopUp();
  return () => toast.message(t('campaign.balanceNeeded'), {
    icon: <Wallet className="size-4" />,
    description: t(canPay ? 'campaign.balanceNeededHint' : 'campaign.balanceNeededStaff'),
    action: canPay ? { label: t('campaign.topup'), onClick: open } : undefined,
  });
}

/** Shown wherever a message cannot be paid for, in place of an error line. `onLeave` closes the dialog around it. */
export function LowBalanceCard({ title, onLeave, className }: { title?: string; onLeave?: () => void; className?: string }) {
  const { t } = useTranslation();
  const { direction } = useAppLocale();
  const { canPay, open } = useTopUp();
  const surface = cn('bg-card text-card-foreground flex w-full flex-wrap items-center gap-3 rounded-xl border p-3 text-start shadow-sm', className);
  const body = <>
    <span className="bg-muted text-foreground flex size-10 shrink-0 items-center justify-center rounded-lg"><Wallet className="size-5" aria-hidden="true" /></span>
    <span className="min-w-40 flex-1 space-y-0.5">
      <span className="block text-sm font-medium">{title ?? t('campaign.balanceNeeded')}</span>
      <span className="text-muted-foreground block text-sm">{t(canPay ? 'campaign.balanceNeededHint' : 'campaign.balanceNeededStaff')}</span>
    </span>
  </>;
  return (
    <div role="status" dir={direction}>
      {canPay ? (
        <button type="button" className={cn(surface, 'hover:bg-muted/40 focus-visible:ring-ring/50 cursor-pointer transition-colors outline-none focus-visible:ring-[3px]')}
          onClick={(event) => { event.stopPropagation(); onLeave?.(); open(); }}>
          {body}
          <span className={cn(buttonVariants({ size: 'sm' }), 'shrink-0')}>{t('campaign.topup')}<Plus className="size-4" aria-hidden="true" /></span>
        </button>
      ) : <div className={surface}>{body}</div>}
    </div>
  );
}
