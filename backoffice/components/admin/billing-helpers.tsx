"use client";

import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { StatusPill, type Tone } from "@/components/panel";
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
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import {
  centsToUsdInput,
  currentYearMonth,
  isValidYearMonth,
  parseUsdToCents,
} from "@/lib/kapso-plans";
import { useCreateClientCharge, useUpdateClientCharge } from "@/lib/queries";
import type {
  ClientBillingStatus,
  ClientChargeDto,
  ClientChargeKind,
  ClientChargeStatus,
  MonthPaymentStatus,
  PlatformCostCategory,
  PlatformCostFrequency,
} from "@/lib/types";

export const BILLING_STATUS_META: Record<
  ClientBillingStatus,
  { label: string; tone: Tone }
> = {
  active: { label: "Activo", tone: "ok" },
  trial: { label: "Prueba", tone: "info" },
  paused: { label: "Pausado", tone: "amber" },
  cancelled: { label: "Cancelado", tone: "muted" },
};

export const PAYMENT_STATUS_META: Record<
  MonthPaymentStatus,
  { label: string; tone: Tone }
> = {
  paid: { label: "Pagado", tone: "ok" },
  pending: { label: "Pendiente", tone: "warning" },
  overdue: { label: "Vencido", tone: "error" },
  waived: { label: "Exonerado", tone: "muted" },
  none: { label: "Sin abono", tone: "muted" },
};

export const COST_CATEGORY_LABEL: Record<PlatformCostCategory, string> = {
  infrastructure: "Infraestructura",
  ai: "Inteligencia artificial",
  messaging: "Mensajería",
  domain: "Dominios y DNS",
  software: "Software / SaaS",
  other: "Otros",
};

export const COST_FREQUENCY_LABEL: Record<PlatformCostFrequency, string> = {
  monthly: "Mensual",
  yearly: "Anual",
  one_time: "Único",
};

export const CHARGE_KIND_LABEL: Record<ClientChargeKind, string> = {
  subscription: "Abono mensual",
  anthropic_reimbursement: "Reembolso Anthropic",
  one_time: "Cobro único",
};

export function resolveChargeDisplayStatus(
  charge: ClientChargeDto,
): MonthPaymentStatus {
  if (charge.effectiveStatus) return charge.effectiveStatus;
  if (charge.status === "paid") return "paid";
  if (charge.status === "waived") return "waived";
  if (charge.overdue) return "overdue";
  if (charge.dueDate && new Date(charge.dueDate).getTime() < Date.now()) {
    return "overdue";
  }
  return "pending";
}

export function PaymentStatusPill({
  status,
  className,
}: {
  status: MonthPaymentStatus;
  className?: string;
}) {
  const meta = PAYMENT_STATUS_META[status];
  return (
    <StatusPill tone={meta.tone} className={className}>
      {meta.label}
    </StatusPill>
  );
}

export function BillingStatusPill({
  status,
  className,
}: {
  status: ClientBillingStatus;
  className?: string;
}) {
  const meta = BILLING_STATUS_META[status];
  return (
    <StatusPill tone={meta.tone} className={className}>
      {meta.label}
    </StatusPill>
  );
}

export function isPersistedCharge(charge: ClientChargeDto): boolean {
  return Boolean(charge.id && !charge.synthetic);
}

const SELECT_CLASS =
  "h-9 w-full rounded-md border border-(--field-border) bg-(--field) px-3 text-sm text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20";

export function ClientChargeDialog({
  open,
  onOpenChange,
  mode,
  charge,
  defaultCompanyId,
  defaultMonth,
  companies,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: "create" | "edit";
  charge?: ClientChargeDto | null;
  defaultCompanyId?: string;
  defaultMonth?: string;
  companies?: Array<{ id: string; name: string }>;
}) {
  const create = useCreateClientCharge();
  const update = useUpdateClientCharge();

  const [companyId, setCompanyId] = useState(
    charge?.companyId ?? defaultCompanyId ?? companies?.[0]?.id ?? "",
  );
  const [month, setMonth] = useState(
    charge?.month ?? defaultMonth ?? currentYearMonth(),
  );
  const [kind, setKind] = useState<ClientChargeKind>(
    charge?.kind ?? "one_time",
  );
  const [description, setDescription] = useState(
    charge?.description ?? "Cobro único",
  );
  const [amountUsd, setAmountUsd] = useState(
    charge ? centsToUsdInput(charge.amountCents) : "",
  );
  const [status, setStatus] = useState<ClientChargeStatus>(
    charge?.status ?? "pending",
  );
  const [paymentMethod, setPaymentMethod] = useState(
    charge?.paymentMethod ?? "",
  );
  const [notes, setNotes] = useState(charge?.notes ?? "");
  const [error, setError] = useState<string | null>(null);

  const pending = create.isPending || update.isPending;

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const amountCents = parseUsdToCents(amountUsd);
    if (!Number.isFinite(amountCents) || amountCents < 0) {
      setError("Ingresa un monto válido en USD.");
      return;
    }
    if (!description.trim()) {
      setError("Escribe una descripción para el cobro.");
      return;
    }
    if (mode === "create") {
      if (!companyId) {
        setError("Selecciona una empresa.");
        return;
      }
      if (!isValidYearMonth(month)) {
        setError("Usa el formato AAAA-MM para el mes.");
        return;
      }
      create.mutate(
        {
          companyId,
          month,
          kind,
          description: description.trim(),
          amountCents,
          status,
          paymentMethod: paymentMethod.trim() || null,
          notes: notes.trim() || null,
          paidAt: status === "paid" ? new Date().toISOString() : null,
        },
        {
          onSuccess: () => {
            toast.success("Cobro guardado.");
            onOpenChange(false);
          },
          onError: (err) => toast.error(err.message),
        },
      );
      return;
    }

    if (!charge?.id) return;
    update.mutate(
      {
        chargeId: charge.id,
        patch: {
          description: description.trim(),
          amountCents,
          status,
          paymentMethod: paymentMethod.trim() || null,
          notes: notes.trim() || null,
          paidAt:
            status === "paid"
              ? (charge.paidAt ?? new Date().toISOString())
              : null,
        },
      },
      {
        onSuccess: () => {
          toast.success("Cobro actualizado.");
          onOpenChange(false);
        },
        onError: (err) => toast.error(err.message),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {mode === "create" ? "Agregar cobro" : "Editar cobro"}
          </DialogTitle>
          <DialogDescription>
            {mode === "create"
              ? "Registra un cobro mensual o un cargo único (implementación, horas extra)."
              : "Actualiza el importe, estado o detalles de pago."}
          </DialogDescription>
        </DialogHeader>
        <form
          id="client-charge-form"
          onSubmit={onSubmit}
          className="flex flex-col gap-3.5"
        >
          {mode === "create" &&
          companies &&
          companies.length > 0 &&
          !defaultCompanyId ? (
            <Field>
              <FieldLabel htmlFor="charge-company">Empresa</FieldLabel>
              <select
                id="charge-company"
                className={SELECT_CLASS}
                value={companyId}
                onChange={(event) => {
                  setCompanyId(event.target.value);
                  setError(null);
                }}
              >
                {companies.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}

          {mode === "create" ? (
            <div className="grid grid-cols-2 gap-3">
              <Field>
                <FieldLabel htmlFor="charge-month">Mes</FieldLabel>
                <Input
                  id="charge-month"
                  type="month"
                  required
                  value={month}
                  onChange={(event) => {
                    setMonth(event.target.value);
                    setError(null);
                  }}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="charge-kind">Tipo</FieldLabel>
                <select
                  id="charge-kind"
                  className={SELECT_CLASS}
                  value={kind}
                  onChange={(event) => {
                    const next = event.target.value as ClientChargeKind;
                    setKind(next);
                    if (
                      description === "Cobro único" ||
                      description === "Abono mensual" ||
                      description === "Consumo Anthropic"
                    ) {
                      setDescription(
                        next === "subscription"
                          ? "Abono mensual"
                          : next === "anthropic_reimbursement"
                            ? "Consumo Anthropic"
                            : "Cobro único",
                      );
                    }
                  }}
                >
                  <option value="one_time">Cobro único</option>
                  <option value="subscription">Abono mensual</option>
                  <option value="anthropic_reimbursement">
                    Reembolso Anthropic
                  </option>
                </select>
              </Field>
            </div>
          ) : null}

          <Field>
            <FieldLabel htmlFor="charge-description">Descripción</FieldLabel>
            <Input
              id="charge-description"
              required
              maxLength={120}
              placeholder="Ej.: Configuración inicial"
              value={description}
              onChange={(event) => {
                setDescription(event.target.value);
                setError(null);
              }}
            />
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel htmlFor="charge-amount">Importe (USD)</FieldLabel>
              <Input
                id="charge-amount"
                type="number"
                step="0.01"
                min="0"
                required
                placeholder="250.00"
                value={amountUsd}
                onChange={(event) => {
                  setAmountUsd(event.target.value);
                  setError(null);
                }}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="charge-status">Estado</FieldLabel>
              <select
                id="charge-status"
                className={SELECT_CLASS}
                value={status}
                onChange={(event) =>
                  setStatus(event.target.value as ClientChargeStatus)
                }
              >
                <option value="pending">Pendiente</option>
                <option value="paid">Pagado</option>
                <option value="waived">Exonerado</option>
              </select>
            </Field>
          </div>

          <Field>
            <FieldLabel htmlFor="charge-method">
              Medio de pago (opcional)
            </FieldLabel>
            <Input
              id="charge-method"
              maxLength={80}
              placeholder="Transferencia, tarjeta, PayPal…"
              value={paymentMethod}
              onChange={(event) => setPaymentMethod(event.target.value)}
            />
          </Field>

          <Field>
            <FieldLabel htmlFor="charge-notes">Notas (opcional)</FieldLabel>
            <Textarea
              id="charge-notes"
              rows={2}
              maxLength={500}
              placeholder="Referencia de transferencia o comentario interno…"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
            <FieldDescription>
              Solo visible para administradores de la plataforma.
            </FieldDescription>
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
          <Button type="submit" form="client-charge-form" disabled={pending}>
            {pending ? <Spinner /> : null}
            {mode === "create" ? "Guardar cobro" : "Guardar cambios"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
