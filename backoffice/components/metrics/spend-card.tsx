"use client";

import { useState } from "react";
import { cn } from "cn";
import { HelpTip } from "@/components/help-tip";
import { Panel, StatusPill } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { ProgressIndicator, ProgressTrack } from "@/components/ui/progress";
import { Progress as ProgressPrimitive } from "@base-ui/react/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { KAPSO_PLAN_PRESETS, kapsoStatusTone } from "@/lib/kapso-plans";
import { formatCount, formatPercent, formatUsd } from "@/lib/metrics-format";
import type { CompanyMetrics, KapsoSpendMetrics } from "@/lib/types";

function fallbackKapso(currentMonthTotalMessages: number): KapsoSpendMetrics {
  const limit = KAPSO_PLAN_PRESETS.free.monthlyMessageLimit;
  const usageRatio = limit > 0 ? currentMonthTotalMessages / limit : 0;
  return {
    ...KAPSO_PLAN_PRESETS.free,
    currentMonthMessages: currentMonthTotalMessages,
    usageRatio,
    status:
      usageRatio >= 0.95 ? "critical" : usageRatio >= 0.8 ? "warning" : "ok",
    projectedMonthMessages: null,
    overageMessages: Math.max(0, currentMonthTotalMessages - limit),
    overageUsd: 0,
    rangeUsd: 0,
  };
}

function ModelStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm break-words tabular-nums">{value}</dd>
    </div>
  );
}

export function SpendCard({ spend }: { spend: CompanyMetrics["spend"] }) {
  const [open, setOpen] = useState(false);
  const { anthropic, whatsapp } = spend;
  const kapso =
    spend.kapso ?? fallbackKapso(whatsapp.currentMonthTotalMessages);
  const callsLabel =
    anthropic.calls === 1
      ? "1 llamada"
      : `${formatCount(anthropic.calls)} llamadas`;

  const progressPct = Math.min(100, Math.round(kapso.usageRatio * 100));
  const indicatorClass =
    kapso.status === "critical"
      ? "bg-destructive"
      : kapso.status === "warning"
        ? "bg-amber-500 dark:bg-amber-400"
        : "bg-status-ok";

  return (
    <Panel
      title="Gasto estimado"
      description="Costos estimados de Anthropic, Meta y Kapso en el período."
      actions={
        <HelpTip label="Cómo se estima el gasto">
          Estimación con precios de lista de Anthropic, Meta y el plan de Kapso
          configurado (prorrateado al período). La factura real puede variar.
          Las plantillas de WhatsApp se calculan con tarifa de marketing y el
          costo por lead usa solo conversaciones reales.
        </HelpTip>
      }
    >
      <div className="grid gap-5 px-5 py-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-[13px] text-muted-foreground">Total estimado</p>
          <p className="font-heading text-2xl font-semibold tracking-tight tabular-nums">
            {formatUsd(spend.totalUsd)}
          </p>
          {spend.projectedMonthlyUsd != null ? (
            <p className="text-xs text-muted-foreground tabular-nums">
              Proyección 30 días: ~{formatUsd(spend.projectedMonthlyUsd)}
            </p>
          ) : null}
          {spend.perLeadUsd != null ? (
            <p className="text-xs text-muted-foreground tabular-nums">
              {formatUsd(spend.perLeadUsd)} por lead real
            </p>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="text-[13px] text-muted-foreground">Anthropic</p>
            {anthropic.billedByPlatform ? (
              <StatusPill tone="info" className="px-2 py-0.5 text-[11px]">
                Facturado por LeadScope
              </StatusPill>
            ) : null}
          </div>
          <p className="font-heading text-2xl font-semibold tracking-tight tabular-nums">
            {formatUsd(anthropic.usd)}
          </p>
          {anthropic.testCalls > 0 ? (
            <>
              <p className="text-xs text-muted-foreground tabular-nums">
                Reales: {formatUsd(anthropic.realUsd)} · Pruebas:{" "}
                {formatUsd(anthropic.testUsd)}
              </p>
              <p className="text-xs text-muted-foreground tabular-nums">
                {callsLabel} ({formatCount(anthropic.realCalls)} reales ·{" "}
                {formatCount(anthropic.testCalls)} de prueba)
              </p>
            </>
          ) : (
            <p className="text-xs text-muted-foreground tabular-nums">
              {callsLabel}
              {spend.anthropicPerLeadUsd != null
                ? ` · ${formatUsd(spend.anthropicPerLeadUsd)} por lead`
                : ""}
            </p>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-[13px] text-muted-foreground">WhatsApp (Meta)</p>
          <p className="font-heading text-2xl font-semibold tracking-tight tabular-nums">
            {formatUsd(whatsapp.usd)}
          </p>
          <p className="text-xs text-muted-foreground tabular-nums">
            {formatCount(whatsapp.templates)}{" "}
            {whatsapp.templates === 1 ? "plantilla" : "plantillas"} ·{" "}
            {formatCount(whatsapp.serviceMessages)} de servicio
          </p>
          {whatsapp.freeServiceMessages > 0 ||
          whatsapp.billableServiceMessages > 0 ? (
            <p className="text-xs text-muted-foreground tabular-nums">
              {formatCount(whatsapp.freeServiceMessages)} gratis ·{" "}
              {formatCount(whatsapp.billableServiceMessages)} facturables
            </p>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex items-center gap-2">
            <p className="text-[13px] text-muted-foreground">Kapso</p>
            <StatusPill
              tone={kapsoStatusTone(kapso.status)}
              className="px-2 py-0.5 text-[11px]"
            >
              Plan {kapso.label}
            </StatusPill>
          </div>
          <p className="font-heading text-2xl font-semibold tracking-tight tabular-nums">
            {formatUsd(kapso.rangeUsd)}
          </p>
          <p className="text-xs text-muted-foreground tabular-nums">
            Base: {formatUsd(kapso.monthlyPriceUsd)}/mes ·{" "}
            {formatCount(kapso.monthlyMessageLimit)} msgs
          </p>
          {kapso.overageMessages > 0 ? (
            <p className="text-xs font-medium text-destructive tabular-nums">
              +{formatCount(kapso.overageMessages)} excedente
              {kapso.overageUsd > 0 ? ` (${formatUsd(kapso.overageUsd)})` : ""}
            </p>
          ) : null}
        </div>
      </div>

      {/* Dedicated monthly Kapso usage bar */}
      <div
        className={cn(
          "flex flex-col gap-2.5 px-5 py-4",
          kapso.status === "critical" && "bg-destructive/5",
          kapso.status === "warning" && "bg-amber-500/5",
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium">Consumo mensual de Kapso</p>
            <span className="text-xs text-muted-foreground">
              Plan {kapso.label}
            </span>
          </div>
          <p
            className={cn(
              "text-xs font-medium tabular-nums",
              kapso.status === "critical"
                ? "text-destructive"
                : kapso.status === "warning"
                  ? "text-amber-600 dark:text-amber-400"
                  : "text-foreground",
            )}
          >
            {formatCount(kapso.currentMonthMessages)} /{" "}
            {formatCount(kapso.monthlyMessageLimit)} mensajes este mes (
            {formatPercent(kapso.usageRatio)})
          </p>
        </div>

        <ProgressPrimitive.Root
          value={progressPct}
          max={100}
          aria-label="Consumo mensual de Kapso"
        >
          <ProgressTrack className="h-2">
            <ProgressIndicator className={indicatorClass} />
          </ProgressTrack>
        </ProgressPrimitive.Root>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="tabular-nums">
            {kapso.projectedMonthMessages != null
              ? `Proyección fin de mes: ~${formatCount(kapso.projectedMonthMessages)} mensajes`
              : "Proyección mensual disponible al acumular actividad."}
          </span>
          <span>
            {kapso.status === "critical"
              ? "Cerca o por encima del límite del plan. Evalúa cambiar de plan."
              : kapso.status === "warning"
                ? "Superaste el 80 % del límite mensual del plan."
                : "Estimación basada en mensajes procesados este mes calendario."}
          </span>
        </div>
      </div>

      <div className="flex flex-col gap-3 px-5 py-3.5">
        {anthropic.unpricedModels.length > 0 ? (
          <p className="text-[13px] text-primary">
            Sin precio para: {anthropic.unpricedModels.join(", ")}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            type="button"
            variant="link"
            size="sm"
            className="h-auto px-0"
            aria-expanded={open}
            onClick={() => setOpen((current) => !current)}
          >
            {open ? "Ocultar detalle por modelo" : "Ver detalle por modelo"}
          </Button>
        </div>

        {open ? (
          anthropic.byModel.length === 0 ? (
            <p className="text-[13px] text-muted-foreground">
              Sin llamadas a Anthropic en este período.
            </p>
          ) : (
            <div>
              <ul className="divide-y divide-border/70 md:hidden">
                {anthropic.byModel.map((row) => (
                  <li
                    key={row.model}
                    className="flex flex-col gap-2.5 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <span className="min-w-0 font-mono text-xs break-all">
                        {row.model}
                      </span>
                      <span className="shrink-0 text-sm font-medium tabular-nums">
                        {formatUsd(row.usd)}
                      </span>
                    </div>
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
                      <ModelStat
                        label="Llamadas"
                        value={formatCount(row.calls)}
                      />
                      <ModelStat
                        label="Entrada"
                        value={formatCount(row.inputTokens)}
                      />
                      <ModelStat
                        label="Salida"
                        value={formatCount(row.outputTokens)}
                      />
                      <ModelStat
                        label="Caché leída / escrita"
                        value={`${formatCount(row.cacheReadTokens)} / ${formatCount(row.cacheWriteTokens)}`}
                      />
                    </dl>
                  </li>
                ))}
              </ul>
              <div className="max-md:hidden">
                <Table className="min-w-[40rem]">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Modelo</TableHead>
                      <TableHead className="text-right">Llamadas</TableHead>
                      <TableHead className="text-right">Entrada</TableHead>
                      <TableHead className="text-right">Salida</TableHead>
                      <TableHead className="text-right">Caché leída</TableHead>
                      <TableHead className="text-right">
                        Caché escrita
                      </TableHead>
                      <TableHead className="text-right">USD</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {anthropic.byModel.map((row) => (
                      <TableRow key={row.model}>
                        <TableCell className="font-mono text-xs">
                          {row.model}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatCount(row.calls)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatCount(row.inputTokens)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatCount(row.outputTokens)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatCount(row.cacheReadTokens)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatCount(row.cacheWriteTokens)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatUsd(row.usd)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          )
        ) : null}
      </div>
    </Panel>
  );
}
