"use client";

import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  Building2Icon,
  CheckCircle2Icon,
  FileTextIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import {
  CHARGE_KIND_LABEL,
  ClientChargeDialog,
  isPersistedCharge,
  PaymentStatusPill,
  resolveChargeDisplayStatus,
} from "@/components/admin/billing-helpers";
import { BillingIssuerDialog } from "@/components/admin/billing-issuer-dialog";
import { CreateInvoiceDialog } from "@/components/admin/create-invoice-dialog";
import {
  isChargeInvoiceable,
  toInvoiceMediaPreview,
} from "@/components/admin/invoice-helpers";
import { InvoicesPanel } from "@/components/admin/invoices-panel";
import {
  MediaPreviewDialog,
  type MediaPreviewItem,
} from "@/components/knowledge/file-preview-dialog";
import { FieldRow, Panel } from "@/components/panel";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { formatDate } from "@/lib/format";
import {
  centsToUsdInput,
  currentYearMonth,
  formatCentsUsd,
  formatYearMonth,
  isValidYearMonth,
  parseUsdToCents,
} from "@/lib/kapso-plans";
import {
  useDeleteClientCharge,
  useMarkCompanyPaid,
  useUpdateAdminCompanyBilling,
  useUpdateClientCharge,
} from "@/lib/queries";
import type {
  ClientBillingStatus,
  ClientChargeDto,
  ClientInvoiceDto,
  CompanyBillingProfileDto,
} from "@/lib/types";

const BILLING_STATUS_OPTIONS: Array<{
  value: ClientBillingStatus;
  label: string;
}> = [
  { value: "active", label: "Activo" },
  { value: "trial", label: "Prueba" },
  { value: "paused", label: "Pausado" },
  { value: "cancelled", label: "Cancelado" },
];

export function CompanyBillingTab({
  companyId,
  companyName,
  billingProfile,
  charges,
  invoices,
}: {
  companyId: string;
  companyName: string;
  billingProfile: CompanyBillingProfileDto | null;
  charges: ClientChargeDto[];
  invoices: ClientInvoiceDto[];
}) {
  const saveProfile = useUpdateAdminCompanyBilling(companyId);
  const markCompanyPaid = useMarkCompanyPaid();
  const updateCharge = useUpdateClientCharge();
  const deleteCharge = useDeleteClientCharge();

  const initial: CompanyBillingProfileDto = billingProfile ?? {
    monthlyFeeCents: 0,
    billingDay: 1,
    billingStartMonth: currentYearMonth(),
    status: "active",
    anthropicPaidByPlatform: false,
    notes: null,
  };

  const [monthlyFeeUsd, setMonthlyFeeUsd] = useState(
    centsToUsdInput(initial.monthlyFeeCents),
  );
  const [billingDay, setBillingDay] = useState(String(initial.billingDay));
  const [billingStartMonth, setBillingStartMonth] = useState(
    initial.billingStartMonth ??
      (billingProfile?.configured === false ? currentYearMonth() : ""),
  );
  const [status, setStatus] = useState<ClientBillingStatus>(initial.status);
  const [anthropicPaidByPlatform, setAnthropicPaidByPlatform] = useState(
    initial.anthropicPaidByPlatform,
  );
  const [notes, setNotes] = useState(initial.notes ?? "");
  const [error, setError] = useState<string | null>(null);

  const [creatingCharge, setCreatingCharge] = useState(false);
  const [editingCharge, setEditingCharge] = useState<ClientChargeDto | null>(
    null,
  );
  const [deletingCharge, setDeletingCharge] = useState<ClientChargeDto | null>(
    null,
  );
  const [invoiceDialog, setInvoiceDialog] = useState<{
    open: boolean;
    initialCharge: ClientChargeDto | null;
  }>({ open: false, initialCharge: null });
  const [issuerDialogOpen, setIssuerDialogOpen] = useState(false);
  const [previewInvoice, setPreviewInvoice] = useState<MediaPreviewItem | null>(
    null,
  );

  const hasInvoiceableCharges = charges.some(isChargeInvoiceable);

  const onSaveProfile = (event: FormEvent) => {
    event.preventDefault();
    const monthlyFeeCents = parseUsdToCents(monthlyFeeUsd);
    if (!Number.isFinite(monthlyFeeCents) || monthlyFeeCents < 0) {
      setError("Ingresa un abono mensual válido en USD.");
      return;
    }
    const day = Math.round(Number(billingDay));
    if (!Number.isFinite(day) || day < 1 || day > 28) {
      setError("El día de vencimiento debe estar entre 1 y 28.");
      return;
    }
    const trimmedMonth = billingStartMonth.trim();
    if (trimmedMonth && !isValidYearMonth(trimmedMonth)) {
      setError("El mes de inicio debe tener formato AAAA-MM.");
      return;
    }

    setError(null);
    saveProfile.mutate(
      {
        monthlyFeeCents,
        billingDay: day,
        billingStartMonth: trimmedMonth || null,
        status,
        anthropicPaidByPlatform,
        notes: notes.trim() || null,
      },
      {
        onSuccess: () => toast.success("Acuerdo comercial guardado."),
        onError: (err) => toast.error(err.message),
      },
    );
  };

  const handleMarkPaid = (charge: ClientChargeDto) => {
    if (isPersistedCharge(charge) && charge.id) {
      updateCharge.mutate(
        {
          chargeId: charge.id,
          patch: { status: "paid", paidAt: new Date().toISOString() },
        },
        {
          onSuccess: () => toast.success("Cobro marcado como pagado."),
          onError: (err) => toast.error(err.message),
        },
      );
      return;
    }

    const kind =
      charge.kind === "anthropic_reimbursement"
        ? "anthropic_reimbursement"
        : "subscription";
    markCompanyPaid.mutate(
      {
        companyId,
        month: charge.month,
        kind,
        amountCents: charge.amountCents,
      },
      {
        onSuccess: () =>
          toast.success(
            kind === "anthropic_reimbursement"
              ? "Reembolso de Anthropic marcado como pagado."
              : "Abono marcado como pagado.",
          ),
        onError: (err) => toast.error(err.message),
      },
    );
  };

  return (
    <div className="flex flex-col gap-5">
      <Panel
        title="Acuerdo comercial"
        description="Define el abono mensual, vencimiento y si LeadScope gestiona y refactura el consumo de Anthropic."
      >
        <form onSubmit={onSaveProfile} className="divide-y divide-border/70">
          <FieldRow
            label="Abono mensual (USD)"
            hint="Monto mensual recurrente que aporta al MRR cuando el estado está activo."
            htmlFor="billing-monthly-fee"
          >
            <Input
              id="billing-monthly-fee"
              type="number"
              min="0"
              step="0.01"
              className="max-w-xs tabular-nums"
              value={monthlyFeeUsd}
              onChange={(event) => {
                setMonthlyFeeUsd(event.target.value);
                setError(null);
              }}
            />
          </FieldRow>

          <FieldRow
            label="Día de vencimiento"
            hint="Día del mes (1 a 28) a partir del cual un abono impago se marca vencido."
            htmlFor="billing-day"
          >
            <Input
              id="billing-day"
              type="number"
              min={1}
              max={28}
              step={1}
              className="max-w-32 tabular-nums"
              value={billingDay}
              onChange={(event) => {
                setBillingDay(event.target.value);
                setError(null);
              }}
            />
          </FieldRow>

          <FieldRow
            label="Mes de inicio"
            hint="Primer mes facturable (AAAA-MM). Déjalo vacío si aún no comenzó a facturar."
            htmlFor="billing-start-month"
          >
            <Input
              id="billing-start-month"
              type="month"
              className="max-w-xs"
              value={billingStartMonth}
              onChange={(event) => {
                setBillingStartMonth(event.target.value);
                setError(null);
              }}
            />
          </FieldRow>

          <FieldRow
            label="Estado comercial"
            hint="Solo los clientes en estado Activo suman al MRR contratado."
            htmlFor="billing-status"
          >
            <Select
              items={BILLING_STATUS_OPTIONS}
              value={status}
              onValueChange={(value) => {
                if (value) setStatus(value);
              }}
            >
              <SelectTrigger id="billing-status" className="w-full max-w-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {BILLING_STATUS_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldRow>

          <FieldRow
            label="Anthropic gestionado por LeadScope"
            hint="Si está activo, el consumo mensual de Anthropic aparece como egreso gestionado y se genera automáticamente un cobro reembolsable al cliente aparte de su abono."
          >
            <div className="flex items-center gap-3 pt-1">
              <Switch
                id="billing-absorb-anthropic"
                checked={anthropicPaidByPlatform}
                onCheckedChange={setAnthropicPaidByPlatform}
              />
              <label
                htmlFor="billing-absorb-anthropic"
                className="text-sm text-muted-foreground"
              >
                {anthropicPaidByPlatform
                  ? "Gestionado por LeadScope (refacturable al cliente)"
                  : "Pagado directamente por el cliente"}
              </label>
            </div>
          </FieldRow>

          <FieldRow
            label="Notas internas"
            hint="Condiciones especiales, datos de facturación o comentarios del acuerdo."
            htmlFor="billing-notes"
          >
            <Textarea
              id="billing-notes"
              rows={3}
              maxLength={1000}
              placeholder="Ej.: Factura los días 5 por transferencia bancaria."
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
          </FieldRow>

          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
            <div>
              {error ? (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              ) : null}
            </div>
            <Button type="submit" disabled={saveProfile.isPending}>
              {saveProfile.isPending ? <Spinner /> : null}
              Guardar acuerdo
            </Button>
          </div>
        </form>
      </Panel>

      <Panel
        title="Historial de cobros"
        description="Abonos mensuales y cobros únicos registrados para esta empresa."
        actions={
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={!hasInvoiceableCharges}
              onClick={() =>
                setInvoiceDialog({ open: true, initialCharge: null })
              }
            >
              <FileTextIcon />
              Crear factura
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setCreatingCharge(true)}
            >
              <PlusIcon />
              Cobro único
            </Button>
          </>
        }
      >
        {charges.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-muted-foreground">
            Todavía no hay cobros registrados para esta empresa.
          </p>
        ) : (
          <div>
            <ul className="divide-y divide-border/70 md:hidden">
              {charges.map((charge, index) => {
                const displayStatus = resolveChargeDisplayStatus(charge);
                const persisted = isPersistedCharge(charge);
                return (
                  <li
                    key={charge.id ?? `${charge.month}-${charge.kind}-${index}`}
                    className="flex flex-col gap-2.5 px-5 py-3.5"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium">
                          {charge.description}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {formatYearMonth(charge.month)} ·{" "}
                          {CHARGE_KIND_LABEL[charge.kind]}
                        </p>
                      </div>
                      <span className="shrink-0 text-sm font-semibold tabular-nums">
                        {formatCentsUsd(charge.amountCents)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <PaymentStatusPill status={displayStatus} />
                        {charge.invoice ? (
                          <Button
                            size="xs"
                            variant="secondary"
                            className="font-mono"
                            onClick={() =>
                              setPreviewInvoice(
                                toInvoiceMediaPreview({
                                  id: charge.invoice!.id,
                                  number: charge.invoice!.number,
                                  companyName,
                                  updatedAt: charge.updatedAt,
                                }),
                              )
                            }
                          >
                            <FileTextIcon />
                            {charge.invoice.number}
                          </Button>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {isChargeInvoiceable(charge) ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setInvoiceDialog({
                                open: true,
                                initialCharge: charge,
                              })
                            }
                          >
                            <FileTextIcon />
                            Facturar
                          </Button>
                        ) : null}
                        {displayStatus !== "paid" &&
                        displayStatus !== "waived" ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={
                              markCompanyPaid.isPending ||
                              updateCharge.isPending
                            }
                            onClick={() => handleMarkPaid(charge)}
                          >
                            <CheckCircle2Icon />
                            Marcar pagado
                          </Button>
                        ) : null}
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label="Editar cobro"
                          onClick={() => setEditingCharge(charge)}
                        >
                          <PencilIcon />
                        </Button>
                        {persisted ? (
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            disabled={Boolean(charge.invoice)}
                            title={
                              charge.invoice
                                ? "Anula la factura para eliminar el cobro"
                                : "Eliminar cobro"
                            }
                            aria-label={
                              charge.invoice
                                ? "Anula la factura para eliminar el cobro"
                                : "Eliminar cobro"
                            }
                            onClick={() => setDeletingCharge(charge)}
                          >
                            <Trash2Icon className="text-destructive" />
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>

            <div className="max-md:hidden">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Mes</TableHead>
                    <TableHead>Concepto</TableHead>
                    <TableHead>Estado</TableHead>
                    <TableHead>Pago</TableHead>
                    <TableHead className="text-right">Importe</TableHead>
                    <TableHead className="text-right">Acciones</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {charges.map((charge, index) => {
                    const displayStatus = resolveChargeDisplayStatus(charge);
                    const persisted = isPersistedCharge(charge);
                    return (
                      <TableRow
                        key={
                          charge.id ?? `${charge.month}-${charge.kind}-${index}`
                        }
                      >
                        <TableCell className="whitespace-nowrap">
                          {formatYearMonth(charge.month)}
                        </TableCell>
                        <TableCell>
                          <span className="block font-medium">
                            {charge.description}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            {CHARGE_KIND_LABEL[charge.kind]}
                            {charge.notes ? ` · ${charge.notes}` : ""}
                          </span>
                        </TableCell>
                        <TableCell>
                          <PaymentStatusPill status={displayStatus} />
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {charge.paidAt
                            ? `${formatDate(charge.paidAt)}${charge.paymentMethod ? ` · ${charge.paymentMethod}` : ""}`
                            : charge.dueDate
                              ? `Vence ${formatDate(charge.dueDate)}`
                              : "—"}
                        </TableCell>
                        <TableCell className="text-right font-medium tabular-nums">
                          {formatCentsUsd(charge.amountCents)}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="inline-flex items-center justify-end gap-1">
                            {charge.invoice ? (
                              <Button
                                size="xs"
                                variant="secondary"
                                className="font-mono"
                                title="Ver factura PDF"
                                onClick={() =>
                                  setPreviewInvoice(
                                    toInvoiceMediaPreview({
                                      id: charge.invoice!.id,
                                      number: charge.invoice!.number,
                                      companyName,
                                      updatedAt: charge.updatedAt,
                                    }),
                                  )
                                }
                              >
                                <FileTextIcon />
                                {charge.invoice.number}
                              </Button>
                            ) : isChargeInvoiceable(charge) ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  setInvoiceDialog({
                                    open: true,
                                    initialCharge: charge,
                                  })
                                }
                              >
                                <FileTextIcon />
                                Facturar
                              </Button>
                            ) : null}
                            {displayStatus !== "paid" &&
                            displayStatus !== "waived" ? (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={
                                  markCompanyPaid.isPending ||
                                  updateCharge.isPending
                                }
                                onClick={() => handleMarkPaid(charge)}
                              >
                                <CheckCircle2Icon />
                                Marcar pagado
                              </Button>
                            ) : null}
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              aria-label="Editar cobro"
                              onClick={() => setEditingCharge(charge)}
                            >
                              <PencilIcon />
                            </Button>
                            {persisted ? (
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                disabled={Boolean(charge.invoice)}
                                title={
                                  charge.invoice
                                    ? "Anula la factura para eliminar el cobro"
                                    : "Eliminar cobro"
                                }
                                aria-label={
                                  charge.invoice
                                    ? "Anula la factura para eliminar el cobro"
                                    : "Eliminar cobro"
                                }
                                onClick={() => setDeletingCharge(charge)}
                              >
                                <Trash2Icon className="text-destructive" />
                              </Button>
                            ) : null}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          </div>
        )}
      </Panel>

      <InvoicesPanel
        title="Facturas"
        description="Facturas comerciales emitidas en PDF para esta empresa."
        invoices={invoices}
        showCompanyColumn={false}
        actions={
          <>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setIssuerDialogOpen(true)}
            >
              <Building2Icon />
              Datos del emisor
            </Button>
            <Button
              size="sm"
              disabled={!hasInvoiceableCharges}
              onClick={() =>
                setInvoiceDialog({ open: true, initialCharge: null })
              }
            >
              <FileTextIcon />
              Nueva factura
            </Button>
          </>
        }
        emptyDescription="Emite una factura desde cualquier cobro de esta empresa o usando Nueva factura."
        emptyAction={
          hasInvoiceableCharges ? (
            <Button
              size="sm"
              onClick={() =>
                setInvoiceDialog({ open: true, initialCharge: null })
              }
            >
              <FileTextIcon />
              Nueva factura
            </Button>
          ) : null
        }
        onPreviewInvoice={(inv) =>
          setPreviewInvoice(toInvoiceMediaPreview(inv))
        }
      />

      {creatingCharge ? (
        <ClientChargeDialog
          open={creatingCharge}
          onOpenChange={setCreatingCharge}
          mode="create"
          defaultCompanyId={companyId}
          defaultMonth={currentYearMonth()}
        />
      ) : null}

      {editingCharge ? (
        <ClientChargeDialog
          key={
            editingCharge.id ??
            `${editingCharge.companyId}-${editingCharge.month}-${editingCharge.kind}`
          }
          open={editingCharge !== null}
          onOpenChange={(open) => !open && setEditingCharge(null)}
          mode={isPersistedCharge(editingCharge) ? "edit" : "create"}
          charge={editingCharge}
          defaultCompanyId={companyId}
          defaultMonth={editingCharge.month}
        />
      ) : null}

      <AlertDialog
        open={deletingCharge !== null}
        onOpenChange={(open) => !open && setDeletingCharge(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar este cobro?</AlertDialogTitle>
            <AlertDialogDescription>
              Se eliminará &quot;{deletingCharge?.description}&quot; de{" "}
              {deletingCharge ? formatYearMonth(deletingCharge.month) : ""}.
              Esta acción no se puede deshacer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={deleteCharge.isPending}
              onClick={() => {
                const targetId = deletingCharge?.id;
                if (!targetId) return;
                deleteCharge.mutate(targetId, {
                  onSuccess: () => {
                    toast.success("Cobro eliminado.");
                    setDeletingCharge(null);
                  },
                  onError: (err) => toast.error(err.message),
                });
              }}
            >
              {deleteCharge.isPending ? <Spinner /> : null}
              Eliminar
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <CreateInvoiceDialog
        open={invoiceDialog.open}
        onOpenChange={(open) =>
          setInvoiceDialog((prev) =>
            open
              ? { ...prev, open: true }
              : { open: false, initialCharge: null },
          )
        }
        defaultCompanyId={companyId}
        defaultCompanyName={companyName}
        initialCharge={invoiceDialog.initialCharge}
        availableCharges={charges}
        onCreated={(invoice) =>
          setPreviewInvoice(toInvoiceMediaPreview(invoice))
        }
      />

      <BillingIssuerDialog
        open={issuerDialogOpen}
        onOpenChange={setIssuerDialogOpen}
      />

      <MediaPreviewDialog
        item={previewInvoice}
        onClose={() => setPreviewInvoice(null)}
      />
    </div>
  );
}
