import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CustomModal } from '@/components/ui/custom-modal';
import { registerConfirmDialog, type ConfirmQuestion } from '@/lib/confirm-dialog';

/** Shows the questions of `askConfirm`. Mounted once for the whole app. */
export function ConfirmHost() {
  const [question, setQuestion] = useState<ConfirmQuestion | null>(null);
  const resolver = useRef<((confirmed: boolean) => void) | null>(null);

  const close = useCallback((confirmed: boolean) => {
    resolver.current?.(confirmed);
    resolver.current = null;
    setQuestion(null);
  }, []);

  useEffect(() => registerConfirmDialog(next => new Promise(resolve => {
    resolver.current?.(false);
    resolver.current = resolve;
    setQuestion(next);
  })), []);

  // Escape answers this question only; a form underneath stays open.
  useEffect(() => {
    if (!question) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      close(false);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [close, question]);

  return (
    <CustomModal
      isOpen={Boolean(question)}
      onClose={() => close(false)}
      onConfirm={() => close(true)}
      title={question?.title ?? ''}
      description={question?.description}
      confirmText={question?.confirmText}
    />
  );
}
