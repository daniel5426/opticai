import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChangedValue } from '@/components/ChangedValue';
import { CustomModal } from '@/components/ui/custom-modal';
import { registerConflictDialog, type ConflictCause, type ConflictChoice, type ConflictChoices, type SaveConflict } from '@/lib/save-conflicts';

/** Asks which value to keep when somebody else changed the same field. Mounted once for the whole app. */
export function SaveConflictHost() {
  const { t } = useTranslation();
  const [conflicts, setConflicts] = useState<SaveConflict[] | null>(null);
  const [cause, setCause] = useState<ConflictCause>('saved');
  const [choices, setChoices] = useState<ConflictChoices>({});
  const resolver = useRef<((choices: ConflictChoices | null) => void) | null>(null);

  useEffect(() => registerConflictDialog((next, why) => new Promise(resolve => {
    resolver.current?.(null);
    resolver.current = resolve;
    setChoices(Object.fromEntries(next.map(item => [item.key, 'mine'])));
    setCause(why);
    setConflicts(next);
  })), []);

  if (!conflicts) return null;
  const close = (result: ConflictChoices | null) => {
    resolver.current?.(result);
    resolver.current = null;
    setConflicts(null);
  };
  const texts = cause === 'restore' ? 'recovery.conflict' : 'saveStatus.conflictDialog';
  const option = (item: SaveConflict, choice: ConflictChoice) => {
    const [value, other] = choice === 'mine' ? [item.mine, item.theirs] : [item.theirs, item.mine];
    return (
      <label className={`flex min-w-0 cursor-pointer items-start gap-2 rounded-md border p-2 text-sm ${choices[item.key] === choice ? 'border-primary bg-primary/5' : ''}`}>
        <input type="radio" className="mt-1" name={`conflict-${item.key}`} checked={choices[item.key] === choice}
          onChange={() => setChoices(previous => ({ ...previous, [item.key]: choice }))} />
        <span className="min-w-0">
          <span className="text-muted-foreground block text-xs">{t(`${texts}.${choice}`)}</span>
          <span className="block break-words whitespace-pre-wrap"><bdi>{value ? <ChangedValue value={value} other={other} /> : t('saveStatus.conflictDialog.blank')}</bdi></span>
        </span>
      </label>
    );
  };
  return (
    <CustomModal isOpen onClose={() => close(null)} onConfirm={() => close(choices)} width="max-w-2xl" showCloseButton={false}
      title={t(`${texts}.title`)} description={t(`${texts}.description`)}
      confirmText={t('saveStatus.conflictDialog.confirm')} cancelText={t('saveStatus.conflictDialog.cancel')}>
      {conflicts.map(item => (
        <fieldset key={item.key} className="space-y-1">
          <legend className="text-sm font-medium">{item.label}</legend>
          <div className="grid gap-2 sm:grid-cols-2">{option(item, 'mine')}{option(item, 'theirs')}</div>
        </fieldset>
      ))}
    </CustomModal>
  );
}
