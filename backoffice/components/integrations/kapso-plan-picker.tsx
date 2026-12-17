"use client";

import { useState, type FormEvent } from "react";
import { CheckIcon } from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import {
  KAPSO_PLAN_PRESETS,
  resolveKapsoPlan,
  sameKapsoPlan,
} from "@/lib/kapso-plans";
import { formatCount, formatUsd } from "@/lib/metrics-format";
import type { KapsoPlan, KapsoPlanTier } from "@/lib/types";

type CustomDraft = {
  label: string;
  monthlyMessageLimit: string;
  monthlyPriceUsd: string;
  overagePerMessageUsd: string;
};

const TIER_CARDS: Array<{
  tier: KapsoPlanTier;
  title: string;
  price: string;
  limit: string;
  detail: string;
}> = [
  {
    tier: "free",
    title: "Free",
    price: "USD 0/mes",
    limit: "Hasta 2.000 mensajes/mes",
    detail: "Sin costo mensual; ideal para pruebas.",
  },
  {
    tier: "pro",
    title: "Pro",
    price: "USD 25/mes",
    limit: "100.000 mensajes/mes",
    detail: "USD 0,002 por mensaje adicional.",
  },
  {
    tier: "platform",
    title: "Platform",
    price: "USD 299/mes",
    limit: "1.000.000 mensajes/mes",
    detail: "USD 0,001 por mensaje adicional.",
  },
  {
    tier: "custom",
    title: "Personalizado",
    price: "A medida",
    limit: "Límite y tarifas propias",
    detail: "Define tu propio tope mensual y costo.",
  },
];

function initialCustomDraft(plan?: KapsoPlan | null): CustomDraft {
  if (plan?.tier === "custom") {
    return {
      label: plan.label,
      monthlyMessageLimit: String(plan.monthlyMessageLimit),
      monthlyPriceUsd: String(plan.monthlyPriceUsd),
      overagePerMessageUsd: String(plan.overagePerMessageUsd),
    };
  }
  return {
    label: "Plan personalizado",
    monthlyMessageLimit: "25000",
    monthlyPriceUsd: "50",
    overagePerMessageUsd: "0",
  };
}

function parseNumber(raw: string): number {
  const cleaned = raw.trim().replace(",", ".");
  if (!cleaned) return Number.NaN;
  return Number(cleaned);
}

export function KapsoPlanPicker({
  savedPlan,
  pending,
  compact = false,
  onSave,
}: {
  savedPlan?: KapsoPlan | null;
  pending: boolean;
  /** Compact 2-column layout for narrow FieldRows vs 4-column card layout for full-width pages. */
  compact?: boolean;
  onSave: (plan: KapsoPlan) => Promise<void> | void;
}) {
  const resolved = resolveKapsoPlan(savedPlan);
  const [tier, setTier] = useState<KapsoPlanTier>(resolved.tier);
  const [custom, setCustom] = useState<CustomDraft>(() =>
    initialCustomDraft(savedPlan),
  );
  const [error, setError] = useState<string | null>(null);

  const buildCandidate = (): {
    plan: KapsoPlan | null;
    error: string | null;
  } => {
    if (tier === "free") return { plan: { tier: "free" }, error: null };
    if (tier === "pro") return { plan: { tier: "pro" }, error: null };
    if (tier === "platform") return { plan: { tier: "platform" }, error: null };

    const label = custom.label.trim();
    const limit = Math.round(parseNumber(custom.monthlyMessageLimit));
    const price = parseNumber(custom.monthlyPriceUsd);
    const overage = parseNumber(custom.overagePerMessageUsd);

    if (!label) return { plan: null, error: "Escribe un nombre para el plan." };
    if (!Number.isFinite(limit) || limit < 1 || limit > 100_000_000) {
      return {
        plan: null,
        error: "Ingresa un límite mensual válido (entre 1 y 100.000.000).",
      };
    }
    if (!Number.isFinite(price) || price < 0 || price > 100_000) {
      return { plan: null, error: "Ingresa un precio mensual válido." };
    }
    if (!Number.isFinite(overage) || overage < 0 || overage > 1) {
      return {
        plan: null,
        error: "Ingresa un costo por excedente válido (entre 0 y 1 USD).",
      };
    }

    return {
      plan: {
        tier: "custom",
        label,
        monthlyMessageLimit: limit,
        monthlyPriceUsd: price,
        overagePerMessageUsd: overage,
      },
      error: null,
    };
  };

  const candidate = buildCandidate();
  const dirty =
    candidate.plan !== null
      ? !sameKapsoPlan(candidate.plan, savedPlan)
      : tier !== resolved.tier || resolved.tier === "custom";

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const result = buildCandidate();
    if (!result.plan) {
      setError(result.error);
      return;
    }
    setError(null);
    void onSave(result.plan);
  };

  const reset = () => {
    setTier(resolved.tier);
    setCustom(initialCustomDraft(savedPlan));
    setError(null);
  };

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <div
        role="radiogroup"
        aria-label="Plan de Kapso"
        className={cn(
          "grid gap-2.5",
          compact
            ? "grid-cols-1 sm:grid-cols-2"
            : "grid-cols-1 sm:grid-cols-2 xl:grid-cols-4",
        )}
      >
        {TIER_CARDS.map((card) => {
          const selected = tier === card.tier;
          const preset =
            card.tier !== "custom" ? KAPSO_PLAN_PRESETS[card.tier] : null;
          return (
            <button
              key={card.tier}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => {
                setTier(card.tier);
                setError(null);
              }}
              className={cn(
                "flex flex-col gap-1 rounded-xl p-3.5 text-left transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/40",
                selected
                  ? "bg-primary/8 ring-2 ring-primary dark:bg-primary/15"
                  : "bg-muted/40 ring-1 ring-border/70 hover:bg-muted/70",
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold">{card.title}</span>
                <span
                  className={cn(
                    "flex size-4 shrink-0 items-center justify-center rounded-full border",
                    selected
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-muted-foreground/40",
                  )}
                >
                  {selected ? <CheckIcon className="size-2.5" /> : null}
                </span>
              </div>
              <p className="font-heading text-base font-semibold tracking-tight tabular-nums">
                {preset
                  ? `${formatUsd(preset.monthlyPriceUsd)}/mes`
                  : card.price}
              </p>
              <p className="text-xs font-medium text-foreground/85 tabular-nums">
                {preset
                  ? `${formatCount(preset.monthlyMessageLimit)} mensajes/mes`
                  : card.limit}
              </p>
              <p className="text-xs text-muted-foreground">{card.detail}</p>
            </button>
          );
        })}
      </div>

      {tier === "custom" ? (
        <div className="grid gap-3 rounded-xl bg-muted/40 p-4 ring-1 ring-border/60 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="kapso-custom-label">
              Nombre del plan
            </FieldLabel>
            <Input
              id="kapso-custom-label"
              maxLength={60}
              value={custom.label}
              onChange={(event) => {
                setCustom((prev) => ({ ...prev, label: event.target.value }));
                setError(null);
              }}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="kapso-custom-limit">
              Límite mensual de mensajes
            </FieldLabel>
            <Input
              id="kapso-custom-limit"
              type="number"
              min={1}
              max={100000000}
              step={1}
              value={custom.monthlyMessageLimit}
              onChange={(event) => {
                setCustom((prev) => ({
                  ...prev,
                  monthlyMessageLimit: event.target.value,
                }));
                setError(null);
              }}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="kapso-custom-price">
              Precio mensual (USD)
            </FieldLabel>
            <Input
              id="kapso-custom-price"
              type="number"
              min={0}
              max={100000}
              step="0.01"
              value={custom.monthlyPriceUsd}
              onChange={(event) => {
                setCustom((prev) => ({
                  ...prev,
                  monthlyPriceUsd: event.target.value,
                }));
                setError(null);
              }}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="kapso-custom-overage">
              Excedente por mensaje (USD)
            </FieldLabel>
            <Input
              id="kapso-custom-overage"
              type="number"
              min={0}
              max={1}
              step="0.0001"
              value={custom.overagePerMessageUsd}
              onChange={(event) => {
                setCustom((prev) => ({
                  ...prev,
                  overagePerMessageUsd: event.target.value,
                }));
                setError(null);
              }}
            />
            <FieldDescription>
              Usa 0 si el plan no cobra excedente por mensaje.
            </FieldDescription>
          </Field>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}

      {dirty ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" size="sm" disabled={pending}>
            {pending ? <Spinner /> : null}
            Guardar plan
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={pending}
            onClick={reset}
          >
            Cancelar
          </Button>
        </div>
      ) : null}
    </form>
  );
}
