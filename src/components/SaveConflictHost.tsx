import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CustomModal } from '@/components/ui/custom-modal';
import { registerConflictDialog, type ConflictChoice, type ConflictChoices, type SaveConflict } from '@/lib/save-conflicts';

/** Asks which value to keep when somebody else changed the same field. Mounted once for the whole app. */
export function SaveConflictHost() {
  const { t } = useTranslation();
  const [conflicts, setConflicts] = useState<SaveConflict[] | null>(null);
  const [choices, setChoices] = useState<ConflictChoices>({});
  const resolver = useRef<((choices: ConflictChoices | null) => void) | null>(null);

  useEffect(() => registerConflictDialog(next => new Promise(resolve => {
    resolver.current?.(null);
    resolver.current = resolve;
    setChoices(Object.fromEntries(next.map(item => [item.key, 'mine'])));
    setConflicts(next);
  })), []);

  if (!conflicts) return null;
  const close = (result: ConflictChoices | null) => {
    resolver.current?.(result);
    resolver.current = null;
    setConflicts(null);
  };
  const option = (item: SaveConflict, choice: ConflictChoice) => {
    const value = choice === 'mine' ? item.mine : item.theirs;
    return (
      <label className={`flex min-w-0 cursor-pointer items-start gap-2 rounded-md border p-2 text-sm ${choices[item.key] === choice ? 'border-primary bg-primary/5' : ''}`}>
        <input type="radio" className="mt-1" name={`conflict-${item.key}`} checked={choices[item.key] === choice}
          onChange={() => setChoices(previous => ({ ...previous, [item.key]: choice }))} />
        <span className="min-w-0">
          <span className="text-muted-foreground block text-xs">{t(`saveStatus.conflictDialog.${choice}`)}</span>
          <bdi className="block break-words whitespace-pre-wrap">{value || t('saveStatus.conflictDialog.blank')}</bdi>
        </span>
      </label>
    );
  };
  return (
    <CustomModal isOpen onClose={() => close(null)} onConfirm={() => close(choices)} width="max-w-2xl" showCloseButton={false}
      title={t('saveStatus.conflictDialog.title')} description={t('saveStatus.conflictDialog.description')}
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
