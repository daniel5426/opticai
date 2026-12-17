import React from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight, UserPlus } from "lucide-react";
import { LoadError } from "@/components/LoadError";
import { Skeleton } from "@/components/ui/skeleton";
import { useUser } from "@/contexts/UserContext";
import { useRecentClients } from "@/hooks/client/useRecentClients";
import { apiClient } from "@/lib/api-client";
import { clientFullName } from "@/lib/client-name";
import type { Client } from "@/lib/db/schema-interface";
import { useAppLocale } from "@/localization/use-app-locale";
import { cn } from "@/utils/tailwind";
import { EMPTY_CLIENT_SEARCH, hasClientSearch, useClientSearchFields, type ClientSearchFields, type ClientSearchKey } from "@/lib/client-search-fields";
import { phoneFieldClassName } from "../PhoneSheet";

/** Finds a client by name, phone or ID number, starting from the ones seen lately. */
const FIELDS: { key: ClientSearchKey; label: string; numeric?: boolean }[] = [
  { key: "firstName", label: "clientSearch.firstName" },
  { key: "lastName", label: "clientSearch.lastName" },
  { key: "idNumber", label: "clientSearch.nationalId", numeric: true },
  { key: "phone", label: "clientSearch.phone", numeric: true },
];

export function ClientPicker({ onPick, onNew }: { onPick: (client: Client) => void; onNew: (typed: ClientSearchFields) => void }) {
  const { t } = useTranslation();
  const { direction } = useAppLocale();
  const { currentClinic } = useUser();
  const [term, setTerm] = React.useState<ClientSearchFields>(EMPTY_CLIENT_SEARCH);
  const search = useClientSearchFields(term, setTerm);
  const searching = hasClientSearch(term);
  const recent = useRecentClients(!searching);
  const found = useQuery({
    queryKey: ["mobile", "client-search", currentClinic?.id, term],
    enabled: Boolean(searching && currentClinic?.id),
    queryFn: async () => {
      const response = await apiClient.getClientsPaginated(undefined, { allClinics: true, clientFields: term, limit: 20, offset: 0, order: "id_desc", includeTotal: false });
      if (response.error) throw new Error(response.error);
      return response.data?.items || [];
    },
  });
  const list = searching ? found : recent;
  const clients: Client[] = searching ? found.data || [] : (recent.data || []).flatMap((visit) => (visit.client?.id ? [visit.client] : []));
  const Chevron = direction === "rtl" ? ChevronLeft : ChevronRight;

  return (
    <div className="space-y-3">
      <div role="group" aria-label={t("clientSearch.groupLabel")} dir={direction} className="grid grid-cols-2 gap-2">
        {FIELDS.map(({ key, label, numeric }) => (
          <input
            key={key}
            type="search"
            value={search.values[key]}
            onChange={(event) => search.setField(key, event.target.value)}
            placeholder={t(label)}
            aria-label={t(label)}
            autoComplete="off"
            enterKeyHint="search"
            inputMode={numeric ? "tel" : undefined}
            dir={numeric ? "ltr" : direction}
            className={cn(phoneFieldClassName, numeric && direction === "rtl" && "text-right")}
          />
        ))}
      </div>
      <button type="button" onClick={() => onNew(search.values)} className="text-primary flex min-h-12 w-full items-center gap-3 text-start text-base font-medium">
        <UserPlus className="size-5" aria-hidden="true" />
        {t("mobile.newClient")}
      </button>
      {!searching && clients.length > 0 && <h3 className="text-muted-foreground text-sm">{t("mobile.recentClients")}</h3>}
      {list.isLoading ? (
        <div className="space-y-2">{[0, 1, 2, 3].map((row) => <Skeleton key={row} className="h-14 w-full rounded-lg" />)}</div>
      ) : list.isError ? (
        <LoadError message={t("mobile.loadFailed")} onRetry={() => void list.refetch()} />
      ) : searching && !clients.length ? (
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
