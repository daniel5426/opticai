import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { History } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { RecoveryInfo } from '@/lib/recovery';
import { RecoveryPreviewDialog, useCopyTime } from './RecoveryPreviewDialog';

/** Offers the newest unsaved copy of the open exam. */
export function ExamRecoveryNotice({ found, onRestore, onDiscard }: {
  found: RecoveryInfo[]; onRestore: (info: RecoveryInfo) => Promise<boolean>; onDiscard: (info: RecoveryInfo) => void;
}) {
  const { t } = useTranslation();
  const timeOf = useCopyTime();
  const [viewing, setViewing] = useState<RecoveryInfo | null>(null);
  const info = found[0];
  if (!info) return null;
  return (
    <div role="status" className="bg-card mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-3 py-2 text-sm">
      <History className="text-muted-foreground size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">{[t('recovery.found', { time: timeOf(info) }), info.userName].filter(Boolean).join(' · ')}</span>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={() => onDiscard(info)}>{t('recovery.discard')}</Button>
        <Button type="button" variant="outline" size="sm" onClick={() => setViewing(info)}>{t('recovery.view')}</Button>
        <Button type="button" size="sm" onClick={() => void onRestore(info)}>{t('recovery.restore')}</Button>
      </div>
      {viewing && <RecoveryPreviewDialog info={viewing} restoreLabel={t('recovery.restore')} onClose={() => setViewing(null)}
        onRestore={() => { setViewing(null); void onRestore(viewing); }} />}
    </div>
  );
}
