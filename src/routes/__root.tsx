import { ScannerProvider } from "@/components/scanner/ScannerProvider";
import React from "react";
import BaseLayout from "@/layouts/BaseLayout";
import { Outlet, createRootRoute, useRouterState } from "@tanstack/react-router";
import { SignInAgainHost } from "@/components/SignInAgainHost";
import { UserProvider, useUser } from "@/contexts/UserContext";
import { ServerStatusProvider } from "@/contexts/ServerStatusContext";

export const RootRoute = createRootRoute({
  component: Root,
});

function Root() {
  const isAppearanceGallery = useRouterState({
    select: state => import.meta.env.DEV && state.location.pathname === "/dev/appearance",
  });
  const content = (
    <UserProvider>
      <StaffWorkspace />
      <SignInAgainHost />
    </UserProvider>
  );
  // The synthetic gallery must remain inspectable when the clinic API is offline.
  if (isAppearanceGallery) return content;
  return (
    <ServerStatusProvider>
      {content}
    </ServerStatusProvider>
  );
}

function StaffWorkspace() {
  const { currentClinic, currentUser } = useUser();
  // Reset page drafts and scanner bindings when the staff or clinic changes.
  const scope = JSON.stringify([currentUser?.company_id, currentClinic?.id, currentUser?.id]);
  return (
    <ScannerProvider key={scope}>
      <BaseLayout><Outlet /></BaseLayout>
    </ScannerProvider>
  );
}
