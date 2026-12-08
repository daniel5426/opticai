import { localizeHref, type AppLocale } from '@/localization/locale';
import type { MouseEvent } from 'react';

export function portalHref(path: string, locale?: AppLocale): string | undefined {
  const host = window.location.hostname;
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(host);
  const staging = host === 'dev.prysm.co.il' ||
    (import.meta.env.VITE_API_URL || '').startsWith('https://staging-api.prysm.co.il/');
  const origin = import.meta.env.VITE_PRYSM_PORTAL_URL ||
    (local ? 'http://localhost:3002' : staging ? undefined : 'https://prysm.co.il');
  return origin ? new URL(localizeHref(path, locale), origin).href : undefined;
}

export function openPortalInNativeBrowser(event: MouseEvent<HTMLAnchorElement>) {
  const open = window.electronAPI?.openExternalAuthUrl;
  if (!open) return;
  event.preventDefault();
  void open(event.currentTarget.href);
}
