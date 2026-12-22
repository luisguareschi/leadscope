"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { toast } from "sonner";
import {
  Building2Icon,
  CheckCircle2Icon,
  FileTextIcon,
  PencilIcon,
  PlusIcon,
  ReceiptIcon,
  Trash2Icon,
  WalletIcon,
} from "lucide-react";
import { cn } from "cn";
import { AdminGuard } from "@/components/admin/admin-guard";
import {
  CHARGE_KIND_LABEL,
  ClientChargeDialog,
  COST_CATEGORY_LABEL,
  COST_FREQUENCY_LABEL,
  isPersistedCharge,
  PaymentStatusPill,
  resolveChargeDisplayStatus,
} from "@/components/admin/billing-helpers";
import { BillingIssuerDialog } from "@/components/admin/billing-issuer-dialog";
import { CreateInvoiceDialog } from "@/components/admin/create-invoice-dialog";
import { FinanceHistoryChart } from "@/components/admin/finance-history-chart";
import {
  isChargeInvoiceable,
  toInvoiceMediaPreview,
} from "@/components/admin/invoice-helpers";
import { InvoicesPanel } from "@/components/admin/invoices-panel";
import { MonthPicker } from "@/components/admin/month-picker";
import { PlatformCostDialog } from "@/components/admin/platform-cost-dialog";
import {
  MediaPreviewDialog,
  type MediaPreviewItem,
} from "@/components/knowledge/file-preview-dialog";
import { Notice, Panel } from "@/components/panel";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatDate } from "@/lib/format";
import {
  currentYearMonth,
  formatCentsUsd,
  formatYearMonth,
  isValidYearMonth,
} from "@/lib/kapso-plans";
import { formatCount } from "@/lib/metrics-format";
import {
  useAdminBilling,
  useAdminBillingSettings,
  useAdminCosts,
  useAdminInvoices,
  useCompanies,
  useDeleteClientCharge,
  useDeletePlatformCost,
  useMarkCompanyPaid,
  useMe,
  useUpdateClientCharge,
} from "@/lib/queries";
import type { ClientChargeDto, PlatformCostDto } from "@/lib/types";

type FinanceTab = "billing" | "invoices" | "costs";
type InvoiceStatusFilter = "all" | "issued" | "voided";

const INVOICE_FILTER_OPTIONS: Array<{
  value: InvoiceStatusFilter;
  label: string;
}> = [
  { value: "all", label: "Todas" },
  { value: "issued", label: "Emitidas" },
  { value: "voided", label: "Anuladas" },
];

function costMonthlyCents(cost: PlatformCostDto): number {
  if (cost.monthlyEquivalentCents != null) return cost.monthlyEquivalentCents;
  if (cost.frequency === "yearly") return Math.round(cost.amountCents / 12);
  return cost.amountCents;
}

function FinanceSkeleton() {
  return (
    <div className="flex flex-col gap-5 px-4 lg:px-6">
      <Skeleton className="h-10 w-64" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {Array.from({ length: 5 }, (_, index) => (
          <Skeleton key={index} className="h-24 rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-80 rounded-xl" />
      <Skeleton className="h-64 rounded-xl" />
    </div>
  );
}

function FinanceContent() {
  const me = useMe();
  const isAdmin = me.data?.platformAdmin === true;
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  const rawMonth = params.get("month");
  const month = isValidYearMonth(rawMonth) ? rawMonth : currentYearMonth();
  const rawTab = params.get("tab");
  const activeTab: FinanceTab =
    rawTab === "costs"
      ? "costs"
      : rawTab === "invoices"
        ? "invoices"
        : "billing";

  const [invoiceStatusFilter, setInvoiceStatusFilter] =
    useState<InvoiceStatusFilter>("all");

  const billingQuery = useAdminBilling(month, isAdmin);
  const costsQuery = useAdminCosts(month, isAdmin);
  const companiesQuery = useCompanies(isAdmin, "all");
  const invoicesQuery = useAdminInvoices(
    { status: invoiceStatusFilter },
    isAdmin && activeTab === "invoices",
  );
  const billingSettingsQuery = useAdminBillingSettings(
    isAdmin && activeTab === "invoices",
  );

  const markCompanyPaid = useMarkCompanyPaid();
  const updateCharge = useUpdateClientCharge();
  const deleteCharge = useDeleteClientCharge();
  const deleteCost = useDeletePlatformCost();

  const [creatingCharge, setCreatingCharge] = useState(false);
  const [editingCharge, setEditingCharge] = useState<ClientChargeDto | null>(
    null,
  );
  const [deletingCharge, setDeletingCharge] = useState<ClientChargeDto | null>(
    null,
  );

  const [creatingCost, setCreatingCost] = useState(false);
  const [editingCost, setEditingCost] = useState<PlatformCostDto | null>(null);
  const [deletingCost, setDeletingCost] = useState<PlatformCostDto | null>(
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

  const updateParams = (updates: { month?: string; tab?: FinanceTab }) => {
    const next = new URLSearchParams(params);
    if (updates.month !== undefined) {
      if (updates.month === currentYearMonth()) next.delete("month");
      else next.set("month", updates.month);
    }
    if (updates.tab !== undefined) {
      if (updates.tab === "billing") next.delete("tab");
      else next.set("tab", updates.tab);
    }
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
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
        companyId: charge.companyId,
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

  if (
    (billingQuery.isPending && !billingQuery.data) ||
    (costsQuery.isPending && !costsQuery.data)
  ) {
    return <FinanceSkeleton />;
  }

  const billing = billingQuery.data;
  const costs = costsQuery.data;
  const companies = (companiesQuery.data?.companies ?? []).map((c) => ({
    id: c.id,
    name: c.name,
  }));

  const collectedCents = billing?.summary.collectedCents ?? 0;
  const totalCostsCents = costs?.summary.totalCostsCents ?? 0;
  const netMarginCents = collectedCents - totalCostsCents;

  const tiles = [
    {
      label: "MRR contratado",
      value: formatCentsUsd(billing?.summary.mrrCents ?? 0),
      caption: `Facturado este mes: ${formatCentsUsd(billing?.summary.billedCents ?? 0)}`,
      valueClass: undefined,
    },
    {
      label: "Cobrado del mes",
      value: formatCentsUsd(collectedCents),
      caption: `${billing?.summary.paidCount ?? 0} ${billing?.summary.paidCount === 1 ? "cobro pagado" : "cobros pagados"}`,
      valueClass: "text-status-ok",
    },
    {
      label: "Pendiente / Vencido",
      value: formatCentsUsd(billing?.summary.pendingCents ?? 0),
      caption:
        (billing?.summary.overdueCount ?? 0) > 0
          ? `${billing?.summary.overdueCount} ${billing?.summary.overdueCount === 1 ? "vencido" : "vencidos"} (${formatCentsUsd(billing?.summary.overdueCents ?? 0)})`
          : `${billing?.summary.pendingCount ?? 0} ${billing?.summary.pendingCount === 1 ? "pendiente sin vencer" : "pendientes sin vencer"}`,
      valueClass:
        (billing?.summary.overdueCount ?? 0) > 0
          ? "text-destructive"
          : undefined,
    },
    {
      label: "Costos del mes",
      value: formatCentsUsd(totalCostsCents),
      caption: `Fijos: ${formatCentsUsd(costs?.summary.fixedCostsCents ?? 0)} · Anthropic: ${formatCentsUsd(costs?.summary.absorbedAnthropicCents ?? 0)}`,
      valueClass: undefined,
    },
    {
      label: "Margen neto",
      value: formatCentsUsd(netMarginCents),
      caption:
        netMarginCents >= 0
          ? "Cobrado menos costos totales"
          : "Costos por encima de lo cobrado",
      valueClass: netMarginCents < 0 ? "text-destructive" : "text-status-ok",
    },
  ];

  const charges = billing?.charges ?? [];
  const activeCosts = costs?.activeCosts ?? [];
  const absorbedAnthropic = costs?.absorbedAnthropic ?? [];

  return (
    <div className="@container/content flex flex-col gap-6 px-4 lg:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <MonthPicker
          month={month}
          onChange={(next) => updateParams({ month: next })}
        />
      </div>

      {billingQuery.isError ? (
        <Alert variant="destructive">
          <AlertTitle>No se pudieron cargar los cobros</AlertTitle>
          <AlertDescription>{billingQuery.error.message}</AlertDescription>
        </Alert>
      ) : null}
      {costsQuery.isError ? (
        <Alert variant="destructive">
          <AlertTitle>No se pudieron cargar los costos</AlertTitle>
          <AlertDescription>{costsQuery.error.message}</AlertDescription>
        </Alert>
      ) : null}

      {/* 5 KPI tiles */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {tiles.map((tile) => (
          <div
            key={tile.label}
            className="flex min-w-0 flex-col gap-1 rounded-xl bg-card px-4 py-4 ring-1 ring-border/60 first:col-span-2 md:first:col-span-1 dark:ring-0"
          >
            <p className="text-[13px] leading-snug text-muted-foreground">
              {tile.label}
            </p>
            <p
              className={cn(
                "font-heading text-2xl font-semibold tracking-tight tabular-nums",
                tile.valueClass,
              )}
            >
              {tile.value}
            </p>
            <p className="text-xs leading-snug text-pretty text-muted-foreground">
              {tile.caption}
            </p>
          </div>
        ))}
      </div>

      {billing ? (
        <FinanceHistoryChart history={billing.monthlyHistory} />
      ) : null}

      <Tabs
        value={activeTab}
        onValueChange={(next) =>
          updateParams({
            tab:
              next === "costs"
                ? "costs"
                : next === "invoices"
                  ? "invoices"
                  : "billing",
          })
        }
        className="gap-5"
      >
        <TabsList>
          <TabsTrigger value="billing">Cobros a clientes</TabsTrigger>
          <TabsTrigger value="invoices">Facturas</TabsTrigger>
          <TabsTrigger value="costs">Costos de plataforma</TabsTrigger>
        </TabsList>

        {/* Tab 1: Client Billing */}
        <TabsContent value="billing" className="flex flex-col gap-4">
          <Panel
            title={`Cobros de ${formatYearMonth(month)}`}
            description="Abonos mensuales esperados y cobros únicos registrados."
            actions={
              <>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={companies.length === 0}
                  onClick={() =>
                    setInvoiceDialog({ open: true, initialCharge: null })
                  }
                >
                  <FileTextIcon />
                  Nueva factura
                </Button>
                <Button
                  size="sm"
                  disabled={companies.length === 0}
                  onClick={() => setCreatingCharge(true)}
                >
                  <PlusIcon />
                  Agregar cobro
                </Button>
              </>
            }
          >
            {charges.length === 0 ? (
              <Empty className="border-0">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <ReceiptIcon />
                  </EmptyMedia>
                  <EmptyTitle>Sin cobros en este mes</EmptyTitle>
                  <EmptyDescription>
                    Configura el acuerdo comercial en cada empresa o agrega un
                    cobro manual.
                  </EmptyDescription>
                </EmptyHeader>
                {companies.length > 0 ? (
                  <Button size="sm" onClick={() => setCreatingCharge(true)}>
                    Agregar cobro
                  </Button>
                ) : null}
              </Empty>
            ) : (
              <div>
                {/* Mobile cards */}
                <ul className="divide-y divide-border/70 md:hidden">
                  {charges.map((charge, index) => {
                    const displayStatus = resolveChargeDisplayStatus(charge);
                    const persisted = isPersistedCharge(charge);
                    return (
                      <li
                        key={
                          charge.id ??
                          `${charge.companyId}-${charge.month}-${index}`
                        }
                        className="flex flex-col gap-2.5 px-4 py-3.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <Link
                              href={`/admin/companies/${charge.companyId}?tab=billing`}
                              className="truncate text-sm font-medium text-primary hover:underline"
                            >
                              {charge.companyName ??
                                charge.companySlug ??
                                "Empresa"}
                            </Link>
                            <p className="text-xs text-muted-foreground">
                              {charge.description} ·{" "}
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
                                      companyName: charge.companyName,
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

                {/* Desktop table */}
                <div className="max-md:hidden">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Empresa</TableHead>
                        <TableHead>Concepto</TableHead>
                        <TableHead>Estado</TableHead>
                        <TableHead>Fecha / medio</TableHead>
                        <TableHead className="text-right">Importe</TableHead>
                        <TableHead className="text-right">Acciones</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {charges.map((charge, index) => {
                        const displayStatus =
                          resolveChargeDisplayStatus(charge);
                        const persisted = isPersistedCharge(charge);
                        return (
                          <TableRow
                            key={
                              charge.id ??
                              `${charge.companyId}-${charge.month}-${index}`
                            }
                          >
                            <TableCell>
                              <Link
                                href={`/admin/companies/${charge.companyId}?tab=billing`}
                                className="font-medium text-primary hover:underline"
                              >
                                {charge.companyName ??
                                  charge.companySlug ??
                                  "Empresa"}
                              </Link>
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
                                          companyName: charge.companyName,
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
        </TabsContent>

        {/* Tab 2: Invoices */}
        <TabsContent value="invoices" className="flex flex-col gap-4">
          {billingSettingsQuery.data &&
          billingSettingsQuery.data.settings.updatedAt === null ? (
            <Notice
              tone="neutral"
              icon={<Building2Icon />}
              title="Configura los datos del emisor"
              action={
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setIssuerDialogOpen(true)}
                >
                  Datos del emisor
                </Button>
              }
            >
              Agrega tu razón social, dirección y datos bancarios para que se
              muestren en las próximas facturas PDF.
            </Notice>
          ) : null}

          <InvoicesPanel
            title="Facturas emitidas"
            description="Facturas comerciales en PDF generadas desde los cobros de tus clientes."
            showCompanyColumn
            invoices={invoicesQuery.data?.invoices ?? []}
            loading={invoicesQuery.isPending && !invoicesQuery.data}
            error={invoicesQuery.isError ? invoicesQuery.error.message : null}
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
                  disabled={companies.length === 0}
                  onClick={() =>
                    setInvoiceDialog({ open: true, initialCharge: null })
                  }
                >
                  <FileTextIcon />
                  Nueva factura
                </Button>
              </>
            }
            toolbar={
              <div className="flex flex-wrap items-center gap-1.5">
                {INVOICE_FILTER_OPTIONS.map((option) => (
                  <Button
                    key={option.value}
                    size="xs"
                    variant={
                      invoiceStatusFilter === option.value
                        ? "secondary"
                        : "ghost"
                    }
                    onClick={() => setInvoiceStatusFilter(option.value)}
                  >
                    {option.label}
                  </Button>
                ))}
              </div>
            }
            emptyAction={
              companies.length > 0 ? (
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
        </TabsContent>

        {/* Tab 3: Platform Costs */}
        <TabsContent value="costs" className="flex flex-col gap-5">
          <Panel
            title={`Costos activos en ${formatYearMonth(month)}`}
            description="Infraestructura, software, dominios y gastos puntuales imputados a este mes."
            actions={
              <Button size="sm" onClick={() => setCreatingCost(true)}>
                <PlusIcon />
                Agregar costo
              </Button>
            }
          >
            {activeCosts.length === 0 ? (
              <Empty className="border-0">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <WalletIcon />
                  </EmptyMedia>
                  <EmptyTitle>Sin costos cargados en este mes</EmptyTitle>
                  <EmptyDescription>
                    Agrega tus costos operativos (Render, Supabase, dominios)
                    para seguir el margen neto.
                  </EmptyDescription>
                </EmptyHeader>
                <Button size="sm" onClick={() => setCreatingCost(true)}>
                  Agregar costo
                </Button>
              </Empty>
            ) : (
              <div>
                {/* Mobile cards */}
                <ul className="divide-y divide-border/70 md:hidden">
                  {activeCosts.map((cost) => (
                    <li
                      key={cost.id}
                      className="flex flex-col gap-2 px-4 py-3.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-medium">{cost.name}</p>
                          <p className="text-xs text-muted-foreground">
                            {COST_CATEGORY_LABEL[cost.category]} ·{" "}
                            {COST_FREQUENCY_LABEL[cost.frequency]}
                          </p>
                        </div>
                        <span className="shrink-0 text-sm font-semibold tabular-nums">
                          {formatCentsUsd(costMonthlyCents(cost))}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span>
                          Desde {formatYearMonth(cost.startMonth)}
                          {cost.endMonth
                            ? ` hasta ${formatYearMonth(cost.endMonth)}`
                            : ""}
                        </span>
                        <div className="flex items-center gap-1">
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            aria-label={`Editar ${cost.name}`}
                            onClick={() => setEditingCost(cost)}
                          >
                            <PencilIcon />
                          </Button>
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            aria-label={`Eliminar ${cost.name}`}
                            onClick={() => setDeletingCost(cost)}
                          >
                            <Trash2Icon className="text-destructive" />
                          </Button>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>

                {/* Desktop table */}
                <div className="max-md:hidden">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Concepto</TableHead>
                        <TableHead>Categoría</TableHead>
                        <TableHead>Frecuencia</TableHead>
                        <TableHead>Vigencia</TableHead>
                        <TableHead className="text-right">
                          Costo mensual
                        </TableHead>
                        <TableHead className="text-right">Acciones</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {activeCosts.map((cost) => (
                        <TableRow key={cost.id}>
                          <TableCell>
                            <span className="block font-medium">
                              {cost.name}
                            </span>
                            {cost.notes ? (
                              <span className="block text-xs text-muted-foreground">
                                {cost.notes}
                              </span>
                            ) : null}
                          </TableCell>
                          <TableCell>
                            <Badge variant="secondary">
                              {COST_CATEGORY_LABEL[cost.category]}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-sm text-muted-foreground">
                            {COST_FREQUENCY_LABEL[cost.frequency]}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {cost.frequency === "one_time"
                              ? formatYearMonth(cost.startMonth)
                              : `${formatYearMonth(cost.startMonth)} – ${cost.endMonth ? formatYearMonth(cost.endMonth) : "en curso"}`}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            <span className="block font-medium">
                              {formatCentsUsd(costMonthlyCents(cost))}
                            </span>
                            {cost.frequency === "yearly" ? (
                              <span className="block text-xs text-muted-foreground">
                                ({formatCentsUsd(cost.amountCents)}/año)
                              </span>
                            ) : null}
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="inline-flex items-center justify-end gap-1">
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                aria-label={`Editar ${cost.name}`}
                                onClick={() => setEditingCost(cost)}
                              >
                                <PencilIcon />
                              </Button>
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                aria-label={`Eliminar ${cost.name}`}
                                onClick={() => setDeletingCost(cost)}
                              >
                                <Trash2Icon className="text-destructive" />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            )}
          </Panel>

          {/* Read-only panel: Anthropic managed & rebilled by platform */}
          <Panel
            title="Anthropic gestionado por plataforma"
            description="Consumo de API de Anthropic de empresas donde LeadScope adelanta el gasto y lo refactura aparte del abono."
            actions={
              <span className="text-sm font-semibold tabular-nums">
                {formatCentsUsd(costs?.summary.absorbedAnthropicCents ?? 0)}
              </span>
            }
          >
            {absorbedAnthropic.length === 0 ? (
              <p className="px-5 py-6 text-sm text-muted-foreground">
                Ninguna empresa tiene Anthropic gestionado por la plataforma en{" "}
                {formatYearMonth(month)}.
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Empresa</TableHead>
                    <TableHead className="text-right">Llamadas</TableHead>
                    <TableHead className="text-right">Gasto estimado</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {absorbedAnthropic.map((row) => (
                    <TableRow key={row.companyId}>
                      <TableCell>
                        <Link
                          href={`/admin/companies/${row.companyId}?tab=billing`}
                          className="font-medium text-primary hover:underline"
                        >
                          {row.companyName}
                        </Link>
                        <span className="ml-2 font-mono text-xs text-muted-foreground">
                          {row.companySlug}
                        </span>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatCount(row.calls)}
                      </TableCell>
                      <TableCell className="text-right font-medium tabular-nums">
                        {formatCentsUsd(row.usdCents)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Panel>
        </TabsContent>
      </Tabs>

      {/* Charge dialogs */}
      {creatingCharge ? (
        <ClientChargeDialog
          open={creatingCharge}
          onOpenChange={setCreatingCharge}
          mode="create"
          defaultMonth={month}
          companies={companies}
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
          defaultCompanyId={editingCharge.companyId}
          defaultMonth={editingCharge.month}
          companies={companies}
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
              {deletingCharge?.companyName ?? "la empresa"}. Esta acción no se
              puede deshacer.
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

      {/* Cost dialogs */}
      {creatingCost ? (
        <PlatformCostDialog
          open={creatingCost}
          onOpenChange={setCreatingCost}
          mode="create"
          selectedMonth={month}
        />
      ) : null}

      {editingCost ? (
        <PlatformCostDialog
          key={editingCost.id}
          open={editingCost !== null}
          onOpenChange={(open) => !open && setEditingCost(null)}
          mode="edit"
          cost={editingCost}
          selectedMonth={month}
        />
      ) : null}

      <AlertDialog
        open={deletingCost !== null}
        onOpenChange={(open) => !open && setDeletingCost(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              ¿Eliminar el costo &quot;{deletingCost?.name}&quot;?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Dejará de incluirse en los cálculos de costos y margen neto. Esta
              acción no se puede deshacer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={deleteCost.isPending}
              onClick={() => {
                const target = deletingCost;
                if (!target) return;
                deleteCost.mutate(target.id, {
                  onSuccess: () => {
                    toast.success("Costo eliminado.");
                    setDeletingCost(null);
                  },
                  onError: (err) => toast.error(err.message),
                });
              }}
            >
              {deleteCost.isPending ? <Spinner /> : null}
              Eliminar
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Invoice & Issuer dialogs */}
      <CreateInvoiceDialog
        open={invoiceDialog.open}
        onOpenChange={(open) =>
          setInvoiceDialog((prev) =>
            open
              ? { ...prev, open: true }
              : { open: false, initialCharge: null },
          )
        }
        companies={companies}
        defaultCompanyId={invoiceDialog.initialCharge?.companyId}
        defaultCompanyName={invoiceDialog.initialCharge?.companyName}
        initialCharge={invoiceDialog.initialCharge}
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

export default function AdminFinancePage() {
  return (
    <AdminGuard>
      <Suspense fallback={<FinanceSkeleton />}>
        <FinanceContent />
      </Suspense>
    </AdminGuard>
  );
}
