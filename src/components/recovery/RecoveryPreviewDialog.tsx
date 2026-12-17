import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChangedValue } from '@/components/ChangedValue';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { parseExamCopy } from '@/hooks/exam/useExamRecovery';
import { describeExamChanges } from '@/lib/exam-draft-labels';
import { readRecoveryCopy, type RecoveryInfo } from '@/lib/recovery';
import { useAppLocale } from '@/localization/use-app-locale';

export function useCopyTime() {
  const { locale } = useAppLocale();
  return (info: RecoveryInfo) => {
    const today = new Date(info.savedAt).toDateString() === new Date().toDateString();
    return new Date(info.savedAt).toLocaleString(locale, today ? { timeStyle: 'short' } : { dateStyle: 'short', timeStyle: 'short' });
  };
}

/** Shows what a copy contains. Nothing is restored by looking at it. */
export function RecoveryPreviewDialog({ info, onClose, onRestore, restoreLabel }: {
  info: RecoveryInfo; onClose: () => void; onRestore: () => void; restoreLabel: string;
}) {
  const { t } = useTranslation();
  const { locale, direction } = useAppLocale();
  const timeOf = useCopyTime();
  const [lines, setLines] = useState<ReturnType<typeof describeExamChanges> | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    void readRecoveryCopy(info.clinicId, info.id).then(stored => {
      if (!current) return;
      const copy = stored && parseExamCopy(stored.data);
      if (!copy) { setFailed(true); return; }
      const unplaced = Object.entries(copy.unplaced || {}).map(([key, mine]) => ({ instanceId: 0, layoutId: null, layoutName: '', layoutData: '[]', key, base: null, mine }));
      setLines(describeExamChanges({ ...copy.changes, components: [...copy.changes.components, ...unplaced] }, t, locale));
    });
    return () => { current = false; };
  }, [info, locale, t]);

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent dir={direction} className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('recovery.previewTitle', { time: timeOf(info) })}</DialogTitle>
          <DialogDescription>{[info.clientName, info.recordId ? info.title : t('recovery.newExam'), info.userName].filter(Boolean).join(' · ')}</DialogDescription>
        </DialogHeader>
        <dl className="max-h-[50vh] space-y-2 overflow-y-auto text-sm">
          {failed && <p role="alert" className="text-destructive">{t('recovery.failed')}</p>}
          {lines?.length === 0 && <p className="text-muted-foreground">{t('recovery.previewEmpty')}</p>}
          {lines?.map((line, index) => (
            <div key={index} className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-3">
              <dt className="text-muted-foreground">{line.label}</dt>
              <dd className="break-words whitespace-pre-wrap"><bdi><ChangedValue value={line.value} other={line.base} /></bdi></dd>
            </div>
          ))}
        </dl>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>{t('recovery.close')}</Button>
          <Button type="button" disabled={failed || !lines} onClick={onRestore}>{restoreLabel}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
