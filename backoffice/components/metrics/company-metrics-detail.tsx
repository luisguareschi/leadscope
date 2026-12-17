"use client";

import { AdvisorsTable } from "@/components/metrics/advisors-table";
import { AssistantHealthCard } from "@/components/metrics/assistant-health-card";
import { ConversionFunnel } from "@/components/metrics/conversion-funnel";
import { KpiTiles } from "@/components/metrics/kpi-tiles";
import {
  LeadsPerDayChart,
  WEEKLY_THRESHOLD_DAYS,
} from "@/components/metrics/leads-per-day-chart";
import { OperationalAlerts } from "@/components/metrics/operational-alerts";
import { SnapshotCards } from "@/components/metrics/snapshot-cards";
import { SpendCard } from "@/components/metrics/spend-card";
import { Panel, Section } from "@/components/panel";
import { Skeleton } from "@/components/ui/skeleton";
import type { CompanyMetrics } from "@/lib/types";

export function CompanyMetricsDetailSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {Array.from({ length: 5 }, (_, index) => (
          <Skeleton key={index} className="h-24 rounded-xl" />
        ))}
      </div>
      <div className="grid gap-4 xl:grid-cols-5">
        <Skeleton className="h-80 rounded-xl xl:col-span-2" />
        <Skeleton className="h-80 rounded-xl xl:col-span-3" />
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <Skeleton className="h-40 rounded-xl" />
        <Skeleton className="h-40 rounded-xl" />
      </div>
      <Skeleton className="h-44 rounded-xl" />
      <Skeleton className="h-44 rounded-xl" />
    </div>
  );
}

export function CompanyMetricsDetail({ metrics }: { metrics: CompanyMetrics }) {
  const isWeekly = metrics.leadsPerDay.length > WEEKLY_THRESHOLD_DAYS;

  return (
    <>
      <OperationalAlerts metrics={metrics} />
      <KpiTiles metrics={metrics} />
      <div className="grid gap-4 xl:grid-cols-5">
        <div className="xl:col-span-2">
          <ConversionFunnel funnel={metrics.funnel} forms={metrics.forms} />
        </div>
        <div className="xl:col-span-3">
          <Panel
            title={isWeekly ? "Leads por semana" : "Leads por día"}
            description="Según la etapa actual de cada lead."
            className="flex h-full flex-col"
          >
            <div className="flex flex-1 flex-col px-2 pt-2 pb-4">
              <LeadsPerDayChart
                data={metrics.leadsPerDay}
                empty={metrics.leads === 0}
              />
            </div>
          </Panel>
        </div>
      </div>
      <Section
        title="Ahora mismo"
        description="Estado actual, sin filtro de fechas"
      >
        <SnapshotCards queue={metrics.queue} needsHuman={metrics.needsHuman} />
      </Section>
      <AssistantHealthCard
        leads={metrics.leads}
        assistant={metrics.assistant}
      />
      <AdvisorsTable advisors={metrics.advisors} />
      <SpendCard spend={metrics.spend} />
    </>
  );
}
