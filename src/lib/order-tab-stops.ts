import { createContext, useContext } from "react";

/**
 * In an order, Tab goes from field to field: the right eye, the left eye, and then the fields after them. The small
 * buttons around the fields (toolbox, fill from an earlier order, calendar, clear) stay on the mouse. Exams keep theirs.
 */
export const OrderTabStopsContext = createContext(false);

export const useInOrderTabStops = () => useContext(OrderTabStopsContext);

/** The tabIndex of a small button beside the fields. Undefined outside an order, so it stays as it was there. */
export const useHelperTabIndex = () => (useInOrderTabStops() ? -1 : undefined);
