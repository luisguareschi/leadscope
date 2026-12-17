"use client";

import { toast } from "sonner";
import { Progress as ProgressPrimitive } from "@base-ui/react/progress";
import { cn } from "cn";
import { KapsoPlanPicker } from "@/components/integrations/kapso-plan-picker";
import { Panel, StatusPill } from "@/components/panel";
import { ProgressIndicator, ProgressTrack } from "@/components/ui/progress";
import { kapsoStatusTone } from "@/lib/kapso-plans";
import {
  formatCount,
  formatPercent,
  formatUnitUsd,
  formatUsd,
} from "@/lib/metrics-format";
import { useUpdateAdminCompanyKapsoPlan } from "@/lib/queries";
import type { AdminCompanyDetail, KapsoPlan } from "@/lib/types";

export function CompanyKapsoTab({
  companyId,
  kapsoPlan,
  kapsoUsage,
}: {
  companyId: string;
  kapsoPlan: KapsoPlan;
  kapsoUsage: AdminCompanyDetail["kapsoUsage"];
}) {
  const update = useUpdateAdminCompanyKapsoPlan(companyId);
  const progressPct = Math.min(100, Math.round(kapsoUsage.usageRatio * 100));
  const indicatorClass =
    kapsoUsage.status === "critical"
      ? "bg-destructive"
      : kapsoUsage.status === "warning"
        ? "bg-amber-500 dark:bg-amber-400"
        : "bg-status-ok";

  const onSave = (nextPlan: KapsoPlan) =>
    update.mutateAsync(nextPlan).then(
      () => {
        toast.success("Plan de Kapso actualizado.");
      },
      (error: Error) => {
        toast.error(error.message);
      },
    );

  return (
    <div className="flex flex-col gap-5">
      <Panel
        title="Consumo del mes en curso"
        description="Mensajes procesados este mes calendario frente al límite del plan asignado."
        actions={
          <StatusPill tone={kapsoStatusTone(kapsoUsage.status)}>
            Plan {kapsoUsage.label}
          </StatusPill>
        }
      >
        <div
          className={cn(
            "flex flex-col gap-3 px-5 py-5",
            kapsoUsage.status === "critical" && "bg-destructive/5",
            kapsoUsage.status === "warning" && "bg-amber-500/5",
          )}
        >
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div className="flex flex-col gap-0.5">
              <span className="text-xs text-muted-foreground">
                Mensajes este mes
              </span>
              <span className="font-heading text-xl font-semibold tabular-nums">
                {formatCount(kapsoUsage.currentMonthMessages)}
              </span>
            </div>
            <div className="flex flex-col gap-0.5">
              <span className="text-xs text-muted-foreground">
                Límite del plan
              </span>
              <span className="font-heading text-xl font-semibold tabular-nums">
                {formatCount(kapsoUsage.monthlyMessageLimit)}
              </span>
            </div>
            <div className="flex flex-col gap-0.5">
              <span className="text-xs text-muted-foreground">Uso actual</span>
              <span
                className={cn(
                  "font-heading text-xl font-semibold tabular-nums",
                  kapsoUsage.status === "critical" && "text-destructive",
                  kapsoUsage.status === "warning" &&
                    "text-amber-600 dark:text-amber-400",
                )}
              >
                {formatPercent(kapsoUsage.usageRatio)}
              </span>
            </div>
            <div className="flex flex-col gap-0.5">
              <span className="text-xs text-muted-foreground">
                Proyección fin de mes
              </span>
              <span className="font-heading text-xl font-semibold tabular-nums">
                {kapsoUsage.projectedMonthMessages != null
                  ? `~${formatCount(kapsoUsage.projectedMonthMessages)}`
                  : "—"}
              </span>
            </div>
          </div>

          <ProgressPrimitive.Root
            value={progressPct}
            max={100}
            aria-label="Progreso de consumo mensual de Kapso"
          >
            <ProgressTrack className="h-2.5">
              <ProgressIndicator className={indicatorClass} />
            </ProgressTrack>
          </ProgressPrimitive.Root>

          <p className="text-xs text-muted-foreground">
            Tarifa base: {formatUsd(kapsoUsage.monthlyPriceUsd)}/mes
            {kapsoUsage.overagePerMessageUsd > 0
              ? ` · Excedente: ${formatUnitUsd(kapsoUsage.overagePerMessageUsd)} por mensaje adicional.`
              : "."}
          </p>
        </div>
      </Panel>

      <Panel
        title="Plan de Kapso asignado"
        description="Elige el plan que tiene contratado esta empresa en Kapso."
      >
        <div className="p-5">
          <KapsoPlanPicker
            key={JSON.stringify(kapsoPlan)}
            savedPlan={kapsoPlan}
            pending={update.isPending}
            onSave={onSave}
          />
        </div>
      </Panel>
    </div>
  );
}
