import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { useClientSidebar } from '@/contexts/ClientSidebarContext';
import { apiClient } from '@/lib/api-client';
import { clientFullName } from '@/lib/client-name';
import { campaignsEnabled } from '@/lib/feature-flags';

/** One line on a new order for a client nobody has asked about offers yet. It disappears once answered. */
export function OffersQuestion({ clientId }: { clientId: number }) {
  const { t } = useTranslation();
  const cache = useQueryClient();
  const { currentClient, updateCurrentClient } = useClientSidebar();
  const [saving, setSaving] = useState(false);
  const key = ['offers-question', clientId];
  const { data: client } = useQuery({ queryKey: key, enabled: campaignsEnabled, staleTime: 0, refetchOnWindowFocus: false,
    queryFn: async () => (await apiClient.getClient(clientId)).data ?? null });
  // An older server does not send the answer's date, so it does not ask either.
  if (!client || client.send_notifications || client.marketing_asked_at !== null) return null;

  const answer = async (accepts: boolean) => {
    setSaving(true);
    const response = await apiClient.saveOffersAnswer(clientId, accepts);
    setSaving(false);
    if (!response.data) {
      toast.error(t('clientMessages.errors.generic'));
      return;
    }
    const saved = response.data;
    cache.setQueryData(key, saved);
    if (currentClient?.id === clientId) {
      updateCurrentClient({ ...currentClient, send_notifications: saved.send_notifications, marketing_asked_at: saved.marketing_asked_at });
    }
    void cache.invalidateQueries({ queryKey: ['client', clientId] });
    toast.success(t('clientMessages.offers.saved'));
  };
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-2 text-sm">
      <span>{t('clientMessages.offers.ask', { name: clientFullName(client) })}</span>
      <span className="flex gap-2">
        <Button variant="outline" size="sm" disabled={saving} onClick={() => void answer(false)}>{t('clientMessages.offers.no')}</Button>
        <Button variant="outline" size="sm" disabled={saving} onClick={() => void answer(true)}>{t('clientMessages.offers.yes')}</Button>
      </span>
    </div>
  );
}
