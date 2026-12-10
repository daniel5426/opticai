import React from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight, Search, UserPlus } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { useUser } from "@/contexts/UserContext";
import { useRecentClients } from "@/hooks/client/useRecentClients";
import { apiClient } from "@/lib/api-client";
import { clientFullName } from "@/lib/client-name";
import type { Client } from "@/lib/db/schema-interface";
import { useAppLocale } from "@/localization/use-app-locale";
import { cn } from "@/utils/tailwind";
import { phoneFieldClassName } from "../PhoneSheet";

/** Finds a client by name, phone or ID number, starting from the ones seen lately. */
export function ClientPicker({ onPick, onNew }: { onPick: (client: Client) => void; onNew: (typed: string) => void }) {
  const { t } = useTranslation();
  const { direction } = useAppLocale();
  const { currentClinic } = useUser();
  const [text, setText] = React.useState("");
  const [term, setTerm] = React.useState("");
  React.useEffect(() => {
    const timer = window.setTimeout(() => setTerm(text.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [text]);
  const recent = useRecentClients(!term);
  const found = useQuery({
    queryKey: ["mobile", "client-search", currentClinic?.id, term],
    enabled: Boolean(term && currentClinic?.id),
    queryFn: async () => {
      const response = await apiClient.getClientsPaginated(undefined, { allClinics: true, q: term, limit: 20, offset: 0, order: "id_desc", includeTotal: false });
      if (response.error) throw new Error(response.error);
      return response.data?.items || [];
    },
  });
  const list = term ? found : recent;
  const clients: Client[] = term ? found.data || [] : (recent.data || []).flatMap((visit) => (visit.client?.id ? [visit.client] : []));
  const Chevron = direction === "rtl" ? ChevronLeft : ChevronRight;

  return (
    <div className="space-y-3">
      <div className="relative">
        <Search className="text-muted-foreground pointer-events-none absolute start-3.5 top-3.5 size-5" aria-hidden="true" />
        <input
          type="search"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={t("mobile.searchClient")}
          aria-label={t("mobile.searchClient")}
          autoComplete="off"
          enterKeyHint="search"
          className={cn(phoneFieldClassName, "ps-11")}
        />
      </div>
      <button type="button" onClick={() => onNew(text.trim())} className="text-primary flex min-h-12 w-full items-center gap-3 text-start text-base font-medium">
        <span className="bg-primary/10 grid size-10 place-items-center rounded-full"><UserPlus className="size-5" aria-hidden="true" /></span>
        {t("mobile.newClient")}
      </button>
      {!term && clients.length > 0 && <h3 className="text-muted-foreground text-sm">{t("mobile.recentClients")}</h3>}
      {list.isLoading ? (
        <div className="space-y-2">{[0, 1, 2, 3].map((row) => <Skeleton key={row} className="h-14 w-full rounded-xl" />)}</div>
      ) : list.isError ? (
        <p className="text-muted-foreground py-6 text-center">{t("mobile.loadFailed")}</p>
      ) : term && !clients.length ? (
        <p className="text-muted-foreground py-6 text-center">{t("mobile.noClientFound")}</p>
      ) : (
        <ul className="divide-border/60 divide-y">
          {clients.map((client) => (
            <li key={client.id}>
              <button type="button" onClick={() => onPick(client)} className="flex min-h-14 w-full items-center gap-3 py-2 text-start">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-medium">{clientFullName(client) || t("mobile.unnamedClient")}</span>
                  <span className="text-muted-foreground block truncate text-sm"><bdi dir="ltr">{client.phone_mobile || client.national_id || ""}</bdi></span>
                </span>
                <Chevron className="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
