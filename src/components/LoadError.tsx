import React from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';

/** Shown instead of an empty state when a read failed, so a failure never looks like "no records". */
export function LoadError({ onRetry, message, className = '' }: { onRetry?: () => void; message?: string; className?: string }) {
  const { t } = useTranslation();
  return (
    <div role="alert" className={`flex flex-col items-center justify-center gap-2 p-4 text-center text-sm ${className}`}>
      <span className="text-muted-foreground">{message ?? t('saveStatus.loadError')}</span>
      {onRetry && <Button type="button" variant="outline" size="sm" onClick={onRetry}>{t('saveStatus.retry')}</Button>}
    </div>
  );
}
