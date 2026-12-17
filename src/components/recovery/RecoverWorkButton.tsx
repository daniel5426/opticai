import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from '@tanstack/react-router';
import { History, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useUser } from '@/contexts/UserContext';
import { listRecoveryCopies, onRecoveryChanged, recoverySupported, removeRecoveryCopy, requestRestore, type RecoveryInfo } from '@/lib/recovery';
import { isRoleAtLeast, ROLE_LEVELS } from '@/lib/role-levels';
import { useAppLocale } from '@/localization/use-app-locale';
import { RecoveryPreviewDialog, useCopyTime } from './RecoveryPreviewDialog';

/** Everything this computer kept in the last seven days for the clinic, or for one client. Absent in a browser. */
export function RecoverWorkButton({ clientId }: { clientId?: number }) {
  const { t } = useTranslation();
  const { direction } = useAppLocale();
  const { currentClinic, currentUser } = useUser();
  const navigate = useNavigate();
  const timeOf = useCopyTime();
  const [copies, setCopies] = useState<RecoveryInfo[]>([]);
  const [open, setOpen] = useState(false);
  const [viewing, setViewing] = useState<RecoveryInfo | null>(null);
  const clinicId = currentClinic?.id;
  // The server lets the same roles edit exams.
  const allowed = isRoleAtLeast(currentUser?.role_level, ROLE_LEVELS.worker);

  useEffect(() => {
    if (!clinicId || !allowed || !recoverySupported()) return;
    let current = true;
    const look = () => void listRecoveryCopies(clinicId).then(found => {
      if (current) setCopies(found.filter(info => !clientId || info.clientId === clientId));
    });
    look();
    const stop = onRecoveryChanged(look);
    return () => { current = false; stop(); };
  }, [allowed, clientId, clinicId]);

  if (!copies.length && !open) return null;
  const unsaved = copies.filter(info => !info.closed).length;

  const restore = (info: RecoveryInfo) => {
    setOpen(false); setViewing(null);
    requestRestore(info);
    const params = { clientId: String(info.clientId) };
    if (info.recordId) void navigate({ to: '/clients/$clientId/exams/$examId', params: { ...params, examId: String(info.recordId) } });
    else void navigate({ to: '/clients/$clientId/exams/new', params });
  };

  return (
    <>
      <Button type="button" variant="outline" className="h-9" aria-label={t('recovery.button')} title={t('recovery.button')} onClick={() => setOpen(true)}>
        <History className="size-4" />
        {unsaved > 0 && <Badge variant="destructive">{unsaved}</Badge>}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent dir={direction} className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t('recovery.title')}</DialogTitle>
            <DialogDescription>{t('recovery.listDescription')}</DialogDescription>
          </DialogHeader>
          {copies.length === 0 && <p className="text-muted-foreground py-6 text-center text-sm">{t('recovery.empty')}</p>}
          <ul className="max-h-[55vh] divide-y overflow-y-auto">
            {copies.map(info => (
              <li key={info.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium"><bdi>{info.clientName}</bdi></span>
                    <Badge variant={info.closed ? 'secondary' : 'destructive'}>{t(`recovery.state.${info.closed ?? 'open'}`)}</Badge>
                  </div>
                  <div className="text-muted-foreground text-xs">{[info.recordId ? info.title : t('recovery.newExam'), timeOf(info), info.userName].filter(Boolean).join(' · ')}</div>
                </div>
                <Button type="button" variant="outline" size="sm" onClick={() => setViewing(info)}>{t('recovery.view')}</Button>
                <Button type="button" size="sm" onClick={() => restore(info)}>{t('recovery.open')}</Button>
                <Button type="button" variant="ghost" size="sm" aria-label={t('recovery.delete')} title={t('recovery.delete')}
                  onClick={() => void removeRecoveryCopy(info.clinicId, info.id)}><Trash2 className="size-4" /></Button>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
      {viewing && <RecoveryPreviewDialog info={viewing} restoreLabel={t('recovery.open')} onClose={() => setViewing(null)} onRestore={() => restore(viewing)} />}
    </>
  );
}
