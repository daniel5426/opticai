import { EXAM_TYPES_CHANGED, invalidateExamTypeQueries, invalidateRecordQueries } from "@/lib/record-changes";
import React, { useEffect, Suspense, ReactNode } from "react";
import { ThemeProvider } from "@/components/theme-provider";
import { useTranslation } from "react-i18next";
import "./localization/i18n";
import { router } from "@/routes/router";
import { keepModifiedLinkClicksInApp } from "@/lib/in-app-link-clicks";
import { clearFieldsOnDelete } from "@/lib/delete-clears-field";
import { keepDigitsInNumericFields } from "@/lib/numeric-field-keys";
import { isMessagingTopupId } from "@/lib/messaging-topup-return";
import { RouterProvider } from "@tanstack/react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { authService } from "@/lib/auth/AuthService";
import { LegacyCopyLocalizer } from "@/localization/legacy-copy-localizer";
import { PrintPreviewHost } from "@/components/print-preview/PrintPreviewHost";
import { SaveConflictHost } from "@/components/SaveConflictHost";
import { ConfirmHost } from "@/components/ConfirmHost";
import { confirmLeave, hasUnsavedWork } from "@/lib/unsaved-work";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5, // 5 minutes
      gcTime: 1000 * 60 * 30, // 30 minutes
    },
  },
});

// Simple error boundary component
class ErrorBoundary extends React.Component<{
  children: ReactNode;
  title: string;
  description: string;
  refreshLabel: string;
}> {
  state = { hasError: false, error: null };

  static getDerivedStateFromError(error: unknown) {
    return { hasError: true, error };
  }

  componentDidCatch(error: unknown, info: unknown) {
    console.error("App error:", error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{ padding: "20px", textAlign: "center" }}>
          <h2>{this.props.title}</h2>
          <p>{this.props.description}</p>
          <button
            onClick={() => window.location.reload()}
            style={{
              padding: "8px 16px",
              marginTop: "16px",
              cursor: "pointer",
            }}
          >
            {this.props.refreshLabel}
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// Loading component
const Loading = ({ label }: { label: string }) => (
  <div
    style={{
      display: "flex",
      justifyContent: "center",
      alignItems: "center",
      height: "100vh",
    }}
  >
    {label}
  </div>
);

export default function App() {
  const { t } = useTranslation();

  useEffect(() => {
    if (!window.electronAPI?.platform) return;
    return keepModifiedLinkClicksInApp();
  }, []);

  // A stuck Shift key must not turn digits into !@# in number fields.
  useEffect(() => keepDigitsInNumericFields(), []);
  useEffect(() => clearFieldsOnDelete(), []);

  useEffect(() => {
    // Listen for Google OAuth codes from other tabs (system browser redirect)
    const channel = new BroadcastChannel("google-oauth-channel");
    channel.onmessage = (event) => {
      if (event.data.type === "GOOGLE_AUTH_CODE" && event.data.code) {
        console.log("[App] Received Google OAuth code via BroadcastChannel");
        if (
          window.electronAPI &&
          (window.electronAPI as any).googleOAuthCodeReceived
        ) {
          (window.electronAPI as any).googleOAuthCodeReceived(event.data.code);
        }
      }
    };

    return () => {
      channel.close();
    };
  }, []);

  useEffect(() => window.electronAPI?.onMessagingTopupReturn?.(({ id, company }) => {
    if (isMessagingTopupId(id)) {
      void router.navigate({
        to: company ? '/control-center/settings' : '/settings',
        search: { messaging_topup: `topup-${id}` },
      });
    }
  }), []);

  // Closing the window, restarting for an update and reloading ask like leaving a page does.
  useEffect(() => window.electronAPI?.onConfirmLeave?.(async asking => {
    if (!hasUnsavedWork()) return true;
    asking();
    return confirmLeave();
  }), []);

  useEffect(() => {
    if (!window.electronAPI?.onUserLogoutBeforeClose) return;

    return window.electronAPI.onUserLogoutBeforeClose(async () => {
      await authService.logoutUser();
    });
  }, []);

  useEffect(() => {
    const invalidate = (event: Event) => invalidateRecordQueries(queryClient, event, authService.getSession()?.user?.company_id)
    const refreshExamTypes = () => invalidateExamTypeQueries(queryClient)
    window.addEventListener("prysm:client-records-changed", invalidate)
    window.addEventListener(EXAM_TYPES_CHANGED, refreshExamTypes)
    let previousSession = authService.getSession()
    const unsubscribe = authService.subscribe((_state, session) => {
      if (session?.user?.id !== previousSession?.user?.id ||
          session?.user?.company_id !== previousSession?.user?.company_id ||
          session?.clinic?.id !== previousSession?.clinic?.id) queryClient.clear()
      previousSession = session
    })
    return () => {
      window.removeEventListener("prysm:client-records-changed", invalidate)
      window.removeEventListener(EXAM_TYPES_CHANGED, refreshExamTypes)
      unsubscribe()
    }
  }, [])

  return (
    <ThemeProvider>
    <ErrorBoundary
      title={t("appError")}
      description={t("appErrorDescription")}
      refreshLabel={t("refresh")}
    >
      <QueryClientProvider client={queryClient}>
        <LegacyCopyLocalizer />
        <PrintPreviewHost />
        <SaveConflictHost />
        <ConfirmHost />
        <Suspense fallback={<Loading label={t("loading")} />}>
          <RouterProvider router={router} />
        </Suspense>
      </QueryClientProvider>
    </ErrorBoundary>
    </ThemeProvider>
  );
}

// Rendering is handled in renderer.ts
