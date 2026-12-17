import { useCallback, useRef } from 'react';

/**
 * One key per record being created. Sending it as `Idempotency-Key` lets the server recognise a retry (a double click,
 * or a lost reply) instead of creating a second record. Call `renew` after a success when the form stays open.
 */
export function useRequestKey() {
  const key = useRef<string | null>(null);
  const current = useCallback(() => key.current ??= crypto.randomUUID(), []);
  const renew = useCallback(() => { key.current = null; }, []);
  return { current, renew };
}
