"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { XIcon } from "lucide-react";
import { AdminGuard } from "@/components/admin/admin-guard";
import { CompaniesComparison } from "@/components/metrics/companies-comparison";
import {
  CompanyMetricsDetail,
  CompanyMetricsDetailSkeleton,
} from "@/components/metrics/company-metrics-detail";
import { RangePicker } from "@/components/metrics/range-picker";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  METRICS_FALLBACK_TIMEZONE,
  applyRangeSelectionToParams,
  formatRangeLabel,
  parseRangeSelection,
  resolveSelectionBounds,
  type MetricsRangeSelection,
} from "@/lib/metrics-format";
import {
  useAdminCompanyMetrics,
  useCompaniesMetrics,
  useMe,
} from "@/lib/queries";

function AdminMetricsSkeleton() {
  return (
    <div className="flex flex-col gap-5 px-4 lg:px-6">
      <Skeleton className="h-9 w-full max-w-xl" />
      <Skeleton className="h-72 w-full rounded-xl" />
    </div>
  );
}

function replaceParams(
  router: ReturnType<typeof useRouter>,
  pathname: string,
  current: URLSearchParams,
  updates: { selection?: MetricsRangeSelection; company?: string },
) {
  const next = new URLSearchParams(current);
  if (updates.selection) applyRangeSelectionToParams(next, updates.selection);
  if (updates.company !== undefined) {
    if (updates.company) next.set("company", updates.company);
    else next.delete("company");
  }
  const query = next.toString();
  router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
}

function AdminMetricsContent() {
  const me = useMe();
  const isAdmin = me.data?.platformAdmin === true;
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  const selection = parseRangeSelection(params);
  const companyId = params.get("company") ?? "";
  const [showArchived, setShowArchived] = useState(false);
  const [timeZone, setTimeZone] = useState(METRICS_FALLBACK_TIMEZONE);
  const bounds = resolveSelectionBounds(selection, timeZone);

  const companies = useCompaniesMetrics(
    {
      from: bounds?.from,
      to: bounds?.to,
      status: showArchived ? "all" : "active",
    },
    isAdmin,
  );

  const detail = useAdminCompanyMetrics(
    {
      companyId,
      from: bounds?.from,
      to: bounds?.to,
    },
    isAdmin && companyId !== "",
  );

  const reportedZone = companyId
    ? detail.data?.company.timezone
    : METRICS_FALLBACK_TIMEZONE;
  if (reportedZone && reportedZone !== timeZone) setTimeZone(reportedZone);

  const setSelection = (next: MetricsRangeSelection) =>
    replaceParams(router, pathname, params, { selection: next });
  const setCompany = (id: string) =>
    replaceParams(router, pathname, params, { company: id });

  const shownRange =
    companies.data?.range ?? detail.data?.range ?? bounds ?? undefined;
  const selectedRow = companies.data?.rows.find(
    (row) => row.company.id === companyId,
  );

  return (
    <div className="@container/content flex flex-col gap-6 px-4 lg:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-2">
          <RangePicker
            value={selection}
            activeRange={shownRange}
            timeZone={timeZone}
            onChange={setSelection}
          />
          {shownRange ? (
            <p className="text-sm text-muted-foreground">
              {formatRangeLabel(shownRange.from, shownRange.to)}
            </p>
          ) : null}
        </div>
      </div>

      <CompaniesComparison
        query={companies}
        showArchived={showArchived}
        onShowArchivedChange={setShowArchived}
        clickable
        onSelect={setCompany}
      />

      {companyId ? (
        <div className="flex flex-col gap-5 border-t border-border/70 pt-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="font-heading text-lg font-semibold tracking-tight">
                Detalle de{" "}
                {detail.data?.company.name ??
                  selectedRow?.company.name ??
                  "empresa seleccionada"}
              </h2>
              <p className="text-sm text-muted-foreground">
                Haz clic en otra fila de la comparación para cambiar de empresa.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                render={<Link href={`/admin/companies/${companyId}`} />}
              >
                Gestionar empresa
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setCompany("")}>
                <XIcon />
                Cerrar detalle
              </Button>
            </div>
          </div>

          {detail.data ? (
            <>
              {detail.isError ? (
                <Alert variant="destructive">
                  <AlertTitle>No se pudieron cargar las métricas</AlertTitle>
                  <AlertDescription>{detail.error.message}</AlertDescription>
                </Alert>
              ) : null}
              <CompanyMetricsDetail metrics={detail.data} />
            </>
          ) : detail.isError ? (
            <Alert variant="destructive">
              <AlertTitle>No se pudieron cargar las métricas</AlertTitle>
              <AlertDescription>{detail.error.message}</AlertDescription>
            </Alert>
          ) : (
            <CompanyMetricsDetailSkeleton />
          )}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          Haz clic en una empresa de la tabla para ver su detalle completo de
          métricas y gasto aquí abajo.
        </p>
      )}
    </div>
  );
}

export default function AdminMetricsPage() {
  return (
    <AdminGuard>
      <Suspense fallback={<AdminMetricsSkeleton />}>
        <AdminMetricsContent />
      </Suspense>
    </AdminGuard>
  );
}
