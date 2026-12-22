"use client";

import { useMemo, useState, type FormEvent } from "react";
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

const CHARGE_KIND_OPTIONS: Array<{ value: ClientChargeKind; label: string }> = [
  { value: "one_time", label: "Cobro único" },
  { value: "subscription", label: "Abono mensual" },
  { value: "anthropic_reimbursement", label: "Reembolso Anthropic" },
];

const CHARGE_STATUS_OPTIONS: Array<{
  value: ClientChargeStatus;
  label: string;
}> = [
  { value: "pending", label: "Pendiente" },
  { value: "paid", label: "Pagado" },
  { value: "waived", label: "Exonerado" },
];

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

  const hasActiveInvoice = Boolean(mode === "edit" && charge?.invoice);
  const pending = create.isPending || update.isPending;

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const amountCents = hasActiveInvoice
      ? (charge?.amountCents ?? 0)
      : parseUsdToCents(amountUsd);
    if (
      !hasActiveInvoice &&
      (!Number.isFinite(amountCents) || amountCents < 0)
    ) {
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
          ...(hasActiveInvoice ? {} : { amountCents }),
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

  const companyItems = useMemo(
    () =>
      (companies ?? []).map((item) => ({ value: item.id, label: item.name })),
    [companies],
  );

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
              : hasActiveInvoice
                ? "Actualiza la descripción, el estado o los detalles de pago."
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
              <Select
                items={companyItems}
                value={companyId}
                onValueChange={(value) => {
                  if (!value) return;
                  setCompanyId(value);
                  setError(null);
                }}
              >
                <SelectTrigger id="charge-company" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {companyItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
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
                <Select
                  items={CHARGE_KIND_OPTIONS}
                  value={kind}
                  onValueChange={(next) => {
                    if (!next) return;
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
                  <SelectTrigger id="charge-kind" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CHARGE_KIND_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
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
                required={!hasActiveInvoice}
                disabled={hasActiveInvoice}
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
              <Select
                items={CHARGE_STATUS_OPTIONS}
                value={status}
                onValueChange={(value) => {
                  if (value && !(hasActiveInvoice && value === "waived")) {
                    setStatus(value);
                  }
                }}
              >
                <SelectTrigger id="charge-status" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CHARGE_STATUS_OPTIONS.map((option) => (
                    <SelectItem
                      key={option.value}
                      value={option.value}
                      disabled={hasActiveInvoice && option.value === "waived"}
                    >
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {hasActiveInvoice ? (
              <FieldDescription className="col-span-2">
                Anula la factura para modificar el importe o exonerar este
                cobro.
              </FieldDescription>
            ) : null}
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
