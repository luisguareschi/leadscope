"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AppSidebar } from "@/components/app-sidebar";
import { AssistantTestProvider } from "@/components/assistant-test/assistant-test-provider";
import { MobileTabBar } from "@/components/mobile-tab-bar";
import { PushLifecycleSync } from "@/components/push/push-lifecycle-sync";
import { SiteHeader } from "@/components/site-header";
import { Button } from "@/components/ui/button";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "cn";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { isAdminPath, isThreadDetailPath } from "@/lib/nav-items";
import { useMe } from "@/lib/queries";
import {
  clearActiveCompany,
  companySelectionFor,
  rememberLastOperatorCompany,
  requestedCompanyFromLocation,
} from "@/lib/support";

/** The tab's stored company is no longer open to this login: archived, removed, or deleted. */
const STALE_COMPANY_CODES = new Set([
  "company_archived",
  "operator_archived",
  "company_not_accessible",
]);

export default function PanelLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { status, signOut, email } = useAuth();
  const queryClient = useQueryClient();
  const me = useMe();
  const router = useRouter();
  const pathname = usePathname();
  const isThreadDetail = isThreadDetailPath(pathname);
  const isKnowledge = pathname === "/knowledge";
  const adminWithoutCompany =
    me.data?.platformAdmin === true && me.data.company == null;
  const adminPlatformPage =
    isAdminPath(pathname) ||
    pathname.startsWith("/companies") ||
    pathname.startsWith("/metrics");
  const staleCompany =
    me.error instanceof ApiError &&
    (me.error.status === 404 ||
      (me.error.code !== undefined &&
        STALE_COMPANY_CODES.has(me.error.code))) &&
    companySelectionFor(email) !== null;
  const blockedMessage =
    me.error instanceof ApiError &&
    me.error.code !== undefined &&
    STALE_COMPANY_CODES.has(me.error.code)
      ? me.error.message
      : "Este usuario no tiene acceso al panel.";

  useEffect(() => {
    if (status === "signed_out") router.replace("/login");
  }, [status, router]);

  useEffect(() => {
    if (adminWithoutCompany && !adminPlatformPage) {
      router.replace("/admin");
    }
  }, [adminWithoutCompany, adminPlatformPage, router]);

  useEffect(() => {
    if (!staleCompany) return;
    const selection = companySelectionFor(email);
    const wasSupport = selection?.kind === "support";
    // Forget the stale pick in sessionStorage, and clear localStorage only if it points to the same
    // stale company (never clobbering a valid lastCompany written by another tab or support access).
    clearActiveCompany(
      wasSupport || !selection
        ? undefined
        : { onlyIfLastCompanyId: selection.companyId },
    );
    if (isAdminPath(pathname)) {
      // Already in the platform panel: evict all company-scoped queries (keeping only
      // platform/admin caches) and reset `/internal/me` in place without flashing errors
      // or wiping active toasts.
      queryClient.removeQueries({
        predicate: ({ queryKey }) => {
          const root = queryKey[0];
          if (root === "me" || root === "admin" || root === "companies") {
            return false;
          }
          if (root === "metrics" && queryKey[1] !== "own") {
            return false;
          }
          return true;
        },
      });
      void queryClient.resetQueries({ queryKey: ["me"] });
      return;
    }
    // A full load drops every cached query of that company.
    window.location.assign(
      wasSupport || pathname.startsWith("/companies") ? "/admin" : "/threads",
    );
  }, [staleCompany, email, pathname, queryClient]);

  useEffect(() => {
    if (!me.isSuccess || !requestedCompanyFromLocation()) return;
    if (email && me.data.company && !me.data.supportAccess) {
      rememberLastOperatorCompany(me.data.company.id, email);
    }
    const url = new URL(window.location.href);
    url.searchParams.delete("company");
    const next = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState(null, "", next);
  }, [me.isSuccess, me.data?.company, me.data?.supportAccess, email, pathname]);

  if (status !== "signed_in" || me.isPending || staleCompany) {
    return (
      <div className="flex min-h-svh items-center justify-center">
        <Spinner className="size-6 text-muted-foreground" />
      </div>
    );
  }

  if (me.isError) {
    return (
      <div className="flex min-h-svh flex-col items-center justify-center gap-4 px-6 text-center">
        <p className="max-w-md text-sm text-muted-foreground">
          {blockedMessage}
        </p>
        <Button
          variant="outline"
          onClick={() => {
            void signOut().then(() => router.replace("/login"));
          }}
        >
          Cerrar sesión
        </Button>
      </div>
    );
  }

  if (adminWithoutCompany && !adminPlatformPage) {
    return (
      <div className="flex min-h-svh items-center justify-center">
        <Spinner className="size-6 text-muted-foreground" />
      </div>
    );
  }

  return (
    <SidebarProvider
      className="max-md:h-dvh max-md:overflow-hidden"
      style={
        {
          "--sidebar-width": "calc(var(--spacing) * 64)",
          // Room for the 40px icon buttons once the sidebar is collapsed to icons.
          "--sidebar-width-icon": "3.5rem",
          "--header-height": "calc(var(--spacing) * 16)",
        } as React.CSSProperties
      }
    >
      <AppSidebar variant="inset" />
      <PushLifecycleSync />
      <AssistantTestProvider>
        {/* Below md the shell is exactly one screen: header, the page's own scroll, tab bar. */}
        <SidebarInset className="max-md:min-h-0 max-md:overflow-hidden">
          {/* Below lg the thread page draws its own compact header. */}
          <SiteHeader
            className={isThreadDetail ? "max-lg:hidden" : undefined}
          />
          <div
            className={cn(
              "@container/main flex flex-1 flex-col gap-4 overscroll-contain max-md:min-h-0 md:gap-6 *:mx-auto *:w-full",
              isKnowledge ? "min-h-0 overflow-hidden" : "overflow-y-auto",
              // From md the inset has an outer margin (spacing * 4 in total) to leave room for.
              isThreadDetail
                ? "pt-0 pb-0 md:max-h-[calc(100svh-var(--spacing)*4)] lg:max-h-[calc(100svh-var(--header-height)-var(--spacing)*4)] lg:pb-4"
                : isKnowledge
                  ? "pt-2 pb-4 *:max-w-350 md:h-[calc(100svh-var(--header-height)-var(--spacing)*4)] md:max-h-[calc(100svh-var(--header-height)-var(--spacing)*4)]"
                  : "pt-2 pb-4 *:max-w-350 md:max-h-[calc(100svh-var(--header-height)-var(--spacing)*4)] md:pb-6",
            )}
          >
            {children}
          </div>
          <MobileTabBar />
        </SidebarInset>
      </AssistantTestProvider>
    </SidebarProvider>
  );
}
