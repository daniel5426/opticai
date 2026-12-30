import React from "react";
import { History } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useHelperTabIndex } from "@/lib/order-tab-stops";

/** Opens the client's orders, to fill the card from one; shown beside the card's title. */
export function OrdersHistoryButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  const tabIndex = useHelperTabIndex();
  return (
    <button
      type="button"
      tabIndex={tabIndex}
      onClick={onClick}
      title={t("ordersHistoryButton")}
      aria-label={t("ordersHistoryButton")}
      className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-orange-600 hover:bg-orange-100 hover:text-orange-800 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <History className="size-3.5" />
    </button>
  );
}
