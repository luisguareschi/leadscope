"use client";

import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  XAxis,
  YAxis,
} from "recharts";
import { usePrefersReducedMotion } from "@/components/metrics/use-reduced-motion";
import { Panel } from "@/components/panel";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  type ChartConfig,
} from "@/components/ui/chart";
import {
  formatCentsUsd,
  formatCentsUsdCompact,
  formatYearMonth,
  formatYearMonthShort,
} from "@/lib/kapso-plans";
import type { AdminMonthlyFinancePoint } from "@/lib/types";

const chartConfig = {
  collectedUsd: {
    label: "Cobrado",
    color: "var(--chart-3)",
  },
  fixedCostsUsd: {
    label: "Costos fijos",
    color: "var(--chart-5)",
  },
  absorbedAnthropicUsd: {
    label: "Anthropic gestionado",
    color: "var(--chart-1)",
  },
  netMarginUsd: {
    label: "Margen neto",
    color: "var(--chart-2)",
  },
} satisfies ChartConfig;

type ChartRow = AdminMonthlyFinancePoint & {
  collectedUsd: number;
  fixedCostsUsd: number;
  absorbedAnthropicUsd: number;
  netMarginUsd: number;
};

function FinanceTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: ChartRow }>;
}) {
  const row = payload?.[0]?.payload;
  if (!active || !row) return null;

  return (
    <div className="grid min-w-52 gap-1.5 rounded-lg border border-border/50 bg-popover px-3 py-2 text-xs text-popover-foreground shadow-xl">
      <p className="font-medium">{formatYearMonth(row.month)}</p>
      <div className="flex items-center justify-between gap-4">
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <span
            className="size-2 shrink-0 rounded-[2px]"
            style={{ backgroundColor: "var(--chart-3)" }}
          />
          Cobrado
        </span>
        <span className="font-medium tabular-nums">
          {formatCentsUsd(row.collectedCents)}
        </span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-muted-foreground">Facturado</span>
        <span className="tabular-nums text-muted-foreground">
          {formatCentsUsd(row.billedCents)}
        </span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <span
            className="size-2 shrink-0 rounded-[2px]"
            style={{ backgroundColor: "var(--chart-5)" }}
          />
          Costos fijos
        </span>
        <span className="font-medium tabular-nums">
          {formatCentsUsd(row.fixedCostsCents)}
        </span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <span
            className="size-2 shrink-0 rounded-[2px]"
            style={{ backgroundColor: "var(--chart-1)" }}
          />
          Anthropic gestionado
        </span>
        <span className="font-medium tabular-nums">
          {formatCentsUsd(row.absorbedAnthropicCents)}
        </span>
      </div>
      <div className="flex items-center justify-between gap-4 border-t border-border/70 pt-1.5">
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <span
            className="size-2 shrink-0 rounded-full"
            style={{ backgroundColor: "var(--chart-2)" }}
          />
          Margen neto
        </span>
        <span
          className={
            row.netMarginCents < 0
              ? "font-semibold text-destructive tabular-nums"
              : "font-semibold text-status-ok tabular-nums"
          }
        >
          {formatCentsUsd(row.netMarginCents)}
        </span>
      </div>
    </div>
  );
}

export function FinanceHistoryChart({
  history,
  title = "Evolución financiera (últimos 6 meses)",
  description = "Comparación mensual entre cobros recibidos, costos totales y margen neto.",
}: {
  history: AdminMonthlyFinancePoint[];
  title?: string;
  description?: string;
}) {
  const reduced = usePrefersReducedMotion();

  const data: ChartRow[] = history.map((item) => ({
    ...item,
    collectedUsd: item.collectedCents / 100,
    fixedCostsUsd: item.fixedCostsCents / 100,
    absorbedAnthropicUsd: item.absorbedAnthropicCents / 100,
    netMarginUsd: item.netMarginCents / 100,
  }));

  const hasData = data.some(
    (row) =>
      row.collectedCents > 0 || row.totalCostsCents > 0 || row.billedCents > 0,
  );

  return (
    <Panel title={title} description={description}>
      <div className="px-2 pt-3 pb-4">
        {!hasData ? (
          <p className="flex h-52 items-center justify-center px-6 text-center text-sm text-muted-foreground">
            Todavía no hay movimientos financieros registrados en los últimos 6
            meses.
          </p>
        ) : (
          <ChartContainer
            config={chartConfig}
            className="aspect-auto h-72 w-full"
            initialDimension={{ width: 640, height: 288 }}
          >
            <ComposedChart
              data={data}
              margin={{ top: 8, right: 12, left: 4, bottom: 0 }}
            >
              <CartesianGrid vertical={false} />
              <XAxis
                dataKey="month"
                tickLine={false}
                axisLine={false}
                tickMargin={8}
                tickFormatter={(value: string) => formatYearMonthShort(value)}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={64}
                tickFormatter={(value: number) =>
                  formatCentsUsdCompact(Math.round(value * 100))
                }
              />
              <ReferenceLine y={0} stroke="var(--border)" />
              <ChartTooltip content={<FinanceTooltip />} />
              <ChartLegend
                content={
                  <ChartLegendContent className="flex-wrap gap-x-4 gap-y-1.5" />
                }
              />
              <Bar
                dataKey="collectedUsd"
                fill="var(--color-collectedUsd)"
                radius={[4, 4, 0, 0]}
                maxBarSize={26}
                isAnimationActive={!reduced}
              />
              <Bar
                dataKey="fixedCostsUsd"
                stackId="costs"
                fill="var(--color-fixedCostsUsd)"
                maxBarSize={26}
                isAnimationActive={!reduced}
              />
              <Bar
                dataKey="absorbedAnthropicUsd"
                stackId="costs"
                fill="var(--color-absorbedAnthropicUsd)"
                radius={[4, 4, 0, 0]}
                maxBarSize={26}
                isAnimationActive={!reduced}
              />
              <Line
                type="monotone"
                dataKey="netMarginUsd"
                stroke="var(--color-netMarginUsd)"
                strokeWidth={2.5}
                dot={{ r: 3.5 }}
                activeDot={{ r: 5 }}
                isAnimationActive={!reduced}
              />
            </ComposedChart>
          </ChartContainer>
        )}
      </div>
    </Panel>
  );
}
