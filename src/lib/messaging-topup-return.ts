export function isMessagingTopupId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
}

export function messagingTopupIdFromSearch(value: unknown) {
  if (typeof value !== 'string' || !value.startsWith('topup-')) return;
  const id = value.slice('topup-'.length);
  if (isMessagingTopupId(id)) return id;
}

export function messagingTopupFromAppUrl(value: string, protocol: string) {
  try {
    const url = new URL(value);
    const company = url.pathname === '/topup/company';
    if (url.protocol !== `${protocol}:` || url.host !== 'messaging' || (!company && url.pathname !== '/topup') ||
        url.username || url.password || url.hash || url.searchParams.size !== 1) return;
    const id = url.searchParams.get('id');
    if (isMessagingTopupId(id)) return { id, company };
  } catch {
    return;
  }
}

export function validateMessagingTopupSearch(search: Record<string, unknown>): { messaging_topup?: string } {
  const topupId = messagingTopupIdFromSearch(search.messaging_topup);
  return topupId ? { messaging_topup: `topup-${topupId}` } : {};
}
