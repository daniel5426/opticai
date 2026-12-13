import React, { createContext, lazy, useContext } from "react";
import { Skeleton } from "@/components/ui/skeleton";

/** True inside the managers' phone layout. Set once by the app layout, so the shell and its pages always agree. */
export const PhoneShellContext = createContext(false);
export const usePhoneShell = () => useContext(PhoneShellContext);

function ScreenLoading() {
  return (
    <div className="space-y-3 p-4" aria-hidden="true">
      <Skeleton className="h-9 w-40" />
      <Skeleton className="h-28 w-full rounded-2xl" />
      <Skeleton className="h-28 w-full rounded-2xl" />
    </div>
  );
}

/** A route's page: its own screen in the phone layout, the usual page everywhere else. */
export function withPhoneScreen(Desktop: React.ComponentType, load: () => Promise<{ default: React.ComponentType }>) {
  const Phone = lazy(load);
  return function ResponsivePage() {
    if (!usePhoneShell()) return <Desktop />;
    return (
      <React.Suspense fallback={<ScreenLoading />}>
        <Phone />
      </React.Suspense>
    );
  };
}
