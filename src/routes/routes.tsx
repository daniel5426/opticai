import { validateMessagingTopupSearch } from "@/lib/messaging-topup-return";
import { parseClientSearchFields } from "@/lib/client-search-fields";
import { createRoute, redirect } from "@tanstack/react-router";
import { campaignsEnabled } from "@/lib/feature-flags";
import { lazy } from "react";
import { RootRoute } from "./__root";
import HomePage from "../pages/HomePage";
import ControlCenterPage from "../pages/ControlCenterPage";
import ControlCenterDashboardPage from "../pages/ControlCenterDashboardPage";
import ControlCenterUsersPage from "../pages/ControlCenterUsersPage";
import ControlCenterClinicsPage from "../pages/ControlCenterClinicsPage";
import ControlCenterSettingsPage from "../pages/ControlCenterSettingsPage";
import ControlCenterReportsPage from "../pages/ControlCenterReportsPage";
import SecondPage from "@/pages/SecondPage";
import ClientsPage from "@/pages/ClientsPage";
import ClientsMergePage from "@/pages/ClientsMergePage";
import ClientDetailPage from "@/pages/ClientDetailPage";
import NewClientPage from "@/pages/NewClientPage";
import ExamDetailPage from "@/pages/ExamDetailPage";
import OrderDetailPage from "@/pages/OrderDetailPage";
import AllReferralsPage from "@/pages/AllReferralsPage";
import AllAppointmentsPage from "@/pages/AllAppointmentsPage";
import AllFilesPage from "@/pages/AllFilesPage";
import SettingsPage from "@/pages/SettingsPage";
import UserSelectionPage from "@/pages/UserSelectionPage";
import { AIAssistantPage } from "@/pages/AIAssistantPage";
import ExamLayoutsPage from "@/pages/ExamLayoutsPage";
import ExamLayoutEditorPage from "@/pages/ExamLayoutEditorPage";
import WorkerStatsPage from "@/pages/WorkerStatsPage";
import CampaignsPage from "@/pages/CampaignsPage";
import ReferralDetailPage from "../pages/ReferralDetailPage";
import AllExamsPage from "@/pages/AllExamsPage";
import AllOrdersPage from "@/pages/AllOrdersPage";
import InventoryPage from "@/pages/InventoryPage";
import AllUsersPage from "@/pages/AllUsersPage";
import AuthCallbackPage from "@/pages/AuthCallbackPage";
import GoogleAuthCallbackPage from "@/pages/GoogleAuthCallbackPage";
import { normalizeColumnFiltersParam } from "@/lib/column-filters";
import { withPhoneScreen } from "@/mobile/phone-shell-context";

const getSearchString = (search: Record<string, unknown>, key: string) =>
  typeof search[key] === "string" ? (search[key] as string) : ""

const getPositiveSearchNumber = (search: Record<string, unknown>, key: string) => {
  const value = Number(search[key])
  return Number.isFinite(value) && value > 0 ? value : 1
}

const getOptionalFilter = (search: Record<string, unknown>, key: string) => {
  const value = search[key]
  return typeof value === "string" && value.length > 0 ? value : "all"
}

const getClientsMode = (search: Record<string, unknown>) =>
  search.mode === "families" ? "families" : "clients"

// TODO: Steps to add a new route:
// 1. Create a new page component in the '../pages/' directory (e.g., NewPage.tsx)
// 2. Import the new page component at the top of this file
// 3. Define a new route for the page using createRoute()
// 4. Add the new route to the routeTree in RootRoute.addChildren([...])
// 5. Add a new Link in the navigation section of RootRoute if needed

// Example of adding a new route:
// 1. Create '../pages/NewPage.tsx'
// 2. Import: import NewPage from '../pages/NewPage';
// 3. Define route:
//    const NewRoute = createRoute({
//      getParentRoute: () => RootRoute,
//      path: '/new',
//      component: NewPage,
//    });
// 4. Add to routeTree: RootRoute.addChildren([HomeRoute, NewRoute, ...])
// 5. Add Link: <Link to="/new">New Page</Link>

export const HomeRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/",
  component: ControlCenterPage,
});

export const DashboardRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/dashboard",
  validateSearch: (search: Record<string, unknown>) => ({
    clinicId: typeof search.clinicId === "string" ? (search.clinicId as string) : undefined,
    refresh: typeof search.refresh === "string" ? (search.refresh as string) : undefined,
  }),
  component: withPhoneScreen(HomePage, () => import("@/mobile/PhoneCalendarPage")),
});

export const ControlCenterRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/control-center",
  component: ControlCenterPage,
});


export const ControlCenterDashboardRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/control-center/dashboard",
  validateSearch: (search: Record<string, unknown>) => ({
    companyId: search.companyId as string,
    companyName: search.companyName as string,
    fromSetup: search.fromSetup as string,
  }),
  component: withPhoneScreen(ControlCenterDashboardPage, () => import("@/mobile/PhoneDashboardPage")),
});

export const ControlCenterUsersRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/control-center/users",
  component: ControlCenterUsersPage,
});

export const ControlCenterClinicsRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/control-center/clinics",
  component: ControlCenterClinicsPage,
});

export const ControlCenterReportsRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/control-center/clinics/$clinicId/reports",
  validateSearch: (search: Record<string, unknown>) => ({
    name: typeof search.name === "string" ? search.name : undefined,
  }),
  component: ControlCenterReportsPage,
});

export const ControlCenterSettingsRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/control-center/settings",
  validateSearch: validateMessagingTopupSearch,
  component: ControlCenterSettingsPage,
});


export const UserSelectionRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/user-selection",
  component: UserSelectionPage,
});

export const SecondPageRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/second-page",
  component: SecondPage,
});

export const ClientsRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/clients",
  validateSearch: (search: Record<string, unknown>) => ({
    mode: getClientsMode(search),
    q: getSearchString(search, "q"),
    ...parseClientSearchFields(search),
    filters: normalizeColumnFiltersParam(search.filters),
    page: getPositiveSearchNumber(search, "page"),
    gender: getOptionalFilter(search, "gender"),
    clinic: getSearchString(search, "clinic"),
    sort: getSearchString(search, "sort"),
  }),
  component: ClientsPage,
});

export const NewClientRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/clients/new",
  component: NewClientPage,
});

export const ClientsMergeRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/clients/merge",
  component: ClientsMergePage,
});

export const ClientDetailRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/clients/$clientId",
  component: ClientDetailPage,
  validateSearch: (search: Record<string, unknown>) => ({
    tab: search.tab as string,
  }),
});

export const ExamDetailRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/clients/$clientId/exams/$examId",
  component: ExamDetailPage,
  // After a refresh the router reads the id from the address as a number.
  validateSearch: (search: Record<string, unknown>) => ({
    layoutId: typeof search.layoutId === "string" || typeof search.layoutId === "number" ? String(search.layoutId) : undefined,
  }),
});

export const OrderDetailRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/clients/$clientId/orders/$orderId",
  component: OrderDetailPage,
});

export const ReferralDetailRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/clients/$clientId/referrals/$referralId",
  component: ReferralDetailPage,
});

// Global pages routes
export const AllExamsRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/exams",
  validateSearch: (search: Record<string, unknown>) => ({
    q: getSearchString(search, "q"),
    ...parseClientSearchFields(search),
    filters: normalizeColumnFiltersParam(search.filters),
    page: getPositiveSearchNumber(search, "page"),
    testName: getOptionalFilter(search, "testName"),
    sort: getSearchString(search, "sort"),
  }),
  component: AllExamsPage,
});

export const AllOrdersRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/orders",
  validateSearch: (search: Record<string, unknown>) => ({
    q: getSearchString(search, "q"),
    ...parseClientSearchFields(search),
    page: getPositiveSearchNumber(search, "page"),
    kind: getOptionalFilter(search, "kind"),
    status: getOptionalFilter(search, "status"),
    sort: getSearchString(search, "sort"),
  }),
  component: AllOrdersPage,
});

export const InventoryRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/inventory",
  component: InventoryPage,
});


export const AllReferralsRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/referrals",
  validateSearch: (search: Record<string, unknown>) => ({
    q: getSearchString(search, "q"),
    ...parseClientSearchFields(search),
    page: getPositiveSearchNumber(search, "page"),
    urgency: getOptionalFilter(search, "urgency"),
    filters: normalizeColumnFiltersParam(search.filters),
    referralType: getOptionalFilter(search, "referralType"),
    sort: getSearchString(search, "sort"),
  }),
  component: AllReferralsPage,
});

export const AllAppointmentsRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/appointments",
  validateSearch: (search: Record<string, unknown>) => ({
    q: getSearchString(search, "q"),
    ...parseClientSearchFields(search),
    filters: normalizeColumnFiltersParam(search.filters),
    page: getPositiveSearchNumber(search, "page"),
    dateScope: getOptionalFilter(search, "dateScope"),
    examName: getOptionalFilter(search, "examName"),
    sort: getSearchString(search, "sort"),
  }),
  component: AllAppointmentsPage,
});

export const AllFilesRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/files",
  validateSearch: (search: Record<string, unknown>) => ({
    q: getSearchString(search, "q"),
    ...parseClientSearchFields(search),
    filters: normalizeColumnFiltersParam(search.filters),
    page: getPositiveSearchNumber(search, "page"),
    fileCategory: getOptionalFilter(search, "fileCategory"),
    sort: getSearchString(search, "sort"),
  }),
  component: AllFilesPage,
});

export const AllUsersRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/users",
  validateSearch: (search: Record<string, unknown>) => ({
    q: getSearchString(search, "q"),
    filters: normalizeColumnFiltersParam(search.filters),
    page: getPositiveSearchNumber(search, "page"),
    role: getOptionalFilter(search, "role"),
    clinicScope: getOptionalFilter(search, "clinicScope"),
    sort: getSearchString(search, "sort"),
  }),
  component: AllUsersPage,
});

export const SettingsRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/settings",
  validateSearch: validateMessagingTopupSearch,
  component: SettingsPage,
});

export const AIAssistantRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/ai-assistant",
  component: withPhoneScreen(AIAssistantPage, () => import("@/mobile/PhoneAssistantPage")),
});


export const ExamLayoutsRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/exam-layouts",
  validateSearch: (search: Record<string, unknown>) => ({
    q: getSearchString(search, "q"),
    type: getOptionalFilter(search, "type"),
    filters: normalizeColumnFiltersParam(search.filters),
  }),
  component: ExamLayoutsPage,
});

export const ExamLayoutEditorDetailRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/exam-layouts/$layoutId",
  component: ExamLayoutEditorPage,
  validateSearch: (search: Record<string, unknown>) => ({ name: search.name as string }),
});

export const WorkerStatsRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/worker-stats",
  component: withPhoneScreen(WorkerStatsPage, () => import("@/mobile/PhoneAttendancePage")),
});

export const CampaignsRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/campaigns",
  beforeLoad: () => { if (!campaignsEnabled) throw redirect({ to: "/dashboard" }); },
  validateSearch: (search: Record<string, unknown>) => ({ campaign: Number(search.campaign) > 0 ? Number(search.campaign) : undefined }),
  component: CampaignsPage,
});

const localUiTestRoutes = import.meta.env.DEV
  ? [
      createRoute({
        getParentRoute: () => RootRoute,
        path: "/dev/ui-tests",
        component: lazy(() => import("@/pages/LocalUiTestsPage")),
      }),
      createRoute({
        getParentRoute: () => RootRoute,
        path: "/dev/appearance",
        component: lazy(() => import("@/pages/AppearanceGalleryPage")),
      }),
    ]
  : [];

export const AuthCallbackRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/auth/callback",
  component: AuthCallbackPage,
});

export const GoogleAuthCallbackRoute = createRoute({
  getParentRoute: () => RootRoute,
  path: "/oauth/callback",
  component: GoogleAuthCallbackPage,
});

export const rootTree = RootRoute.addChildren([
  HomeRoute,
  DashboardRoute,
  ControlCenterRoute,
  ControlCenterDashboardRoute,
  ControlCenterUsersRoute,
  ControlCenterClinicsRoute,
  ControlCenterReportsRoute,
  ControlCenterSettingsRoute,
  UserSelectionRoute,
  SecondPageRoute,
  ClientsRoute,
  NewClientRoute,
  ClientsMergeRoute,
  ClientDetailRoute,
  ExamDetailRoute,
  OrderDetailRoute,
  ReferralDetailRoute,
  AllExamsRoute,
  AllOrdersRoute,
  InventoryRoute,
  AllReferralsRoute,
  AllAppointmentsRoute,
  AllFilesRoute,
  AllUsersRoute,
  SettingsRoute,
  AIAssistantRoute,
  ExamLayoutsRoute,
  ExamLayoutEditorDetailRoute,
  WorkerStatsRoute,
  CampaignsRoute,
  ...localUiTestRoutes,
  AuthCallbackRoute,
  GoogleAuthCallbackRoute,
]);
