"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Building2Icon,
  CheckIcon,
  CircleAlertIcon,
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  FileTextIcon,
  MailIcon,
  PhoneIcon,
  ReceiptTextIcon,
} from "lucide-react";
import { cn } from "cn";
import {
  BillingStatusPill,
  CHARGE_KIND_LABEL,
  PaymentStatusPill,
} from "@/components/admin/billing-helpers";
import {
  formatInvoiceDate,
  toInvoiceMediaPreview,
  useDownloadInvoicePdf,
} from "@/components/admin/invoice-helpers";
import {
  MediaPreviewDialog,
  type MediaPreviewItem,
} from "@/components/knowledge/file-preview-dialog";
import { Notice, Panel, Section } from "@/components/panel";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDate, formatNumber } from "@/lib/format";
import { formatCentsUsd, formatYearMonth } from "@/lib/kapso-plans";
import { useClientBilling, useMe } from "@/lib/queries";
import type {
  ClientBillingChargeDto,
  ClientBillingInvoiceDto,
  ClientBillingOverview,
} from "@/lib/types";

const CLIENT_INVOICES_BASE_PATH = "/internal/billing/invoices";

type ChargeFilter = "all" | "pending" | "paid";

function isPendingCharge(charge: ClientBillingChargeDto): boolean {
  return (
    charge.effectiveStatus === "pending" || charge.effectiveStatus === "overdue"
  );
}

function chargeDateParts(charge: ClientBillingChargeDto): {
  primary: string;
  secondary: string | null;
} {
  if (charge.paidAt) {
    return {
      primary: `Pagado el ${formatDate(charge.paidAt)}`,
      secondary: charge.paymentMethod || null,
    };
  }
  if (charge.effectiveStatus === "paid") {
    return {
      primary: charge.paymentMethod || "—",
      secondary: null,
    };
  }
  if (charge.dueDate) {
    return {
      primary: `Vence ${formatInvoiceDate(charge.dueDate)}`,
      secondary: null,
    };
  }
  return { primary: "—", secondary: null };
}

function chargeDateLabel(charge: ClientBillingChargeDto): string {
  const { primary, secondary } = chargeDateParts(charge);
  return secondary ? `${primary} · ${secondary}` : primary;
}

function planCaption(plan: ClientBillingOverview["plan"]): string {
  if (!plan.configured) return "Sin abono recurrente activo";
  if (plan.status === "trial") {
    return plan.billingStartMonth
      ? `Período de prueba · Inicio ${formatYearMonth(plan.billingStartMonth)}`
      : "Período de prueba";
  }
  if (plan.status === "paused") return "Facturación pausada temporalmente";
  if (plan.status === "cancelled") return "Suscripción cancelada";
  if (plan.monthlyFeeCents <= 0) return "Sin abono recurrente activo";
  return `Vence el día ${plan.billingDay} de cada mes${
    plan.billingStartMonth
      ? ` · Desde ${formatYearMonth(plan.billingStartMonth)}`
      : ""
  }`;
}

function chargeKindSubtitle(charge: ClientBillingChargeDto): string | null {
  const label = CHARGE_KIND_LABEL[charge.kind];
  return charge.description.trim().toLowerCase() === label.toLowerCase()
    ? null
    : label;
}

function conceptsSummary(invoice: ClientBillingInvoiceDto): {
  primary: string;
  extraCount: number;
} {
  const first = invoice.items[0]?.description ?? "Sin conceptos";
  const extraCount = Math.max(0, invoice.items.length - 1);
  return { primary: first, extraCount };
}

export function ClientBillingSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-3 @3xl/content:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className="h-28 rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-64 rounded-xl" />
      <Skeleton className="h-52 rounded-xl" />
    </div>
  );
}

export function ClientBillingSection() {
  const me = useMe();
  const hasCompany = Boolean(me.data?.company);
  const billing = useClientBilling(hasCompany);

  return (
    <Section
      title="Facturación"
      description="Consulta tu abono mensual, el estado de tus pagos y descarga tus facturas."
    >
      {me.isPending || !hasCompany || (billing.isPending && !billing.data) ? (
        <ClientBillingSkeleton />
      ) : !billing.data && billing.isError ? (
        <Alert variant="destructive">
          <AlertTitle>No se pudo cargar la facturación</AlertTitle>
          <AlertDescription>{billing.error.message}</AlertDescription>
        </Alert>
      ) : billing.data ? (
        <>
          {billing.isError ? (
            <Alert variant="destructive">
              <AlertTitle>No se pudo actualizar la facturación</AlertTitle>
              <AlertDescription>{billing.error.message}</AlertDescription>
            </Alert>
          ) : null}
          <ClientBillingView data={billing.data} />
        </>
      ) : (
        <ClientBillingSkeleton />
      )}
    </Section>
  );
}

export function ClientBillingView({ data }: { data: ClientBillingOverview }) {
  const { company, plan, summary, paymentInfo, charges, invoices } = data;

  const [chargeFilter, setChargeFilter] = useState<ChargeFilter>("all");
  const [previewInvoice, setPreviewInvoice] = useState<MediaPreviewItem | null>(
    null,
  );
  const [copiedPayment, setCopiedPayment] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { downloadingId, downloadInvoicePdf } = useDownloadInvoicePdf(
    CLIENT_INVOICES_BASE_PATH,
  );

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const invoicesById = useMemo(
    () => new Map(invoices.map((invoice) => [invoice.id, invoice])),
    [invoices],
  );

  const latestInvoice = invoices[0] ?? null;

  const pendingChargesCount = useMemo(
    () => charges.filter(isPendingCharge).length,
    [charges],
  );

  const paidChargesCount = useMemo(
    () => charges.filter((charge) => charge.effectiveStatus === "paid").length,
    [charges],
  );

  const filteredCharges = useMemo(() => {
    if (chargeFilter === "pending") return charges.filter(isPendingCharge);
    if (chargeFilter === "paid") {
      return charges.filter((charge) => charge.effectiveStatus === "paid");
    }
    return charges;
  }, [charges, chargeFilter]);

  const openInvoicePreview = (invoice: {
    id: string;
    number: string;
    recipientName?: string;
    updatedAt?: string;
  }) => {
    setPreviewInvoice(
      toInvoiceMediaPreview(
        {
          id: invoice.id,
          number: invoice.number,
          companyName: company.name,
          recipientName: invoice.recipientName,
          updatedAt: invoice.updatedAt,
        },
        CLIENT_INVOICES_BASE_PATH,
      ),
    );
  };

  const openChargeInvoicePreview = (ref: { id: string; number: string }) => {
    const full = invoicesById.get(ref.id);
    if (full) {
      openInvoicePreview(full);
      return;
    }
    openInvoicePreview(ref);
  };

  const handleCopyPaymentDetails = async () => {
    const details = paymentInfo?.paymentDetails?.trim();
    if (!details) return;
    try {
      await navigator.clipboard.writeText(details);
      setCopiedPayment(true);
      toast.success("Datos de pago copiados.");
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedPayment(false), 2000);
    } catch {
      toast.error("No se pudieron copiar los datos de pago.");
    }
  };

  const scrollToPaymentInfo = () => {
    document
      .getElementById("datos-de-pago")
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  if (!plan.configured && charges.length === 0 && invoices.length === 0) {
    return (
      <Panel>
        <Empty className="border-0">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ReceiptTextIcon />
            </EmptyMedia>
            <EmptyTitle>Sin acuerdo de facturación configurado</EmptyTitle>
            <EmptyDescription>
              Cuando se configure tu abono mensual o se registren cobros, aquí
              podrás consultar tu plan, el historial de pagos y descargar tus
              facturas.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </Panel>
    );
  }

  const paymentDetailsText = paymentInfo?.paymentDetails?.trim() || null;

  const filterOptions: Array<{
    value: ChargeFilter;
    label: string;
    count: number;
  }> = [
    { value: "all", label: "Todos", count: charges.length },
    { value: "pending", label: "Pendientes", count: pendingChargesCount },
    { value: "paid", label: "Pagados", count: paidChargesCount },
  ];

  const balanceValueClass =
    summary.overdueCount > 0
      ? "text-destructive"
      : summary.pendingCents === 0
        ? "text-status-ok"
        : "text-primary";

  return (
    <>
      <div className="flex flex-col gap-6">
        {summary.overdueCount > 0 ? (
          <Notice
            tone="error"
            icon={<CircleAlertIcon />}
            title={
              summary.overdueCount === 1
                ? "Tienes 1 cobro vencido"
                : `Tienes ${formatNumber(summary.overdueCount)} cobros vencidos`
            }
            action={
              paymentDetailsText ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={scrollToPaymentInfo}
                >
                  Ver datos de pago
                </Button>
              ) : undefined
            }
          >
            Saldo vencido:{" "}
            <span className="font-medium text-foreground tabular-nums">
              {formatCentsUsd(summary.overdueCents)}
            </span>
            .{" "}
            {paymentDetailsText
              ? "Consulta los datos de pago abajo para regularizarlo."
              : "Si ya realizaste el pago, contáctanos para actualizar el estado."}
          </Notice>
        ) : null}

        <div className="grid grid-cols-2 gap-3 @3xl/content:grid-cols-4">
          <div className="flex min-w-0 flex-col gap-1 rounded-xl bg-card px-4 py-4 ring-1 ring-border/60 dark:ring-0">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <p className="text-[13px] leading-snug text-muted-foreground">
                Abono mensual
              </p>
              {plan.configured ? (
                <BillingStatusPill status={plan.status} />
              ) : null}
            </div>
            <p className="font-heading text-xl font-semibold tracking-tight tabular-nums sm:text-2xl">
              {plan.configured && plan.monthlyFeeCents > 0
                ? formatCentsUsd(plan.monthlyFeeCents)
                : "Sin abono"}
            </p>
            <p className="text-xs leading-snug text-pretty text-muted-foreground">
              {planCaption(plan)}
            </p>
            {plan.anthropicPaidByPlatform ? (
              <p className="text-xs leading-snug text-pretty text-muted-foreground">
                Incluye refacturación mensual de Anthropic
              </p>
            ) : null}
          </div>

          <div className="flex min-w-0 flex-col gap-1 rounded-xl bg-card px-4 py-4 ring-1 ring-border/60 dark:ring-0">
            <p className="text-[13px] leading-snug text-muted-foreground">
              Saldo pendiente
            </p>
            <p
              className={cn(
                "font-heading text-xl font-semibold tracking-tight tabular-nums sm:text-2xl",
                balanceValueClass,
              )}
            >
              {formatCentsUsd(summary.pendingCents)}
            </p>
            {summary.pendingCents === 0 ? (
              <p className="text-xs leading-snug font-medium text-status-ok">
                Al día
              </p>
            ) : summary.overdueCount > 0 ? (
              <p className="text-xs leading-snug text-pretty text-destructive tabular-nums">
                {formatNumber(summary.overdueCount)}{" "}
                {summary.overdueCount === 1 ? "vencido" : "vencidos"} ·{" "}
                {formatCentsUsd(summary.overdueCents)}
              </p>
            ) : (
              <p className="text-xs leading-snug text-pretty text-muted-foreground">
                {summary.nextDueDate
                  ? `Vence ${formatInvoiceDate(summary.nextDueDate)}`
                  : `${formatNumber(summary.pendingCount)} ${
                      summary.pendingCount === 1
                        ? "cobro pendiente"
                        : "cobros pendientes"
                    }`}
              </p>
            )}
          </div>

          <div className="flex min-w-0 flex-col gap-1 rounded-xl bg-card px-4 py-4 ring-1 ring-border/60 dark:ring-0">
            <p className="text-[13px] leading-snug text-muted-foreground">
              Total pagado
            </p>
            <p className="font-heading text-xl font-semibold tracking-tight tabular-nums sm:text-2xl">
              {formatCentsUsd(summary.paidCents)}
            </p>
            <p className="text-xs leading-snug text-pretty text-muted-foreground">
              {formatNumber(summary.paidCount)}{" "}
              {summary.paidCount === 1 ? "cobro pagado" : "cobros pagados"}
            </p>
          </div>

          <div className="flex min-w-0 flex-col gap-1 rounded-xl bg-card px-4 py-4 ring-1 ring-border/60 dark:ring-0">
            <p className="text-[13px] leading-snug text-muted-foreground">
              Facturas emitidas
            </p>
            <p className="font-heading text-xl font-semibold tracking-tight tabular-nums sm:text-2xl">
              {formatNumber(summary.issuedInvoicesCount)}
            </p>
            <p className="text-xs leading-snug text-pretty text-muted-foreground">
              {latestInvoice
                ? `${latestInvoice.number} · ${formatInvoiceDate(latestInvoice.issueDate)}`
                : "Sin facturas emitidas todavía"}
            </p>
          </div>
        </div>

        <Panel
          title="Historial de cobros"
          description="Abonos mensuales y cargos asociados a tu empresa."
          actions={
            charges.length > 0 ? (
              <div
                role="group"
                aria-label="Filtrar cobros por estado"
                className="flex flex-wrap items-center gap-1"
              >
                {filterOptions.map((option) => {
                  const active = chargeFilter === option.value;
                  return (
                    <Button
                      key={option.value}
                      type="button"
                      size="xs"
                      variant={active ? "secondary" : "ghost"}
                      aria-pressed={active}
                      onClick={() => setChargeFilter(option.value)}
                    >
                      <span>{option.label}</span>
                      <span
                        className={cn(
                          "tabular-nums",
                          active
                            ? "text-foreground/70"
                            : "text-muted-foreground",
                        )}
                      >
                        {option.count}
                      </span>
                    </Button>
                  );
                })}
              </div>
            ) : undefined
          }
        >
          {charges.length === 0 ? (
            <p className="px-5 py-8 text-center text-sm text-muted-foreground">
              Todavía no hay cobros registrados para tu empresa.
            </p>
          ) : filteredCharges.length === 0 ? (
            <p className="px-5 py-8 text-center text-sm text-muted-foreground">
              {chargeFilter === "pending"
                ? "No tienes cobros pendientes."
                : "Todavía no hay cobros pagados registrados."}
            </p>
          ) : (
            <div>
              <ul className="divide-y divide-border/70 @2xl/content:hidden">
                {filteredCharges.map((charge, index) => {
                  const isWaived = charge.effectiveStatus === "waived";
                  const dateText = chargeDateLabel(charge);
                  const kindSubtitle = chargeKindSubtitle(charge);
                  return (
                    <li
                      key={
                        charge.id ?? `${charge.month}-${charge.kind}-${index}`
                      }
                      className="flex flex-col gap-2.5 px-4 py-3.5"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-medium">
                            {charge.description}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {formatYearMonth(charge.month)}
                            {kindSubtitle ? ` · ${kindSubtitle}` : ""}
                          </p>
                        </div>
                        <span
                          className={cn(
                            "shrink-0 text-sm font-semibold tabular-nums",
                            isWaived && "text-muted-foreground line-through",
                          )}
                        >
                          {formatCentsUsd(charge.amountCents)}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <PaymentStatusPill status={charge.effectiveStatus} />
                          {dateText !== "—" ? (
                            <span className="text-xs text-muted-foreground">
                              {dateText}
                            </span>
                          ) : null}
                        </div>
                        {charge.invoice ? (
                          <Button
                            type="button"
                            size="xs"
                            variant="secondary"
                            className="font-mono"
                            aria-label={`Ver factura ${charge.invoice.number}`}
                            onClick={() =>
                              openChargeInvoicePreview(charge.invoice!)
                            }
                          >
                            <FileTextIcon />
                            {charge.invoice.number}
                          </Button>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>

              <div className="hidden @2xl/content:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Concepto</TableHead>
                      <TableHead>Estado</TableHead>
                      <TableHead>Pago / Vencimiento</TableHead>
                      <TableHead className="text-right">Importe</TableHead>
                      <TableHead className="text-right">Factura</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredCharges.map((charge, index) => {
                      const isWaived = charge.effectiveStatus === "waived";
                      const kindSubtitle = chargeKindSubtitle(charge);
                      const dateParts = chargeDateParts(charge);
                      return (
                        <TableRow
                          key={
                            charge.id ??
                            `${charge.month}-${charge.kind}-${index}`
                          }
                        >
                          <TableCell className="whitespace-normal">
                            <span className="block font-medium">
                              {charge.description}
                            </span>
                            <span className="block text-xs text-muted-foreground">
                              {formatYearMonth(charge.month)}
                              {kindSubtitle ? ` · ${kindSubtitle}` : ""}
                            </span>
                          </TableCell>
                          <TableCell>
                            <PaymentStatusPill
                              status={charge.effectiveStatus}
                            />
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            <span className="block text-foreground/85">
                              {dateParts.primary}
                            </span>
                            {dateParts.secondary ? (
                              <span className="block">
                                {dateParts.secondary}
                              </span>
                            ) : null}
                          </TableCell>
                          <TableCell
                            className={cn(
                              "text-right font-medium tabular-nums",
                              isWaived && "text-muted-foreground line-through",
                            )}
                          >
                            {formatCentsUsd(charge.amountCents)}
                          </TableCell>
                          <TableCell className="text-right">
                            {charge.invoice ? (
                              <Button
                                type="button"
                                size="xs"
                                variant="secondary"
                                className="font-mono"
                                title={`Ver factura ${charge.invoice.number}`}
                                onClick={() =>
                                  openChargeInvoicePreview(charge.invoice!)
                                }
                              >
                                <FileTextIcon />
                                {charge.invoice.number}
                              </Button>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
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

        {invoices.length > 0 || plan.configured ? (
          <Panel
            title="Facturas"
            description="Facturas comerciales emitidas en PDF."
          >
            {invoices.length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-muted-foreground">
                Todavía no hay facturas emitidas para tu empresa.
              </p>
            ) : (
              <div>
                <ul className="divide-y divide-border/70 @2xl/content:hidden">
                  {invoices.map((invoice) => {
                    const { primary, extraCount } = conceptsSummary(invoice);
                    const isDownloading = downloadingId === invoice.id;
                    return (
                      <li
                        key={invoice.id}
                        className="flex flex-col gap-2.5 px-4 py-3.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={() => openInvoicePreview(invoice)}
                              className="font-mono text-sm font-medium text-primary hover:underline"
                            >
                              {invoice.number}
                            </button>
                            <p className="text-xs text-muted-foreground">
                              {primary}
                              {extraCount > 0 ? ` +${extraCount} más` : ""}
                            </p>
                          </div>
                          <span className="shrink-0 text-sm font-semibold tabular-nums">
                            {formatCentsUsd(invoice.totalCents)}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs text-muted-foreground">
                            {formatInvoiceDate(invoice.issueDate)}
                            {invoice.dueDate
                              ? ` · Vence ${formatInvoiceDate(invoice.dueDate)}`
                              : ""}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => openInvoicePreview(invoice)}
                            >
                              <EyeIcon />
                              Ver PDF
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={isDownloading}
                              aria-label={`Descargar PDF de ${invoice.number}`}
                              onClick={() => void downloadInvoicePdf(invoice)}
                            >
                              {isDownloading ? <Spinner /> : <DownloadIcon />}
                              Descargar PDF
                            </Button>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>

                <div className="hidden @2xl/content:block">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Número</TableHead>
                        <TableHead>Emisión</TableHead>
                        <TableHead>Conceptos</TableHead>
                        <TableHead className="text-right">Total</TableHead>
                        <TableHead className="text-right">Acciones</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {invoices.map((invoice) => {
                        const { primary, extraCount } =
                          conceptsSummary(invoice);
                        const isDownloading = downloadingId === invoice.id;
                        return (
                          <TableRow key={invoice.id}>
                            <TableCell className="whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => openInvoicePreview(invoice)}
                                className="font-mono font-medium text-primary hover:underline"
                              >
                                {invoice.number}
                              </button>
                            </TableCell>
                            <TableCell className="text-xs whitespace-nowrap text-muted-foreground">
                              <span className="block text-sm text-foreground">
                                {formatInvoiceDate(invoice.issueDate)}
                              </span>
                              {invoice.dueDate ? (
                                <span className="block">
                                  Vence {formatInvoiceDate(invoice.dueDate)}
                                </span>
                              ) : null}
                            </TableCell>
                            <TableCell className="whitespace-normal">
                              <span className="block font-medium">
                                {primary}
                                {extraCount > 0 ? (
                                  <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                                    +{extraCount} más
                                  </span>
                                ) : null}
                              </span>
                            </TableCell>
                            <TableCell className="text-right font-medium tabular-nums">
                              {formatCentsUsd(invoice.totalCents)}
                            </TableCell>
                            <TableCell className="text-right">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="outline"
                                  onClick={() => openInvoicePreview(invoice)}
                                >
                                  <EyeIcon />
                                  Ver PDF
                                </Button>
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="ghost"
                                  disabled={isDownloading}
                                  onClick={() =>
                                    void downloadInvoicePdf(invoice)
                                  }
                                >
                                  {isDownloading ? (
                                    <Spinner />
                                  ) : (
                                    <DownloadIcon />
                                  )}
                                  Descargar PDF
                                </Button>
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
        ) : null}

        {paymentInfo ? (
          <Panel
            id="datos-de-pago"
            className="scroll-mt-4"
            title="Datos de pago"
            description="Información para realizar tus pagos y consultas de facturación."
            actions={
              paymentDetailsText ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handleCopyPaymentDetails()}
                >
                  {copiedPayment ? <CheckIcon /> : <CopyIcon />}
                  {copiedPayment ? "Copiado" : "Copiar datos"}
                </Button>
              ) : undefined
            }
          >
            <div className="flex flex-col gap-4 px-5 py-4">
              {paymentDetailsText ? (
                <div className="rounded-lg bg-muted/50 px-4 py-3.5 text-sm leading-relaxed whitespace-pre-line text-foreground ring-1 ring-border/50">
                  {paymentDetailsText}
                </div>
              ) : null}

              <dl className="flex flex-wrap items-center gap-x-6 gap-y-2.5 text-sm">
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Building2Icon aria-hidden className="size-4 shrink-0" />
                  <dt className="sr-only">Emisor</dt>
                  <dd className="font-medium text-foreground">
                    {paymentInfo.issuerName}
                  </dd>
                </div>
                {paymentInfo.issuerEmail ? (
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <MailIcon aria-hidden className="size-4 shrink-0" />
                    <dt className="sr-only">Correo electrónico</dt>
                    <dd>
                      <a
                        href={`mailto:${paymentInfo.issuerEmail}`}
                        className="text-primary hover:underline"
                      >
                        {paymentInfo.issuerEmail}
                      </a>
                    </dd>
                  </div>
                ) : null}
                {paymentInfo.issuerPhone ? (
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <PhoneIcon aria-hidden className="size-4 shrink-0" />
                    <dt className="sr-only">Teléfono</dt>
                    <dd>
                      <a
                        href={`tel:${paymentInfo.issuerPhone.replace(/\s+/g, "")}`}
                        className="text-primary hover:underline"
                      >
                        {paymentInfo.issuerPhone}
                      </a>
                    </dd>
                  </div>
                ) : null}
              </dl>
            </div>
          </Panel>
        ) : null}
      </div>

      <MediaPreviewDialog
        item={previewInvoice}
        onClose={() => setPreviewInvoice(null)}
      />
    </>
  );
}
