"use client";

import { usePathname } from "next/navigation";
import {
  pausedByDetail,
  useToggleAssistantPaused,
} from "@/components/assistant-pause-dialog";
import { MobileCompanySwitcher } from "@/components/company-switcher";
import { HelpTip } from "@/components/help-tip";
import { NavUser } from "@/components/nav-user";
import { StatusDot } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { isAdminPath, isThreadDetailPath } from "@/lib/nav-items";
import { useMe } from "@/lib/queries";
import { cn } from "cn";

function titleFor(pathname: string, platformAdmin: boolean): string {
  if (isAdminPath(pathname)) {
    if (!platformAdmin) return "Sin acceso";
    if (pathname === "/admin") return "Resumen de plataforma";
    if (pathname === "/admin/companies") return "Empresas";
    if (pathname.startsWith("/admin/companies/")) return "Empresa";
    if (pathname.startsWith("/admin/users")) return "Usuarios";
    if (pathname.startsWith("/admin/finance")) return "Finanzas";
    if (pathname.startsWith("/admin/metrics")) return "Métricas de plataforma";
    if (pathname.startsWith("/admin/audit")) return "Auditoría";
    return "Plataforma";
  }
  if (pathname.startsWith("/metrics")) return "Métricas";
  if (pathname.startsWith("/knowledge")) return "Conocimiento";
  if (pathname.startsWith("/probar")) return "Probar asistente";
  if (pathname.startsWith("/settings")) return "Configuración";
  if (pathname.startsWith("/billing")) return "Facturación";
  if (pathname.startsWith("/companies"))
    return platformAdmin ? "Empresas" : "Sin acceso";
  return "Conversaciones";
}

function AssistantPausedButton({
  pausedAt,
  pausedByEmail,
}: {
  pausedAt: string | null;
  pausedByEmail: string | null;
}) {
  const { toggle, isPending } = useToggleAssistantPaused();
  const detail = pausedByDetail(pausedAt, pausedByEmail);

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="sm"
            variant="destructive"
            disabled={isPending}
            onClick={() => toggle(false)}
            aria-label="Asistente pausado. Reanudar asistente"
          />
        }
      >
        {isPending ? <Spinner /> : <StatusDot tone="error" />}
        <span className="hidden sm:inline">Asistente pausado</span>
        <span className="sm:hidden">Pausado</span>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-72">
        {`Asistente pausado para toda la empresa.${detail ? ` ${detail}` : ""} Haz clic para reanudar.`}
      </TooltipContent>
    </Tooltip>
  );
}

export function SiteHeader({ className }: { className?: string }) {
  const pathname = usePathname();
  const me = useMe();
  const company = me.data?.company;
  const hasCompany = Boolean(company);
  const inAdmin = isAdminPath(pathname);
  const supportAccess = me.data?.supportAccess === true;
  const title = titleFor(pathname, me.data?.platformAdmin === true);

  const isThreadDetail = isThreadDetailPath(pathname);

  return (
    <header
      className={cn(
        "flex shrink-0 flex-col justify-center pt-[var(--header-safe-top)] transition-[width,height] ease-linear",
        className,
      )}
    >
      <div
        className={cn(
          "mx-auto grid min-h-14 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 md:h-(--header-height)",
          isThreadDetail ? "lg:px-4" : "max-w-350 lg:px-6",
        )}
      >
        <div className="flex min-w-0 flex-col justify-center py-1.5 md:py-0">
          <div className="flex min-w-0 items-center gap-0.5">
            <h1 className="truncate font-heading text-[22px] leading-tight font-medium tracking-tight lg:text-2xl">
              {title}
            </h1>
            {pathname.startsWith("/metrics") ||
            pathname.startsWith("/admin/metrics") ? (
              <HelpTip label="Cómo se cuentan las métricas">
                Cada lead se cuenta el día de su primer mensaje, con su etapa
                actual. &quot;Ahora mismo&quot; muestra el estado actual sin
                filtro de fechas.
              </HelpTip>
            ) : null}
          </div>
          {/* From md the sidebar's company row is the switcher. */}
          <MobileCompanySwitcher />
        </div>
        <div className="flex min-w-0 items-center justify-end gap-2">
          {!inAdmin && company?.assistantPaused ? (
            <AssistantPausedButton
              pausedAt={company.assistantPausedAt}
              pausedByEmail={company.assistantPausedByEmail}
            />
          ) : null}
          {/* A 44px touch target on phones around the 36px avatar. */}
          <div className="flex max-md:*:data-[slot=dropdown-menu-trigger]:-m-1 max-md:*:data-[slot=dropdown-menu-trigger]:p-1">
            <NavUser
              email={me.data?.operator?.email ?? ""}
              label={
                !inAdmin && hasCompany && !supportAccess
                  ? "Operador"
                  : "Administración"
              }
              showBillingLink={!inAdmin && hasCompany}
            />
          </div>
        </div>
      </div>
    </header>
  );
}
