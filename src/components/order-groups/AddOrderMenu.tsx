import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ChevronRight, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { apiClient } from '@/lib/api-client';
import type { ClientOrdersContext } from '@/lib/db/schema-interface';
import { latestSourcesWithoutPrescription } from '@/lib/prescription-sources';
import { useAppLocale } from '@/localization/use-app-locale';
import { Button } from '@/components/ui/button';
import { ClientSelectModal } from '@/components/ClientSelectModal';
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent,
  DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubTrigger, DropdownMenuSubContent, DropdownMenuPortal,
} from '@/components/ui/dropdown-menu';

// `pullOlder`: an empty order that opens on the client's earlier orders and exams, to take a prescription from.
type Selection = { kind: 'regular' | 'contact'; source?: 'order' | 'exam'; pullOlder?: boolean };

function sourceId(context: ClientOrdersContext, selection: Selection) {
  return selection.source === 'exam' ? context.latest_exam_id
    : selection.kind === 'contact' ? context.latest_contact_order_id : context.latest_regular_order_id;
}

export function AddOrderMenu({ clientId, disabled }: { clientId?: number; disabled?: boolean }) {
  const { t } = useTranslation();
  const { direction } = useAppLocale();
  const navigate = useNavigate();
  const cache = useQueryClient();
  const [open, setOpen] = useState(false);
  // Without a client, the client is picked first, then the menu offers that client's sources.
  const [picking, setPicking] = useState(false);
  const [pickedClientId, setPickedClientId] = useState<number>();
  const menuClientId = clientId ?? pickedClientId;
  const [creating, setCreating] = useState(false);
  const contextOptions = (id: number) => ({
    queryKey: ['client-orders-context', id],
    queryFn: async () => {
      const response = await apiClient.getClientOrdersContext(id);
      if (response.error || !response.data) throw new Error(response.error || 'Missing order context');
      return response.data;
    },
    staleTime: 0,
  });
  const context = useQuery({ ...contextOptions(menuClientId || 0), enabled: open && Boolean(menuClientId), retry: false });
  // Which latest source has no prescription, so the menu says so before an order opens.
  const withoutPrescription = useQuery({
    queryKey: ['client-orders-context-empty', menuClientId, context.data],
    queryFn: () => latestSourcesWithoutPrescription(context.data!),
    enabled: open && Boolean(context.data),
    retry: false,
  });

  const create = async (id: number, selection: Selection) => {
    setCreating(true);
    try {
      let importId: number | null | undefined;
      if (selection.source) {
        const latest = id === menuClientId && context.data && !context.isError
          ? context.data : await cache.fetchQuery(contextOptions(id));
        importId = sourceId(latest, selection);
        if (!importId) {
          toast.info(t(selection.source === 'exam' ? 'orderGroupNoLastExam' : 'orderGroupNoLastOrder'));
          return;
        }
      }
      await navigate({
        to: '/clients/$clientId/orders/new',
        params: { clientId: String(id) },
        search: {
          ...(selection.kind === 'contact' ? { type: 'contact' } : {}),
          ...(selection.pullOlder ? { pullOlder: '1' } : {}),
          ...(importId ? {
            importSourceId: String(importId),
            importSourceType: selection.source === 'exam' ? 'exam' : 'order-prescription',
          } : {}),
        },
      });
    } catch {
      toast.error(t('orderGroupSourceLoadError'));
    } finally {
      setCreating(false);
    }
  };
  const select = (selection: Selection) => {
    setOpen(false);
    if (menuClientId) void create(menuClientId, selection);
  };
  const changeOpen = (next: boolean) => {
    if (next && !clientId) setPicking(true);
    else setOpen(next);
  };

  return <>
    {/* The flyout opens physically right, including in RTL; its text keeps the active direction. */}
    <DropdownMenu dir="ltr" open={open} onOpenChange={changeOpen}>
      <DropdownMenuTrigger asChild>
        <Button dir={direction} disabled={disabled || creating}><span>{t('orderGroupAddOrder')}</span><Plus className="h-4 w-4" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" dir={direction}>
        {(['regular', 'contact'] as const).map(kind => <DropdownMenuSub key={kind}>
          <DropdownMenuSubTrigger dir="ltr" hideIcon className="justify-between gap-4" onClick={event => {
            event.preventDefault();
            select({ kind });
          }}>
            <span dir={direction}>{t(kind === 'regular' ? 'orderGroupGlasses' : 'orderGroupContact')}</span>
            <ChevronRight className="size-4" />
          </DropdownMenuSubTrigger>
          <DropdownMenuPortal><DropdownMenuSubContent dir={direction} sideOffset={4}>
            <DropdownMenuItem onSelect={() => select({ kind })}>{t('orderGroupEmptyOrder')}</DropdownMenuItem>
            {(['order', 'exam'] as const).map(source => {
              const empty = withoutPrescription.data?.[kind === 'regular' ? 'glasses' : 'contact'][source];
              return <DropdownMenuItem key={source}
                disabled={context.isFetching || !context.data || !sourceId(context.data, { kind, source })}
                className="justify-between gap-3"
                onSelect={() => select({ kind, source })}>
                <span>{t(source === 'order' ? 'orderGroupLastOrder' : 'orderGroupLastExam')}</span>
                {empty && <span className="bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-[11px] font-medium">
                  {t(source === 'order' ? 'prescriptionSourceOrderEmpty' : 'prescriptionSourceExamEmpty')}
                </span>}
              </DropdownMenuItem>;
            })}
            {Object.values(withoutPrescription.data?.[kind === 'regular' ? 'glasses' : 'contact'] || {}).some(Boolean) && <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => select({ kind, pullOlder: true })}>{t('orderImportPullOlder')}</DropdownMenuItem>
            </>}
          </DropdownMenuSubContent></DropdownMenuPortal>
        </DropdownMenuSub>)}
      </DropdownMenuContent>
    </DropdownMenu>
    <ClientSelectModal isOpen={picking} onClose={() => setPicking(false)} onClientSelect={id => {
      setPicking(false);
      setPickedClientId(id);
      setOpen(true);
    }} />
  </>;
}
