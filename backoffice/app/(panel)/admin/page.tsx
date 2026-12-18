"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import {
  AlertCircleIcon,
  AlertTriangleIcon,
  ArrowRightIcon,
  CheckCircle2Icon,
  ChevronRightIcon,
  LogInIcon,
  PlusIcon,
  ScrollTextIcon,
} from "lucide-react";
import { cn } from "cn";
import { AdminGuard } from "@/components/admin/admin-guard";
import {
  PAYMENT_STATUS_META,
  PaymentStatusPill,
} from "@/components/admin/billing-helpers";
import { FinanceHistoryChart } from "@/components/admin/finance-history-chart";
import { MonthPicker } from "@/components/admin/month-picker";
import { CreateCompanyDialog } from "@/components/companies/create-company-form";
import { Panel, StatusDot, StatusPill, StatusText } from "@/components/panel";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAuth } from "@/lib/auth";
import { initials } from "@/lib/format";
import {
  currentYearMonth,
  formatCentsUsd,
  isValidYearMonth,
  kapsoStatusTone,
} from "@/lib/kapso-plans";
import { formatCount } from "@/lib/metrics-format";
import { useAdminOverview, useMe } from "@/lib/queries";
import { enterCompany } from "@/lib/support";
import type { AdminAlert, AdminCompanyRow } from "@/lib/types";

function alertHref(alert: AdminAlert): string {
  if (alert.kind === "overdue_charge") {
    return `/admin/companies/${alert.companyId}?tab=billing`;
  }
  if (alert.kind === "kapso_near_limit") {
    return `/admin/companies/${alert.companyId}?tab=kapso`;
  }
  return `/admin/companies/${alert.companyId}`;
}

function hubspotTone(
  value: AdminCompanyRow["integrations"]["hubspot"],
): "ok" | "warning" | "muted" {
  if (value === true || value === "enabled") return "ok";
  if (value === "unconfigured") return "warning";
  return "muted";
}

function OverviewSkeleton() {
  return (
    <div className="flex flex-col gap-5 px-4 lg:px-6">
      <Skeleton className="h-10 w-64" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {Array.from({ length: 5 }, (_, index) => (
          <Skeleton key={index} className="h-24 rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-80 rounded-xl" />
      <Skeleton className="h-64 rounded-xl" />
    </div>
  );
}

function OverviewContent() {
  const me = useMe();
  const { email } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const isAdmin = me.data?.platformAdmin === true;

  const rawMonth = params.get("month");
  const month = isValidYearMonth(rawMonth) ? rawMonth : currentYearMonth();
  const [creating, setCreating] = useState(false);

  const query = useAdminOverview(month, isAdmin);

  const setMonth = (next: string) => {
    const updated = new URLSearchParams(params);
    if (next === currentYearMonth()) updated.delete("month");
    else updated.set("month", next);
    const qs = updated.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  if (query.isPending && !query.data) return <OverviewSkeleton />;

  const data = query.data;
  const activeCompanies = (data?.companies ?? []).filter(
    (company) => company.archivedAt === null,
  );

  const kpis = data?.kpis;
  const tiles = kpis
    ? [
        {
          label: "Empresas activas",
          value: formatCount(kpis.activeCompanies),
          caption: `${formatCount(kpis.totalActiveOperators)} ${kpis.totalActiveOperators === 1 ? "operador activo" : "operadores activos"}${kpis.archivedCompanies > 0 ? ` · ${formatCount(kpis.archivedCompanies)} ${kpis.archivedCompanies === 1 ? "archivada" : "archivadas"}` : ""}`,
          valueClass: undefined,
        },
        {
          label: "MRR contratado",
          value: formatCentsUsd(kpis.mrrCents),
          caption: `Facturado este mes: ${formatCentsUsd(kpis.billedCents)}`,
          valueClass: undefined,
        },
        {
          label: "Cobrado este mes",
          value: formatCentsUsd(kpis.collectedCents),
          caption:
            kpis.overdueCount > 0
              ? `Pendiente: ${formatCentsUsd(kpis.pendingCents)} · Vencido: ${formatCentsUsd(kpis.overdueCents)}`
              : `Pendiente: ${formatCentsUsd(kpis.pendingCents)}`,
          valueClass: "text-status-ok",
        },
        {
          label: "Costos del mes",
          value: formatCentsUsd(kpis.totalCostsCents),
          caption: `Fijos: ${formatCentsUsd(kpis.fixedCostsCents)} · Anthropic: ${formatCentsUsd(kpis.absorbedAnthropicCents)}`,
          valueClass: undefined,
        },
        {
          label: "Margen neto",
          value: formatCentsUsd(kpis.netMarginCents),
          caption:
            kpis.netMarginCents >= 0
              ? "Cobrado menos costos totales"
              : "Costos por encima de lo cobrado",
          valueClass:
            kpis.netMarginCents < 0 ? "text-destructive" : "text-status-ok",
        },
      ]
    : [];

  return (
    <div className="@container/content flex flex-col gap-6 px-4 lg:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <MonthPicker month={month} onChange={setMonth} />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            render={<Link href="/admin/audit" />}
          >
            <ScrollTextIcon />
            Auditoría
          </Button>
          <Button size="sm" onClick={() => setCreating(true)}>
            <PlusIcon />
            Nueva empresa
          </Button>
        </div>
      </div>

      {query.isError ? (
        <Alert variant="destructive">
          <AlertTitle>No se pudo cargar el resumen de plataforma</AlertTitle>
          <AlertDescription>{query.error.message}</AlertDescription>
        </Alert>
      ) : null}

      {tiles.length > 0 ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          {tiles.map((tile) => (
            <div
              key={tile.label}
              className="flex min-w-0 flex-col gap-1 rounded-xl bg-card px-4 py-4 ring-1 ring-border/60 first:col-span-2 md:first:col-span-1 dark:ring-0"
            >
              <p className="text-[13px] leading-snug text-muted-foreground">
                {tile.label}
              </p>
              <p
                className={cn(
                  "font-heading text-2xl font-semibold tracking-tight tabular-nums",
                  tile.valueClass,
                )}
              >
                {tile.value}
              </p>
              <p className="text-xs leading-snug text-pretty text-muted-foreground">
                {tile.caption}
              </p>
            </div>
          ))}
        </div>
      ) : null}

      {data ? (
        <Panel
          title="Atención requerida"
          description="Alertas operativas, consumo de Kapso y cobros vencidos."
          actions={
            data.alerts.length === 0 ? (
              <StatusPill tone="ok">Todo al día</StatusPill>
            ) : (
              <StatusPill
                tone={
                  data.alerts.some((a) => a.severity === "error")
                    ? "error"
                    : "warning"
                }
              >
                {data.alerts.length}{" "}
                {data.alerts.length === 1 ? "alerta" : "alertas"}
              </StatusPill>
            )
          }
        >
          {data.alerts.length === 0 ? (
            <div className="flex items-center gap-3 px-5 py-4 text-sm text-muted-foreground">
              <CheckCircle2Icon className="size-4 shrink-0 text-status-ok" />
              <span>
                No hay alertas activas en las empresas ni cobros vencidos.
              </span>
            </div>
          ) : (
            <ul className="divide-y divide-border/70">
              {data.alerts.map((alert, index) => (
                <li
                  key={`${alert.companyId}-${alert.kind}-${index}`}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
                >
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    {alert.severity === "error" ? (
                      <AlertCircleIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
                    ) : (
                      <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-amber-500 dark:text-amber-400" />
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{alert.companyName}</p>
                      <p className="text-[13px] text-muted-foreground">
                        {alert.message}
                      </p>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    render={<Link href={alertHref(alert)} />}
                  >
                    Revisar
                    <ArrowRightIcon />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      ) : null}

      {data ? <FinanceHistoryChart history={data.monthlyHistory} /> : null}

      {data ? (
        <Panel
          title="Empresas activas"
          headerClassName="flex-nowrap max-md:px-4 max-md:py-3.5"
          actions={
            <Link
              href="/admin/companies"
              className="-my-2 -mr-2 inline-flex shrink-0 items-center gap-0.5 rounded-md px-2 py-2 text-[13px] font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              Ver todas
              <ChevronRightIcon className="size-3.5" aria-hidden="true" />
            </Link>
          }
        >
          {activeCompanies.length === 0 ? (
            <div className="flex flex-col items-center gap-3 px-5 py-10 text-center">
              <p className="text-sm text-muted-foreground">
                Todavía no hay empresas activas.
              </p>
              <Button size="sm" onClick={() => setCreating(true)}>
                <PlusIcon />
                Nueva empresa
              </Button>
            </div>
          ) : (
            <div>
              <ul className="divide-y divide-border/70 md:hidden">
                {activeCompanies.map((company) => {
                  const payment =
                    PAYMENT_STATUS_META[company.billing.monthPaymentStatus];
                  const crmTone = hubspotTone(company.integrations.hubspot);
                  const kapsoTone = kapsoStatusTone(company.kapso.status);

                  return (
                    <li
                      key={company.id}
                      className="flex items-center gap-3 pr-4 transition-colors hover:bg-muted/40"
                    >
                      <Link
                        href={`/admin/companies/${company.id}`}
                        className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
                      >
                        <span
                          aria-hidden="true"
                          className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary"
                        >
                          {initials(company.name)}
                        </span>
                        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="flex min-w-0 items-center gap-1.5">
                              <span className="truncate text-sm font-semibold tracking-tight">
                                {company.name}
                              </span>
                              {company.assistantPaused ? (
                                <span className="shrink-0 rounded-md bg-destructive/10 px-1.5 py-0.5 text-[11px] font-medium text-destructive">
                                  Pausado
                                </span>
                              ) : null}
                            </span>
                            <StatusText
                              tone={payment.tone}
                              className="text-xs font-medium"
                            >
                              {payment.label}
                            </StatusText>
                          </div>

                          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                            <span className="truncate">
                              <span
                                className={
                                  company.integrations.whatsapp
                                    ? "text-foreground/80"
                                    : "text-muted-foreground line-through decoration-muted-foreground/50"
                                }
                              >
                                WA
                                <span className="sr-only">
                                  {company.integrations.whatsapp
                                    ? " activo, "
                                    : " inactivo, "}
                                </span>
                              </span>
                              <span
                                aria-hidden="true"
                                className="mx-1 text-muted-foreground/60"
                              >
                                ·
                              </span>
                              <span
                                className={
                                  company.integrations.anthropic
                                    ? "text-foreground/80"
                                    : "text-muted-foreground line-through decoration-muted-foreground/50"
                                }
                              >
                                AI
                                <span className="sr-only">
                                  {company.integrations.anthropic
                                    ? " activo, "
                                    : " inactivo, "}
                                </span>
                              </span>
                              <span
                                aria-hidden="true"
                                className="mx-1 text-muted-foreground/60"
                              >
                                ·
                              </span>
                              <span
                                className={
                                  crmTone === "muted"
                                    ? "text-muted-foreground line-through decoration-muted-foreground/50"
                                    : crmTone === "warning"
                                      ? "font-medium text-primary"
                                      : "text-foreground/80"
                                }
                              >
                                CRM
                                <span className="sr-only">
                                  {crmTone === "muted"
                                    ? " inactivo"
                                    : crmTone === "warning"
                                      ? " sin configurar"
                                      : " activo"}
                                </span>
                              </span>
                            </span>
                            <span
                              className={cn(
                                "shrink-0 tabular-nums",
                                kapsoTone === "error" &&
                                  "font-medium text-destructive",
                                kapsoTone === "warning" &&
                                  "font-medium text-primary",
                              )}
                            >
                              Kapso {Math.round(company.kapso.usageRatio * 100)}
                              %
                            </span>
                          </div>
                        </div>
                      </Link>

                      <Button
                        type="button"
                        size="icon"
                        variant="secondary"
                        disabled={!email}
                        aria-label={`Entrar a ${company.name}`}
                        title={`Entrar a ${company.name}`}
                        onClick={() => {
                          if (email) {
                            enterCompany(company.id, email, "/threads");
                          }
                        }}
                      >
                        <LogInIcon className="size-4" />
                      </Button>
                    </li>
                  );
                })}
              </ul>

              <div className="max-md:hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Empresa</TableHead>
                      <TableHead>Salud</TableHead>
                      <TableHead>Kapso</TableHead>
                      <TableHead>Cobro del mes</TableHead>
                      <TableHead className="text-right">Acciones</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {activeCompanies.map((company) => (
                      <TableRow key={company.id}>
                        <TableCell>
                          <div className="flex items-center gap-2.5">
                            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
                              {initials(company.name)}
                            </span>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Link
                                  href={`/admin/companies/${company.id}`}
                                  className="truncate font-medium hover:underline"
                                >
                                  {company.name}
                                </Link>
                                {company.assistantPaused ? (
                                  <StatusPill tone="error">Pausado</StatusPill>
                                ) : null}
                              </div>
                              <span className="block truncate font-mono text-xs text-muted-foreground">
                                {company.slug} · {company.activeOperators}{" "}
                                {company.activeOperators === 1
                                  ? "operador"
                                  : "operadores"}
                              </span>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-3 text-xs text-muted-foreground">
                            <span className="inline-flex items-center gap-1">
                              <StatusDot
                                tone={
                                  company.integrations.whatsapp ? "ok" : "muted"
                                }
                              />
                              WA
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <StatusDot
                                tone={
                                  company.integrations.anthropic
                                    ? "ok"
                                    : "muted"
                                }
                              />
                              AI
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <StatusDot
                                tone={hubspotTone(company.integrations.hubspot)}
                              />
                              CRM
                            </span>
                            <span className="tabular-nums">
                              {company.integrations.knowledgeFiles} docs
                            </span>
                          </div>
                        </TableCell>
                        <TableCell>
                          <StatusPill
                            tone={kapsoStatusTone(company.kapso.status)}
                          >
                            {formatCount(company.kapso.currentMonthMessages)} /{" "}
                            {formatCount(company.kapso.monthlyMessageLimit)}
                          </StatusPill>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <PaymentStatusPill
                              status={company.billing.monthPaymentStatus}
                            />
                            {company.billing.monthAmountCents > 0 ? (
                              <span className="text-xs text-muted-foreground tabular-nums">
                                {formatCentsUsd(
                                  company.billing.monthAmountCents,
                                )}
                              </span>
                            ) : null}
                          </div>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <Button
                              size="sm"
                              variant="ghost"
                              render={
                                <Link href={`/admin/companies/${company.id}`} />
                              }
                            >
                              Ver
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={!email}
                              onClick={() => {
                                if (email) {
                                  enterCompany(company.id, email, "/threads");
                                }
                              }}
                            >
                              <LogInIcon />
                              Entrar
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}
        </Panel>
      ) : null}

      <CreateCompanyDialog open={creating} onOpenChange={setCreating} />
    </div>
  );
}

export default function AdminOverviewPage() {
  return (
    <AdminGuard>
      <Suspense fallback={<OverviewSkeleton />}>
        <OverviewContent />
      </Suspense>
    </AdminGuard>
  );
}
