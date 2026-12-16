import React from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { OrderGroupList } from "@/components/order-groups/OrderGroupList";
import { TableListPageContent } from "@/components/table-list-layout";
import { SiteHeader } from "@/components/site-header";
import { clientSearchUrlValues, type ClientSearchFields } from "@/lib/client-search-fields";

export default function AllOrdersPage() {
  const { t } = useTranslation();
  const search = useSearch({ from: "/orders" });
  const navigate = useNavigate();
  const clientSearchFields = React.useMemo(
    () => ({ firstName: search.firstName ?? "", lastName: search.lastName ?? "", idNumber: search.idNumber ?? "", phone: search.phone ?? "" }),
    [search.firstName, search.lastName, search.idNumber, search.phone],
  );
  const changeClientSearchFields = (fields: ClientSearchFields) =>
    void navigate({ to: "/orders", search: (previous) => ({ ...previous, ...clientSearchUrlValues(fields) }), replace: true });
  return <><SiteHeader title={t('orderGroupOrders')} /><TableListPageContent><OrderGroupList clientSearchFields={clientSearchFields} onClientSearchFieldsChange={changeClientSearchFields} /></TableListPageContent></>;
}
