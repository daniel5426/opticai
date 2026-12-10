export type DashboardScope = "branch" | "all";
const KEY = "prysm:phone-dashboard-scope";

/** The dashboard opens on the chosen branch, or on the whole company if that was picked last in this tab. */
export function dashboardScope(): DashboardScope {
  try {
    return sessionStorage.getItem(KEY) === "all" ? "all" : "branch";
  } catch {
    return "branch";
  }
}

export function rememberDashboardScope(scope: DashboardScope) {
  try {
    sessionStorage.setItem(KEY, scope);
  } catch {
    // The dashboard then opens on the branch.
  }
}
