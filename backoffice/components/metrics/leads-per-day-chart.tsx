"use client";

import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  type ChartConfig,
} from "@/components/ui/chart";
import {
  STAGE_CHART_COLOR,
  STAGE_META,
  STAGE_ORDER,
} from "@/lib/thread-status";
import { formatCount, formatDay } from "@/lib/metrics-format";
import type { CompanyMetrics, SystemLeadStage } from "@/lib/types";
import { usePrefersReducedMotion } from "./use-reduced-motion";

type Day = CompanyMetrics["leadsPerDay"][number];

export const WEEKLY_THRESHOLD_DAYS = 45;

const chartConfig = {
  qualifying: {
    label: STAGE_META.qualifying.label,
    color: STAGE_CHART_COLOR.qualifying,
  },
  to_contact: {
    label: STAGE_META.to_contact.label,
    color: STAGE_CHART_COLOR.to_contact,
  },
  contacted: {
    label: STAGE_META.contacted.label,
    color: STAGE_CHART_COLOR.contacted,
  },
  not_interested: {
    label: STAGE_META.not_interested.label,
    color: STAGE_CHART_COLOR.not_interested,
  },
  disqualified: {
    label: STAGE_META.disqualified.label,
    color: STAGE_CHART_COLOR.disqualified,
  },
  no_response: {
    label: STAGE_META.no_response.label,
    color: STAGE_CHART_COLOR.no_response,
  },
} satisfies ChartConfig;

function isoMonday(dateStr: string): string {
  const [year, month, day] = dateStr.split("-").map(Number);
  if (!year || !month || !day) return dateStr;
  const utc = new Date(Date.UTC(year, month - 1, day));
  const weekday = utc.getUTCDay();
  const sinceMonday = weekday === 0 ? 6 : weekday - 1;
  utc.setUTCDate(utc.getUTCDate() - sinceMonday);
  return utc.toISOString().slice(0, 10);
}

function aggregateByWeek(days: Day[]): Day[] {
  const weeks = new Map<string, Day>();
  for (const day of days) {
    const monday = isoMonday(day.date);
    const bucket = weeks.get(monday);
    if (bucket) {
      bucket.qualifying += day.qualifying;
      bucket.to_contact += day.to_contact;
      bucket.contacted += day.contacted;
      bucket.not_interested += day.not_interested;
      bucket.disqualified += day.disqualified;
      bucket.no_response += day.no_response;
    } else {
      weeks.set(monday, {
        date: monday,
        qualifying: day.qualifying,
        to_contact: day.to_contact,
        contacted: day.contacted,
        not_interested: day.not_interested,
        disqualified: day.disqualified,
        no_response: day.no_response,
      });
    }
  }
  return [...weeks.values()];
}

function dayTotal(day: Day): number {
  return (
    day.qualifying +
    day.to_contact +
    day.contacted +
    day.not_interested +
    day.disqualified +
    day.no_response
  );
}

function LeadsTooltip({
  active,
  payload,
  weekly,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: Day }>;
  weekly: boolean;
}) {
  const day = payload?.[0]?.payload;
  if (!active || !day) return null;
  const total = dayTotal(day);
  return (
    <div className="grid min-w-40 gap-1.5 rounded-lg border border-border/50 bg-popover px-2.5 py-2 text-xs text-popover-foreground shadow-xl">
      <p className="font-medium">
        {weekly
          ? `Semana del ${formatDay(day.date)}`
          : formatDay(day.date, true)}
      </p>
      {STAGE_ORDER.map((stage) => (
        <div key={stage} className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <span
              className="size-2 shrink-0 rounded-[2px]"
              style={{ backgroundColor: STAGE_CHART_COLOR[stage] }}
            />
            {STAGE_META[stage].label}
          </span>
          <span className="font-medium tabular-nums">
            {formatCount(day[stage])}
          </span>
        </div>
      ))}
      <div className="flex items-center justify-between gap-4 border-t border-border/70 pt-1.5">
        <span className="text-muted-foreground">Total</span>
        <span className="font-medium tabular-nums">{formatCount(total)}</span>
      </div>
    </div>
  );
}

export function LeadsPerDayChart({
  data,
  empty,
}: {
  data: Day[];
  /** No leads in the range: the chart is replaced by the empty line. */
  empty: boolean;
}) {
  const reduced = usePrefersReducedMotion();
  const weekly = data.length > WEEKLY_THRESHOLD_DAYS;
  const series = weekly ? aggregateByWeek(data) : data;

  if (empty) {
    return (
      <p className="flex h-48 items-center justify-center px-6 text-center text-sm text-muted-foreground">
        Sin leads en este período.
      </p>
    );
  }

  return (
    <ChartContainer
      config={chartConfig}
      className="aspect-auto h-full min-h-72 w-full flex-1"
      initialDimension={{ width: 640, height: 288 }}
    >
      <BarChart
        data={series}
        margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
      >
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="date"
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          minTickGap={36}
          tickFormatter={(value: string) => formatDay(value)}
        />
        <YAxis
          tickLine={false}
          axisLine={false}
          width={32}
          allowDecimals={false}
        />
        <ChartTooltip content={<LeadsTooltip weekly={weekly} />} />
        <ChartLegend
          content={
            <ChartLegendContent className="flex-wrap gap-x-3 gap-y-1.5" />
          }
        />
        {STAGE_ORDER.map((stage) => (
          <Bar
            key={stage}
            dataKey={stage satisfies SystemLeadStage}
            stackId="leads"
            fill={`var(--color-${stage})`}
            maxBarSize={28}
            isAnimationActive={!reduced}
          />
        ))}
      </BarChart>
    </ChartContainer>
  );
}
