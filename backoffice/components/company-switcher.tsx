"use client";

import { usePathname, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
  CheckIcon,
  ChevronsUpDownIcon,
  LayoutDashboardIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { cn } from "cn";
import { PickerSheet } from "@/components/threads/stage-picker";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SidebarMenuButton } from "@/components/ui/sidebar";
import { useAuth } from "@/lib/auth";
import { initials } from "@/lib/format";
import { isAdminPath } from "@/lib/nav-items";
import { useCompanies, useMe } from "@/lib/queries";
import {
  clearActiveCompany,
  companySelectionFor,
  enterCompany,
  switchCompany,
} from "@/lib/support";
import type { MeCompany } from "@/lib/types";

const fold = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export type SwitcherCompany = MeCompany & {
  /** Platform admin entering a company they are not an operator of. */
  support: boolean;
};

/**
 * Context switcher for multi-company operators and platform admins.
 * - Regular operators see it only when they belong to 2+ active companies.
 * - Platform admins can switch between the Platform Dashboard (`/admin`) and any active company.
 */
export function useCompanySwitcher() {
  const me = useMe();
  const queryClient = useQueryClient();
  const { email } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const inAdmin = isAdminPath(pathname);
  const isAdmin = me.data?.platformAdmin === true;
  const adminCompanies = useCompanies(isAdmin, "active");

  const ownCompanies: SwitcherCompany[] = (me.data?.companies ?? []).map(
    (company) => ({ ...company, support: false }),
  );
  const ownIds = new Set(ownCompanies.map((company) => company.id));
  const supportCompanies: SwitcherCompany[] = isAdmin
    ? (adminCompanies.data?.companies ?? [])
        .filter((company) => !ownIds.has(company.id))
        .map((company) => ({
          id: company.id,
          name: company.name,
          slug: company.slug,
          assistantPaused: company.assistantPaused,
          support: true,
        }))
        .sort((a, b) => a.name.localeCompare(b.name, "es"))
    : [];

  const companies = [...ownCompanies, ...supportCompanies];
  const active = me.data?.company ?? null;
  const supportAccess = !inAdmin && me.data?.supportAccess === true;
  const enabled =
    Boolean(email) &&
    (isAdmin
      ? true
      : ownCompanies.length > 1 && !me.data?.supportAccess && active !== null);

  const choose = (company: SwitcherCompany) => {
    if (!email) return;
    if (!inAdmin && company.id === active?.id) return;
    const targetPath = inAdmin ? "/threads" : pathname;
    if (
      inAdmin &&
      !company.support &&
      company.id === active?.id &&
      companySelectionFor(email)?.companyId === company.id
    ) {
      router.push("/threads");
      return;
    }
    if (company.support) {
      enterCompany(company.id, email, targetPath);
    } else {
      switchCompany(company.id, email, targetPath);
    }
  };

  const openPlatform = () => {
    if (companySelectionFor(email)?.kind === "support") {
      clearActiveCompany();
      void queryClient.invalidateQueries({ queryKey: ["me"] });
    }
    if (pathname !== "/admin") router.push("/admin");
  };

  return {
    enabled,
    inAdmin,
    isAdmin,
    supportAccess,
    ownCompanies,
    supportCompanies,
    companies,
    active,
    choose,
    openPlatform,
  };
}

function CompanyBadge({
  name,
  className,
}: {
  name: string;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded-md bg-primary/12 text-[10px] font-semibold text-primary dark:bg-primary/20",
        className,
      )}
    >
      {initials(name)}
    </span>
  );
}

function PlatformBadge({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded-md bg-primary/12 text-primary dark:bg-primary/20",
        className,
      )}
    >
      <ShieldCheckIcon className="size-3.5" />
    </span>
  );
}

/** The sidebar's context row: full row when expanded, compact badge icon with tooltip when collapsed. */
export function SidebarCompanySwitcher({
  collapsed = false,
}: {
  collapsed?: boolean;
}) {
  const {
    enabled,
    inAdmin,
    isAdmin,
    supportAccess,
    ownCompanies,
    supportCompanies,
    active,
    choose,
    openPlatform,
  } = useCompanySwitcher();
  if (!enabled) return null;

  const showingPlatform = inAdmin || !active;
  const label = showingPlatform
    ? "Plataforma (Panel de superadmin). Cambiar contexto"
    : `Empresa: ${active.name}${supportAccess ? " (acceso de soporte)" : ""}. Cambiar empresa`;

  return (
    <DropdownMenu>
      {collapsed ? (
        <DropdownMenuTrigger
          aria-label={label}
          render={
            <SidebarMenuButton
              tooltip={label}
              className="relative justify-center rounded-xl bg-card p-0! ring-1 ring-border/60 dark:bg-white/5 dark:ring-0"
            />
          }
        >
          {showingPlatform ? (
            <PlatformBadge className="size-7 rounded-lg [&_svg]:size-4" />
          ) : (
            <CompanyBadge
              name={active.name}
              className="size-7 rounded-lg text-xs"
            />
          )}
          {supportAccess ? (
            <span
              aria-hidden
              className="pointer-events-none absolute -top-0.5 -right-0.5 size-2 rounded-full bg-primary ring-2 ring-sidebar"
            />
          ) : null}
        </DropdownMenuTrigger>
      ) : (
        <DropdownMenuTrigger
          aria-label={label}
          className="flex w-full items-center gap-2.5 rounded-xl bg-card px-2.5 py-2 text-left ring-1 ring-border/60 transition-colors outline-none hover:bg-card/70 focus-visible:ring-3 focus-visible:ring-ring/40 aria-expanded:bg-card/70 dark:bg-white/5 dark:ring-0 dark:hover:bg-white/8 dark:aria-expanded:bg-white/8"
        >
          {showingPlatform ? (
            <PlatformBadge />
          ) : (
            <CompanyBadge name={active.name} />
          )}
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm leading-tight font-medium">
              {showingPlatform ? "Plataforma" : active.name}
            </span>
            {showingPlatform ? (
              <span className="mt-0.5 truncate text-[11px] leading-tight text-muted-foreground">
                Panel de superadmin
              </span>
            ) : supportAccess ? (
              <span className="mt-0.5 inline-flex items-center gap-1 text-[11px] leading-tight font-medium text-primary">
                <ShieldCheckIcon className="size-3 shrink-0" />
                Acceso de soporte
              </span>
            ) : null}
          </span>
          <ChevronsUpDownIcon className="size-4 shrink-0 text-muted-foreground" />
        </DropdownMenuTrigger>
      )}
      <DropdownMenuContent
        className="min-w-64"
        side={collapsed ? "right" : "bottom"}
        align="start"
        sideOffset={6}
      >
        {isAdmin ? (
          <>
            <DropdownMenuGroup>
              <DropdownMenuLabel>Superadmin</DropdownMenuLabel>
              <DropdownMenuItem
                aria-current={inAdmin ? "true" : undefined}
                className="gap-2.5"
                onClick={openPlatform}
              >
                <PlatformBadge />
                <span
                  className={cn("min-w-0 truncate", inAdmin && "font-medium")}
                >
                  Panel de Plataforma
                </span>
                {inAdmin ? (
                  <CheckIcon className="ml-auto text-primary" />
                ) : null}
              </DropdownMenuItem>
            </DropdownMenuGroup>
            {ownCompanies.length > 0 || supportCompanies.length > 0 ? (
              <DropdownMenuSeparator />
            ) : null}
          </>
        ) : null}

        {ownCompanies.length > 0 ? (
          <DropdownMenuGroup>
            <DropdownMenuLabel>Tus empresas</DropdownMenuLabel>
            {ownCompanies.map((company) => {
              const current = !inAdmin && company.id === active?.id;
              return (
                <DropdownMenuItem
                  key={company.id}
                  aria-current={current ? "true" : undefined}
                  className="gap-2.5"
                  onClick={() => choose(company)}
                >
                  <CompanyBadge name={company.name} />
                  <span
                    className={cn("min-w-0 truncate", current && "font-medium")}
                  >
                    {company.name}
                  </span>
                  {current ? (
                    <CheckIcon className="ml-auto text-primary" />
                  ) : null}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuGroup>
        ) : null}

        {supportCompanies.length > 0 ? (
          <>
            {ownCompanies.length > 0 ? <DropdownMenuSeparator /> : null}
            <DropdownMenuGroup>
              <DropdownMenuLabel className="flex items-center gap-1.5">
                <ShieldCheckIcon className="size-3.5 text-primary" />
                {ownCompanies.length > 0
                  ? "Otras empresas · Soporte"
                  : "Empresas · Soporte"}
              </DropdownMenuLabel>
              {supportCompanies.map((company) => {
                const current = !inAdmin && company.id === active?.id;
                return (
                  <DropdownMenuItem
                    key={company.id}
                    aria-current={current ? "true" : undefined}
                    className="gap-2.5"
                    onClick={() => choose(company)}
                  >
                    <CompanyBadge name={company.name} />
                    <span
                      className={cn(
                        "min-w-0 truncate",
                        current && "font-medium",
                      )}
                    >
                      {company.name}
                    </span>
                    {current ? (
                      <CheckIcon className="ml-auto text-primary" />
                    ) : null}
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuGroup>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type MobileSwitcherOption =
  { kind: "platform" } | { kind: "company"; company: SwitcherCompany };

/** Below md: a tappable subtitle under the page title that opens the context switcher as a bottom sheet. */
export function MobileCompanySwitcher() {
  const {
    enabled,
    inAdmin,
    isAdmin,
    supportAccess,
    companies,
    active,
    choose,
    openPlatform,
  } = useCompanySwitcher();
  if (!enabled) return null;

  const companyOptions: SwitcherCompany[] =
    companies.length > 0
      ? companies
      : active
        ? [{ ...active, support: supportAccess }]
        : [];

  const options: MobileSwitcherOption[] = [
    ...(isAdmin ? ([{ kind: "platform" }] as const) : []),
    ...companyOptions.map((company) => ({
      kind: "company" as const,
      company,
    })),
  ];

  if (options.length === 0) return null;

  const showingPlatform = inAdmin || !active;
  const triggerLabel = showingPlatform
    ? "Plataforma (Panel de superadmin). Cambiar contexto"
    : `Empresa: ${active.name}${supportAccess ? " (acceso de soporte)" : ""}. Cambiar empresa`;

  return (
    <PickerSheet
      title={isAdmin ? "Cambiar contexto" : "Cambiar empresa"}
      options={options}
      getKey={(option) =>
        option.kind === "platform" ? "__platform__" : option.company.id
      }
      isSelected={(option) =>
        option.kind === "platform"
          ? inAdmin
          : !inAdmin && option.company.id === active?.id
      }
      filter={(option, query) => {
        const text =
          option.kind === "platform"
            ? "panel de plataforma superadmin"
            : fold(option.company.name);
        return fold(query)
          .trim()
          .split(/\s+/)
          .every((word) => text.includes(word));
      }}
      renderOption={(option) =>
        option.kind === "platform" ? (
          <>
            <PlatformBadge className="size-8 [&_svg]:size-4" />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate font-medium">Panel de Plataforma</span>
              <span className="truncate text-xs text-muted-foreground">
                Superadmin
              </span>
            </span>
            <LayoutDashboardIcon className="size-4 shrink-0 text-muted-foreground" />
          </>
        ) : (
          <>
            <CompanyBadge
              name={option.company.name}
              className="size-8 text-xs"
            />
            <span className="min-w-0 flex-1 truncate">
              {option.company.name}
            </span>
            {option.company.support ? (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary/12 px-2 py-0.5 text-[11px] font-medium text-primary">
                <ShieldCheckIcon className="size-3" />
                Soporte
              </span>
            ) : null}
          </>
        )
      }
      onSelect={(option) => {
        if (option.kind === "platform") {
          openPlatform();
        } else {
          choose(option.company);
        }
      }}
      searchPlaceholder={
        isAdmin ? "Buscar empresa o panel…" : "Buscar empresa…"
      }
      emptyText="No hay coincidencias."
      trigger={
        <button
          type="button"
          className="-ml-1.5 inline-flex max-w-full min-w-0 items-center gap-1.5 self-start rounded-lg px-1.5 py-0.5 text-left text-[13px] font-medium text-muted-foreground transition-colors outline-none [-webkit-tap-highlight-color:transparent] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 active:bg-accent md:hidden"
        />
      }
      triggerLabel={triggerLabel}
    >
      {showingPlatform ? (
        <PlatformBadge className="size-4.5 rounded-[5px] [&_svg]:size-3" />
      ) : (
        <CompanyBadge
          name={active.name}
          className="size-4.5 rounded-[5px] text-[9px]"
        />
      )}
      <span className="min-w-0 truncate">
        {showingPlatform ? "Plataforma" : active.name}
      </span>
      {showingPlatform ? (
        <span className="inline-flex shrink-0 items-center rounded-full bg-primary/12 px-1.5 py-0.5 text-[10px] leading-none font-semibold text-primary">
          Superadmin
        </span>
      ) : supportAccess ? (
        <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-primary/12 px-1.5 py-0.5 text-[10px] leading-none font-semibold text-primary">
          Soporte
        </span>
      ) : null}
    </PickerSheet>
  );
}
