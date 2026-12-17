"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import {
  CompanyMetricsDetail,
  CompanyMetricsDetailSkeleton,
} from "@/components/metrics/company-metrics-detail";
import { RangePicker } from "@/components/metrics/range-picker";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import {
  METRICS_FALLBACK_TIMEZONE,
  applyRangeSelectionToParams,
  formatRangeLabel,
  parseRangeSelection,
  resolveSelectionBounds,
  type MetricsRangeSelection,
} from "@/lib/metrics-format";
import { useMe, useMetrics } from "@/lib/queries";

function MetricsSkeleton() {
  return (
    <div className="flex flex-col gap-4 px-4 lg:px-6">
      <Skeleton className="h-9 w-full max-w-xl" />
      <CompanyMetricsDetailSkeleton />
    </div>
  );
}

function replaceRangeParams(
  router: ReturnType<typeof useRouter>,
  pathname: string,
  current: URLSearchParams,
  selection: MetricsRangeSelection,
) {
  const next = new URLSearchParams(current);
  applyRangeSelectionToParams(next, selection);
  const query = next.toString();
  router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
}

function MetricsView() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const me = useMe();
  const outside = me.data?.platformAdmin === true && me.data.company == null;
  const selection = parseRangeSelection(params);
  // Starts as Montevideo. Once a company response arrives, presets use its timezone.
  const [timeZone, setTimeZone] = useState(METRICS_FALLBACK_TIMEZONE);
  const bounds = resolveSelectionBounds(selection, timeZone);

  useEffect(() => {
    if (outside) {
      const query = params.toString();
      router.replace(query ? `/admin/metrics?${query}` : "/admin/metrics");
    }
  }, [outside, params, router]);

  const detailEnabled = Boolean(me.data) && !outside;
  const detail = useMetrics(
    {
      from: bounds?.from,
      to: bounds?.to,
    },
    detailEnabled,
  );

  const reportedZone = detail.data?.company.timezone;
  if (reportedZone && reportedZone !== timeZone) setTimeZone(reportedZone);

  const setSelection = (next: MetricsRangeSelection) =>
    replaceRangeParams(router, pathname, params, next);

  const shownRange = detail.data?.range ?? bounds ?? undefined;

  if (me.isPending || !me.data || outside) return <MetricsSkeleton />;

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
  );
}

export default function MetricsPage() {
  return (
    <Suspense fallback={<MetricsSkeleton />}>
      <MetricsView />
    </Suspense>
  );
}
