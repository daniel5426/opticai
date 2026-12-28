import type React from "react";
import { focusTabPathNeighbor } from "@/lib/clinical-input-navigation";

/**
 * The order Tab moves through a card, by each field's data-tab-stop, where it differs from the rows on screen.
 * Every field of the card is listed, so none is left out of the keyboard's reach.
 */
const path = (...stops: string[]) => stops.join(" ");

// Both eyes' powers, the combined PD, and then the fields that are filled less often.
export const RETINOSCOPY_TAB_PATH = path(
  "r-sph", "r-cyl", "r-ax", "l-sph", "l-cyl", "l-ax",
  "c-pd_far", "c-pd_close", "r-reflex", "l-reflex",
  "r-pd_far", "r-pd_close", "l-pd_far", "l-pd_close",
);

// SE fills itself from the powers.
export const OBJECTIVE_TAB_PATH = path("r-sph", "r-cyl", "r-ax", "l-sph", "l-cyl", "l-ax", "r-se", "l-se");

// AVG and CYL fill themselves from the two readings.
export const KERATOMETER_CONTACT_LENS_TAB_PATH = path(
  "r-rh", "r-rv", "r-ax", "r-ecc", "l-rh", "l-rv", "l-ax", "l-ecc",
  "r-avg", "r-cyl", "l-avg", "l-cyl",
);

/** Props for the element around a card's fields that makes Tab follow the path. */
export const tabPathProps = (tabPath: string) => ({
  "data-tab-path": tabPath,
  onKeyDownCapture: (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey) return;
    if (focusTabPathNeighbor(event.target as HTMLElement, event.shiftKey ? "previous" : "next")) event.preventDefault();
  },
});
