"use client";

import { useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Building2Icon, ReceiptIcon } from "lucide-react";
import { cn } from "cn";
import {
  CHARGE_KIND_LABEL,
  isPersistedCharge,
  PaymentStatusPill,
  resolveChargeDisplayStatus,
} from "@/components/admin/billing-helpers";
import { BillingIssuerDialog } from "@/components/admin/billing-issuer-dialog";
import {
  chargeSelectionKey,
  extractIsoDate,
  isChargeInvoiceable,
  todayIsoDate,
} from "@/components/admin/invoice-helpers";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { formatCentsUsd, formatYearMonth } from "@/lib/kapso-plans";
import {
  useAdminBillingSettings,
  useAdminCompanyDetail,
  useCreateClientInvoice,
} from "@/lib/queries";
import type {
  ClientChargeDto,
  ClientInvoiceDto,
  CreateInvoiceChargeRefInput,
  PlatformBillingSettingsDto,
} from "@/lib/types";

const MAX_INVOICE_CHARGES = 30;

function computeLatestDueDate(charges: ClientChargeDto[]): string {
  let latest = "";
  for (const charge of charges) {
    const iso = extractIsoDate(charge.dueDate);
    if (iso && iso > latest) latest = iso;
  }
  return latest;
}

function getDefaultSelectedKeys(
  invoiceable: ClientChargeDto[],
  initialCharge?: ClientChargeDto | null,
): string[] {
  if (initialCharge) {
    const key = chargeSelectionKey(initialCharge);
    if (invoiceable.some((item) => chargeSelectionKey(item) === key)) {
      return [key];
    }
  }
  const pendingOrOverdue = invoiceable.filter((charge) => {
    const status = resolveChargeDisplayStatus(charge);
    return status === "pending" || status === "overdue";
  });
  if (pendingOrOverdue.length > 0) {
    return pendingOrOverdue
      .slice(0, MAX_INVOICE_CHARGES)
      .map(chargeSelectionKey);
  }
  if (invoiceable.length > 0) {
    return [chargeSelectionKey(invoiceable[0])];
  }
  return [];
}

function CreateInvoiceCompanyForm({
  companyId,
  companyName,
  charges,
  initialCharge,
  issuerSettings,
  onOpenIssuerDialog,
  onOpenChange,
  onCreated,
}: {
  companyId: string;
  companyName: string;
  charges: ClientChargeDto[];
  initialCharge?: ClientChargeDto | null;
  issuerSettings: PlatformBillingSettingsDto | null;
  onOpenIssuerDialog: () => void;
  onOpenChange: (open: boolean) => void;
  onCreated?: (invoice: ClientInvoiceDto) => void;
}) {
  const createInvoice = useCreateClientInvoice();

  const invoiceableCharges = useMemo(
    () => charges.filter(isChargeInvoiceable),
    [charges],
  );

  const [selectedKeys, setSelectedKeys] = useState<string[]>(() =>
    getDefaultSelectedKeys(invoiceableCharges, initialCharge),
  );
  const [descriptions, setDescriptions] = useState<Record<string, string>>({});
  const [recipientName, setRecipientName] = useState(companyName);
  const [issueDate, setIssueDate] = useState(() => todayIsoDate());
  const [dueDate, setDueDate] = useState(() => {
    const initialSet = new Set(
      getDefaultSelectedKeys(invoiceableCharges, initialCharge),
    );
    return computeLatestDueDate(
      invoiceableCharges.filter((item) =>
        initialSet.has(chargeSelectionKey(item)),
      ),
    );
  });
  const [dueDateTouched, setDueDateTouched] = useState(false);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  const selectedSet = useMemo(() => new Set(selectedKeys), [selectedKeys]);
  const selectedCharges = useMemo(
    () =>
      invoiceableCharges.filter((charge) =>
        selectedSet.has(chargeSelectionKey(charge)),
      ),
    [invoiceableCharges, selectedSet],
  );

  const totalCents = useMemo(
    () => selectedCharges.reduce((sum, charge) => sum + charge.amountCents, 0),
    [selectedCharges],
  );

  const updateSelection = (nextKeys: string[]) => {
    setSelectedKeys(nextKeys);
    setError(null);
    if (!dueDateTouched) {
      const nextSet = new Set(nextKeys);
      setDueDate(
        computeLatestDueDate(
          invoiceableCharges.filter((item) =>
            nextSet.has(chargeSelectionKey(item)),
          ),
        ),
      );
    }
  };

  const atChargeLimit = selectedCharges.length >= MAX_INVOICE_CHARGES;

  const toggleCharge = (key: string) => {
    if (selectedSet.has(key)) {
      updateSelection(selectedKeys.filter((item) => item !== key));
    } else if (!atChargeLimit) {
      updateSelection([...selectedKeys, key]);
    }
  };

  const maxSelectable = Math.min(
    invoiceableCharges.length,
    MAX_INVOICE_CHARGES,
  );
  const allSelected =
    maxSelectable > 0 && selectedCharges.length >= maxSelectable;

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (selectedCharges.length === 0) {
      setError("Selecciona al menos un cobro para incluir en la factura.");
      return;
    }
    if (selectedCharges.length > MAX_INVOICE_CHARGES) {
      setError("Puedes incluir hasta 30 cobros por factura.");
      return;
    }
    const trimmedRecipient = recipientName.trim();
    if (!trimmedRecipient) {
      setError("Escribe el nombre del cliente que aparecerá en la factura.");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(issueDate)) {
      setError("Elige una fecha de emisión válida.");
      return;
    }
    const trimmedDue = dueDate.trim();
    if (trimmedDue && !/^\d{4}-\d{2}-\d{2}$/.test(trimmedDue)) {
      setError("Elige una fecha de vencimiento válida.");
      return;
    }

    const chargeInputs: CreateInvoiceChargeRefInput[] = selectedCharges.map(
      (charge) => {
        const key = chargeSelectionKey(charge);
        const customDescription = (
          descriptions[key] ?? charge.description
        ).trim();
        if (isPersistedCharge(charge) && charge.id) {
          return {
            type: "persisted",
            chargeId: charge.id,
            ...(customDescription ? { description: customDescription } : {}),
          };
        }
        return {
          type: "expected",
          month: charge.month,
          kind:
            charge.kind === "anthropic_reimbursement"
              ? "anthropic_reimbursement"
              : "subscription",
          ...(customDescription ? { description: customDescription } : {}),
          amountCents: charge.amountCents,
        };
      },
    );

    setError(null);
    createInvoice.mutate(
      {
        companyId,
        charges: chargeInputs,
        recipientName: trimmedRecipient,
        issueDate,
        dueDate: trimmedDue || null,
        notes: notes.trim() || null,
      },
      {
        onSuccess: (res) => {
          toast.success(`Factura ${res.invoice.number} emitida.`);
          onOpenChange(false);
          onCreated?.(res.invoice);
        },
        onError: (err) => toast.error(err.message),
      },
    );
  };

  return (
    <>
      <form
        id="create-invoice-form"
        onSubmit={onSubmit}
        className="flex flex-col gap-4"
      >
        {/* Charge checklist */}
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-medium">
              Cobros a incluir ({selectedCharges.length}/
              {invoiceableCharges.length})
            </span>
            {invoiceableCharges.length > 1 ? (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() =>
                  updateSelection(
                    allSelected
                      ? []
                      : invoiceableCharges
                          .slice(0, MAX_INVOICE_CHARGES)
                          .map(chargeSelectionKey),
                  )
                }
              >
                {allSelected ? "Deseleccionar todos" : "Seleccionar todos"}
              </Button>
            ) : null}
          </div>

          {invoiceableCharges.length === 0 ? (
            <div className="flex flex-col items-center gap-1.5 rounded-xl bg-muted/40 px-4 py-6 text-center ring-1 ring-border/60">
              <ReceiptIcon className="size-5 text-muted-foreground" />
              <p className="text-sm font-medium">
                No hay cobros disponibles para facturar
              </p>
              <p className="max-w-sm text-xs text-muted-foreground">
                Todos los cobros de esta empresa ya están facturados o
                exonerados, o todavía no tiene cobros registrados.
              </p>
            </div>
          ) : (
            <div className="flex max-h-64 flex-col divide-y divide-border/70 overflow-y-auto rounded-xl border border-border/70 bg-background">
              {invoiceableCharges.map((charge) => {
                const key = chargeSelectionKey(charge);
                const checked = selectedSet.has(key);
                const disabled = !checked && atChargeLimit;
                const displayStatus = resolveChargeDisplayStatus(charge);
                const lineDescription = descriptions[key] ?? charge.description;
                return (
                  <div
                    key={key}
                    className={cn(
                      "flex flex-col gap-2 px-3.5 py-3 transition-colors",
                      checked
                        ? "bg-primary/[0.04]"
                        : disabled
                          ? "opacity-60"
                          : "hover:bg-muted/40",
                    )}
                  >
                    <label
                      className={cn(
                        "flex items-start gap-3",
                        disabled ? "cursor-not-allowed" : "cursor-pointer",
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={disabled}
                        onChange={() => toggleCharge(key)}
                        className="mt-0.5 size-4 shrink-0 rounded border-border accent-primary disabled:cursor-not-allowed"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-sm font-medium">
                            {charge.description}
                          </span>
                          <span className="shrink-0 text-sm font-semibold tabular-nums">
                            {formatCentsUsd(charge.amountCents)}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                          <span>{formatYearMonth(charge.month)}</span>
                          <Badge variant="secondary" className="h-5 px-2">
                            {CHARGE_KIND_LABEL[charge.kind]}
                          </Badge>
                          <PaymentStatusPill
                            status={displayStatus}
                            className="py-0.5 text-[11px]"
                          />
                        </div>
                      </div>
                    </label>

                    {checked ? (
                      <div className="pl-7">
                        <Input
                          aria-label={`Concepto en factura para ${charge.description}`}
                          maxLength={200}
                          placeholder="Concepto que figurará en la línea de la factura"
                          value={lineDescription}
                          onChange={(event) =>
                            setDescriptions((prev) => ({
                              ...prev,
                              [key]: event.target.value,
                            }))
                          }
                          className="h-8 text-xs"
                        />
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}

          {atChargeLimit ? (
            <p className="text-xs text-muted-foreground">
              Máximo {MAX_INVOICE_CHARGES} cobros por factura.
            </p>
          ) : null}
        </div>

        {/* Invoice fields */}
        <Field>
          <FieldLabel htmlFor="invoice-recipient">
            Nombre del cliente en factura
          </FieldLabel>
          <Input
            id="invoice-recipient"
            required
            maxLength={160}
            placeholder="Razón social o nombre comercial del cliente"
            value={recipientName}
            onChange={(event) => {
              setRecipientName(event.target.value);
              setError(null);
            }}
          />
        </Field>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="invoice-issue-date">
              Fecha de emisión
            </FieldLabel>
            <Input
              id="invoice-issue-date"
              type="date"
              required
              value={issueDate}
              onChange={(event) => {
                setIssueDate(event.target.value);
                setError(null);
              }}
            />
          </Field>

          <Field>
            <FieldLabel htmlFor="invoice-due-date">
              Fecha de vencimiento (opcional)
            </FieldLabel>
            <Input
              id="invoice-due-date"
              type="date"
              value={dueDate}
              onChange={(event) => {
                setDueDate(event.target.value);
                setDueDateTouched(true);
                setError(null);
              }}
            />
          </Field>
        </div>

        <Field>
          <FieldLabel htmlFor="invoice-notes">
            Notas en la factura (opcional)
          </FieldLabel>
          <Textarea
            id="invoice-notes"
            rows={2}
            maxLength={1000}
            placeholder="Observaciones adicionales visibles en el PDF de esta factura…"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
          />
        </Field>

        {/* Summary + issuer bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-muted/50 px-4 py-3 ring-1 ring-border/60">
          <div className="flex min-w-0 flex-col gap-0.5">
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              <Building2Icon className="size-3.5 shrink-0" />
              <span>
                Emisor:{" "}
                <strong className="font-medium text-foreground">
                  {issuerSettings?.issuerName || "LeadScope"}
                </strong>
              </span>
              {issuerSettings && issuerSettings.updatedAt === null ? (
                <span>· Sin personalizar</span>
              ) : null}
            </div>
            <Button
              type="button"
              variant="link"
              size="xs"
              className="h-auto w-fit px-0 text-xs"
              onClick={onOpenIssuerDialog}
            >
              {issuerSettings && issuerSettings.updatedAt === null
                ? "Configurar datos del emisor"
                : "Editar datos del emisor"}
            </Button>
          </div>
          <div className="text-right">
            <p className="text-xs text-muted-foreground">
              Total ({selectedCharges.length}{" "}
              {selectedCharges.length === 1 ? "concepto" : "conceptos"})
            </p>
            <p className="font-heading text-lg font-semibold tracking-tight tabular-nums">
              {formatCentsUsd(totalCents)}
            </p>
          </div>
        </div>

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
          disabled={createInvoice.isPending}
          onClick={() => onOpenChange(false)}
        >
          Cancelar
        </Button>
        <Button
          type="submit"
          form="create-invoice-form"
          disabled={createInvoice.isPending || selectedCharges.length === 0}
        >
          {createInvoice.isPending ? <Spinner /> : null}
          Emitir factura
        </Button>
      </DialogFooter>
    </>
  );
}

function CreateInvoiceDialogBody({
  companies,
  defaultCompanyId,
  defaultCompanyName,
  initialCharge,
  availableCharges,
  onOpenIssuerDialog,
  onOpenChange,
  onCreated,
}: {
  companies?: Array<{ id: string; name: string }>;
  defaultCompanyId?: string;
  defaultCompanyName?: string;
  initialCharge?: ClientChargeDto | null;
  availableCharges?: ClientChargeDto[];
  onOpenIssuerDialog: () => void;
  onOpenChange: (open: boolean) => void;
  onCreated?: (invoice: ClientInvoiceDto) => void;
}) {
  const lockedCompany = Boolean(defaultCompanyId);
  const [selectedCompanyId, setSelectedCompanyId] = useState(
    initialCharge?.companyId ?? defaultCompanyId ?? companies?.[0]?.id ?? "",
  );
  const [openedAt, setOpenedAt] = useState(() => Date.now());

  const usePreloadedCharges = Boolean(
    availableCharges && selectedCompanyId === defaultCompanyId,
  );
  const companyDetailQuery = useAdminCompanyDetail(
    selectedCompanyId,
    Boolean(selectedCompanyId) && !usePreloadedCharges,
  );
  const billingSettingsQuery = useAdminBillingSettings(true);

  const companyItems = useMemo(
    () =>
      (companies ?? []).map((item) => ({ value: item.id, label: item.name })),
    [companies],
  );

  const resolvedCompanyName =
    companyDetailQuery.data?.company.name ??
    (selectedCompanyId === defaultCompanyId ? defaultCompanyName : undefined) ??
    companies?.find((item) => item.id === selectedCompanyId)?.name ??
    initialCharge?.companyName ??
    "";

  const mergedCharges = useMemo(() => {
    const base = usePreloadedCharges
      ? (availableCharges ?? [])
      : (companyDetailQuery.data?.charges ?? []);
    if (initialCharge && initialCharge.companyId === selectedCompanyId) {
      const initialKey = chargeSelectionKey(initialCharge);
      if (!base.some((item) => chargeSelectionKey(item) === initialKey)) {
        return [initialCharge, ...base];
      }
    }
    return base;
  }, [
    usePreloadedCharges,
    availableCharges,
    companyDetailQuery.data?.charges,
    initialCharge,
    selectedCompanyId,
  ]);

  const waitingForFreshCharges =
    !usePreloadedCharges &&
    Boolean(selectedCompanyId) &&
    (companyDetailQuery.isPending ||
      (openedAt > 0 &&
        companyDetailQuery.isFetching &&
        companyDetailQuery.isStale &&
        companyDetailQuery.dataUpdatedAt < openedAt));

  if (!waitingForFreshCharges && openedAt !== 0) {
    setOpenedAt(0);
  }

  const formKey = `${selectedCompanyId}:${
    initialCharge && initialCharge.companyId === selectedCompanyId
      ? chargeSelectionKey(initialCharge)
      : "all"
  }`;

  return (
    <>
      {!lockedCompany && companyItems.length > 0 ? (
        <Field>
          <FieldLabel htmlFor="invoice-company">Empresa</FieldLabel>
          <Select
            items={companyItems}
            value={selectedCompanyId}
            onValueChange={(value) => {
              if (!value || value === selectedCompanyId) return;
              setSelectedCompanyId(value);
              setOpenedAt(Date.now());
            }}
          >
            <SelectTrigger id="invoice-company" className="w-full">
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

      {!selectedCompanyId ? (
        <p className="py-4 text-sm text-muted-foreground">
          Selecciona una empresa para ver sus cobros disponibles.
        </p>
      ) : waitingForFreshCharges ? (
        <div className="flex flex-col gap-3 py-2">
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-10 w-full" />
          <div className="grid grid-cols-2 gap-3">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
          <Skeleton className="h-16 w-full rounded-xl" />
        </div>
      ) : companyDetailQuery.isError && !usePreloadedCharges ? (
        <>
          <Alert variant="destructive">
            <AlertTitle>No se pudieron cargar los cobros</AlertTitle>
            <AlertDescription>
              {companyDetailQuery.error.message}
            </AlertDescription>
          </Alert>
          <DialogFooter>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Cerrar
            </Button>
          </DialogFooter>
        </>
      ) : (
        <CreateInvoiceCompanyForm
          key={formKey}
          companyId={selectedCompanyId}
          companyName={resolvedCompanyName}
          charges={mergedCharges}
          initialCharge={
            initialCharge && initialCharge.companyId === selectedCompanyId
              ? initialCharge
              : null
          }
          issuerSettings={billingSettingsQuery.data?.settings ?? null}
          onOpenIssuerDialog={onOpenIssuerDialog}
          onOpenChange={onOpenChange}
          onCreated={onCreated}
        />
      )}
    </>
  );
}

export function CreateInvoiceDialog({
  open,
  onOpenChange,
  companies,
  defaultCompanyId,
  defaultCompanyName,
  initialCharge,
  availableCharges,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  companies?: Array<{ id: string; name: string }>;
  defaultCompanyId?: string;
  defaultCompanyName?: string;
  initialCharge?: ClientChargeDto | null;
  availableCharges?: ClientChargeDto[];
  onCreated?: (invoice: ClientInvoiceDto) => void;
}) {
  const [issuerDialogOpen, setIssuerDialogOpen] = useState(false);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) setIssuerDialogOpen(false);
    onOpenChange(nextOpen);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem-var(--safe-top)-var(--safe-bottom))] flex-col gap-4 overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Nueva factura</DialogTitle>
          <DialogDescription>
            Elige uno o varios cobros de la misma empresa para generar una
            factura comercial en PDF.
          </DialogDescription>
        </DialogHeader>

        {open ? (
          <CreateInvoiceDialogBody
            companies={companies}
            defaultCompanyId={defaultCompanyId}
            defaultCompanyName={defaultCompanyName}
            initialCharge={initialCharge}
            availableCharges={availableCharges}
            onOpenIssuerDialog={() => setIssuerDialogOpen(true)}
            onOpenChange={handleOpenChange}
            onCreated={onCreated}
          />
        ) : null}

        <BillingIssuerDialog
          open={issuerDialogOpen}
          onOpenChange={setIssuerDialogOpen}
        />
      </DialogContent>
    </Dialog>
  );
}
