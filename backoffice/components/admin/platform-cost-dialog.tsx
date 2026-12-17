"use client";

import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  COST_CATEGORY_LABEL,
  COST_FREQUENCY_LABEL,
} from "@/components/admin/billing-helpers";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import {
  centsToUsdInput,
  currentYearMonth,
  formatYearMonth,
  isValidYearMonth,
  parseUsdToCents,
} from "@/lib/kapso-plans";
import { useCreatePlatformCost, useUpdatePlatformCost } from "@/lib/queries";
import type {
  PlatformCostCategory,
  PlatformCostDto,
  PlatformCostFrequency,
} from "@/lib/types";

export function PlatformCostDialog({
  open,
  onOpenChange,
  mode,
  cost,
  selectedMonth,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: "create" | "edit";
  cost?: PlatformCostDto | null;
  selectedMonth: string;
}) {
  const create = useCreatePlatformCost();
  const update = useUpdatePlatformCost();

  const [name, setName] = useState(cost?.name ?? "");
  const [category, setCategory] = useState<PlatformCostCategory>(
    cost?.category ?? "infrastructure",
  );
  const [frequency, setFrequency] = useState<PlatformCostFrequency>(
    cost?.frequency ?? "monthly",
  );
  const [amountUsd, setAmountUsd] = useState(
    cost ? centsToUsdInput(cost.amountCents) : "",
  );
  const [startMonth, setStartMonth] = useState(
    cost?.startMonth ?? selectedMonth ?? currentYearMonth(),
  );
  const [endMonth, setEndMonth] = useState(cost?.endMonth ?? "");
  const [notes, setNotes] = useState(cost?.notes ?? "");
  const [editScope, setEditScope] = useState<"record" | "from_month">("record");
  const [error, setError] = useState<string | null>(null);

  const pending = create.isPending || update.isPending;
  const canSplitPrice =
    mode === "edit" &&
    cost !== null &&
    cost !== undefined &&
    cost.frequency !== "one_time" &&
    selectedMonth > cost.startMonth;
  const isSplitMode = canSplitPrice && editScope === "from_month";
  const effectiveStartMonth = isSplitMode ? selectedMonth : startMonth;

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("Escribe el nombre del costo.");
      return;
    }
    const amountCents = parseUsdToCents(amountUsd);
    if (!Number.isFinite(amountCents) || amountCents < 0) {
      setError("Ingresa un importe válido en USD.");
      return;
    }
    if (!isValidYearMonth(effectiveStartMonth)) {
      setError("Usa un mes de inicio válido (AAAA-MM).");
      return;
    }
    const trimmedEnd = frequency === "one_time" ? "" : endMonth.trim();
    if (trimmedEnd && !isValidYearMonth(trimmedEnd)) {
      setError("Usa un mes de fin válido (AAAA-MM).");
      return;
    }
    if (trimmedEnd && trimmedEnd < effectiveStartMonth) {
      setError("El mes de fin no puede ser anterior al mes de inicio.");
      return;
    }

    setError(null);

    if (mode === "create") {
      create.mutate(
        {
          name: trimmedName,
          category,
          frequency,
          amountCents,
          startMonth,
          endMonth: frequency === "one_time" ? startMonth : trimmedEnd || null,
          notes: notes.trim() || null,
        },
        {
          onSuccess: () => {
            toast.success("Costo registrado.");
            onOpenChange(false);
          },
          onError: (err) => toast.error(err.message),
        },
      );
      return;
    }

    if (!cost) return;
    update.mutate(
      {
        costId: cost.id,
        patch: {
          name: trimmedName,
          category,
          frequency,
          amountCents,
          startMonth: effectiveStartMonth,
          endMonth:
            frequency === "one_time" ? effectiveStartMonth : trimmedEnd || null,
          notes: notes.trim() || null,
          ...(isSplitMode ? { effectiveFromMonth: selectedMonth } : {}),
        },
      },
      {
        onSuccess: () => {
          toast.success("Costo actualizado.");
          onOpenChange(false);
        },
        onError: (err) => toast.error(err.message),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {mode === "create"
              ? "Agregar costo de plataforma"
              : "Editar costo de plataforma"}
          </DialogTitle>
          <DialogDescription>
            {mode === "create"
              ? "Registra un gasto fijo, anual o puntual (Render, Supabase, dominios, herramientas)."
              : "Actualiza los datos del costo o registra un cambio de precio desde este mes."}
          </DialogDescription>
        </DialogHeader>
        <form
          id="platform-cost-form"
          onSubmit={onSubmit}
          className="flex flex-col gap-3.5"
        >
          <Field>
            <FieldLabel htmlFor="cost-name">Nombre</FieldLabel>
            <Input
              id="cost-name"
              required
              maxLength={100}
              placeholder="Ej.: Supabase Pro, Render Backend"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setError(null);
              }}
            />
          </Field>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="cost-category">Categoría</FieldLabel>
              <Select
                items={COST_CATEGORY_LABEL}
                value={category}
                onValueChange={(value) => {
                  if (value) setCategory(value);
                }}
              >
                <SelectTrigger id="cost-category" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(
                    Object.entries(COST_CATEGORY_LABEL) as Array<
                      [PlatformCostCategory, string]
                    >
                  ).map(([key, label]) => (
                    <SelectItem key={key} value={key}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="cost-frequency">Frecuencia</FieldLabel>
              <Select
                items={COST_FREQUENCY_LABEL}
                value={frequency}
                onValueChange={(value) => {
                  if (value) setFrequency(value);
                }}
              >
                <SelectTrigger id="cost-frequency" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(
                    Object.entries(COST_FREQUENCY_LABEL) as Array<
                      [PlatformCostFrequency, string]
                    >
                  ).map(([key, label]) => (
                    <SelectItem key={key} value={key}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field>
              <FieldLabel htmlFor="cost-amount">
                {frequency === "yearly"
                  ? "Importe anual (USD)"
                  : "Importe (USD)"}
              </FieldLabel>
              <Input
                id="cost-amount"
                type="number"
                step="0.01"
                min="0"
                required
                placeholder="25.00"
                value={amountUsd}
                onChange={(event) => {
                  setAmountUsd(event.target.value);
                  setError(null);
                }}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="cost-start">
                {frequency === "one_time" ? "Mes" : "Desde"}
              </FieldLabel>
              <Input
                id="cost-start"
                type="month"
                required
                disabled={isSplitMode}
                value={effectiveStartMonth}
                onChange={(event) => {
                  setStartMonth(event.target.value);
                  setError(null);
                }}
              />
            </Field>
            {frequency !== "one_time" ? (
              <Field>
                <FieldLabel htmlFor="cost-end">Hasta (opcional)</FieldLabel>
                <Input
                  id="cost-end"
                  type="month"
                  value={endMonth}
                  onChange={(event) => {
                    setEndMonth(event.target.value);
                    setError(null);
                  }}
                />
              </Field>
            ) : null}
          </div>

          {canSplitPrice ? (
            <div className="flex flex-col gap-2 rounded-xl bg-muted/50 p-3.5 ring-1 ring-border/60">
              <p className="text-xs font-medium text-foreground">
                ¿Cómo quieres aplicar este cambio?
              </p>
              <label className="flex cursor-pointer items-start gap-2 text-xs">
                <input
                  type="radio"
                  name="cost-edit-scope"
                  checked={editScope === "record"}
                  onChange={() => setEditScope("record")}
                  className="mt-0.5 accent-primary"
                />
                <span>
                  <span className="font-medium text-foreground">
                    Aplicar solo a este registro
                  </span>
                  <span className="block text-muted-foreground">
                    Edita el registro original desde{" "}
                    {formatYearMonth(cost.startMonth)}.
                  </span>
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-2 text-xs">
                <input
                  type="radio"
                  name="cost-edit-scope"
                  checked={editScope === "from_month"}
                  onChange={() => setEditScope("from_month")}
                  className="mt-0.5 accent-primary"
                />
                <span>
                  <span className="font-medium text-foreground">
                    Cambiar precio desde {formatYearMonth(selectedMonth)} en
                    adelante
                  </span>
                  <span className="block text-muted-foreground">
                    Cierra el registro anterior y crea uno nuevo para conservar
                    el historial de meses pasados.
                  </span>
                </span>
              </label>
            </div>
          ) : null}

          <Field>
            <FieldLabel htmlFor="cost-notes">Notas (opcional)</FieldLabel>
            <Textarea
              id="cost-notes"
              rows={2}
              maxLength={500}
              placeholder="Detalle de plan o cuenta asociada…"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
            {frequency === "yearly" ? (
              <FieldDescription>
                Los costos anuales se prorratean entre 12 meses en el cálculo
                mensual.
              </FieldDescription>
            ) : null}
          </Field>

          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
        </form>
        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            disabled={pending}
            onClick={() => onOpenChange(false)}
          >
            Cancelar
          </Button>
          <Button type="submit" form="platform-cost-form" disabled={pending}>
            {pending ? <Spinner /> : null}
            {mode === "create" ? "Guardar costo" : "Guardar cambios"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
