"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { BanIcon, DownloadIcon, EyeIcon, FileTextIcon } from "lucide-react";
import { cn } from "cn";
import {
  formatInvoiceDate,
  InvoiceStatusPill,
  toInvoiceMediaPreview,
  useDownloadInvoicePdf,
} from "@/components/admin/invoice-helpers";
import {
  MediaPreviewDialog,
  type MediaPreviewItem,
} from "@/components/knowledge/file-preview-dialog";
import { Panel } from "@/components/panel";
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
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldLabel } from "@/components/ui/field";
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
import { Textarea } from "@/components/ui/textarea";
import { formatCentsUsd } from "@/lib/kapso-plans";
import { useVoidClientInvoice } from "@/lib/queries";
import type { ClientInvoiceDto } from "@/lib/types";

function conceptsSummary(invoice: ClientInvoiceDto): {
  primary: string;
  extraCount: number;
} {
  const first = invoice.items[0]?.description ?? "Sin conceptos";
  const extraCount = Math.max(0, invoice.items.length - 1);
  return { primary: first, extraCount };
}

export function InvoicesPanel({
  title = "Facturas",
  description = "Facturas comerciales emitidas en PDF.",
  invoices,
  loading = false,
  error = null,
  showCompanyColumn = false,
  actions,
  toolbar,
  emptyTitle = "Sin facturas emitidas",
  emptyDescription = "Crea tu primera factura desde cualquier cobro o usando el botón Nueva factura.",
  emptyAction,
  onPreviewInvoice,
}: {
  title?: string;
  description?: string;
  invoices: ClientInvoiceDto[];
  loading?: boolean;
  error?: string | null;
  showCompanyColumn?: boolean;
  actions?: ReactNode;
  toolbar?: ReactNode;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: ReactNode;
  onPreviewInvoice?: (invoice: ClientInvoiceDto) => void;
}) {
  const voidInvoice = useVoidClientInvoice();
  const { downloadingId, downloadInvoicePdf } = useDownloadInvoicePdf();

  const [internalPreview, setInternalPreview] =
    useState<MediaPreviewItem | null>(null);
  const [voidingInvoice, setVoidingInvoice] = useState<ClientInvoiceDto | null>(
    null,
  );
  const [voidReason, setVoidReason] = useState("");

  const openPreview = (invoice: ClientInvoiceDto) => {
    if (onPreviewInvoice) {
      onPreviewInvoice(invoice);
      return;
    }
    setInternalPreview(toInvoiceMediaPreview(invoice));
  };

  const handleConfirmVoid = () => {
    if (!voidingInvoice) return;
    voidInvoice.mutate(
      { invoiceId: voidingInvoice.id, reason: voidReason.trim() || null },
      {
        onSuccess: (res) => {
          toast.success(`Factura ${res.invoice.number} anulada.`);
          setVoidingInvoice(null);
          setVoidReason("");
        },
        onError: (err) => toast.error(err.message),
      },
    );
  };

  return (
    <>
      <Panel title={title} description={description} actions={actions}>
        {toolbar ? <div className="px-5 py-3">{toolbar}</div> : null}

        {error ? (
          <div className="p-5">
            <Alert variant="destructive">
              <AlertTitle>No se pudieron cargar las facturas</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          </div>
        ) : loading ? (
          <div className="flex flex-col gap-3 p-5">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : invoices.length === 0 ? (
          <Empty className="border-0">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FileTextIcon />
              </EmptyMedia>
              <EmptyTitle>{emptyTitle}</EmptyTitle>
              <EmptyDescription>{emptyDescription}</EmptyDescription>
            </EmptyHeader>
            {emptyAction}
          </Empty>
        ) : (
          <div>
            {/* Mobile cards */}
            <ul className="divide-y divide-border/70 md:hidden">
              {invoices.map((invoice) => {
                const { primary, extraCount } = conceptsSummary(invoice);
                const isVoided = invoice.status === "voided";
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
                          onClick={() => openPreview(invoice)}
                          className="font-mono text-sm font-medium text-primary hover:underline"
                        >
                          {invoice.number}
                        </button>
                        {showCompanyColumn ? (
                          <div className="mt-0.5">
                            <Link
                              href={`/admin/companies/${invoice.companyId}?tab=billing`}
                              className="truncate text-sm font-medium text-foreground hover:underline"
                            >
                              {invoice.companyName}
                            </Link>
                          </div>
                        ) : null}
                        <p className="text-xs text-muted-foreground">
                          {primary}
                          {extraCount > 0 ? ` +${extraCount} más` : ""}
                        </p>
                        {isVoided && invoice.voidReason ? (
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            Motivo: {invoice.voidReason}
                          </p>
                        ) : null}
                      </div>
                      <span
                        className={cn(
                          "shrink-0 text-sm font-semibold tabular-nums",
                          isVoided && "text-muted-foreground line-through",
                        )}
                      >
                        {formatCentsUsd(invoice.totalCents)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <InvoiceStatusPill status={invoice.status} />
                        <span className="text-xs text-muted-foreground">
                          {formatInvoiceDate(invoice.issueDate)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openPreview(invoice)}
                        >
                          <EyeIcon />
                          Ver PDF
                        </Button>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={`Descargar ${invoice.number}`}
                          disabled={isDownloading}
                          onClick={() => void downloadInvoicePdf(invoice)}
                        >
                          {isDownloading ? <Spinner /> : <DownloadIcon />}
                        </Button>
                        {invoice.status === "issued" ? (
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            aria-label={`Anular ${invoice.number}`}
                            onClick={() => {
                              setVoidReason("");
                              setVoidingInvoice(invoice);
                            }}
                          >
                            <BanIcon className="text-destructive" />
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
                    <TableHead>Número</TableHead>
                    {showCompanyColumn ? <TableHead>Empresa</TableHead> : null}
                    <TableHead>Emisión</TableHead>
                    <TableHead>Conceptos</TableHead>
                    <TableHead>Estado</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                    <TableHead className="text-right">Acciones</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {invoices.map((invoice) => {
                    const { primary, extraCount } = conceptsSummary(invoice);
                    const isVoided = invoice.status === "voided";
                    const isDownloading = downloadingId === invoice.id;
                    return (
                      <TableRow key={invoice.id}>
                        <TableCell className="whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openPreview(invoice)}
                            className="font-mono font-medium text-primary hover:underline"
                          >
                            {invoice.number}
                          </button>
                        </TableCell>
                        {showCompanyColumn ? (
                          <TableCell>
                            <Link
                              href={`/admin/companies/${invoice.companyId}?tab=billing`}
                              className="block font-medium text-primary hover:underline"
                            >
                              {invoice.companyName}
                            </Link>
                            {invoice.recipientName !== invoice.companyName ? (
                              <span className="block text-xs text-muted-foreground">
                                {invoice.recipientName}
                              </span>
                            ) : null}
                          </TableCell>
                        ) : null}
                        <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                          <span className="block text-sm text-foreground">
                            {formatInvoiceDate(invoice.issueDate)}
                          </span>
                          {invoice.dueDate ? (
                            <span className="block">
                              Vence {formatInvoiceDate(invoice.dueDate)}
                            </span>
                          ) : null}
                        </TableCell>
                        <TableCell>
                          <span className="block font-medium">
                            {primary}
                            {extraCount > 0 ? (
                              <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                                +{extraCount} más
                              </span>
                            ) : null}
                          </span>
                          {isVoided && invoice.voidReason ? (
                            <span className="block text-xs text-muted-foreground">
                              Anulada: {invoice.voidReason}
                            </span>
                          ) : null}
                        </TableCell>
                        <TableCell>
                          <InvoiceStatusPill status={invoice.status} />
                        </TableCell>
                        <TableCell
                          className={cn(
                            "text-right font-medium tabular-nums",
                            isVoided && "text-muted-foreground line-through",
                          )}
                        >
                          {formatCentsUsd(invoice.totalCents)}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="inline-flex items-center justify-end gap-1">
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              title="Ver PDF"
                              aria-label={`Ver PDF de ${invoice.number}`}
                              onClick={() => openPreview(invoice)}
                            >
                              <EyeIcon />
                            </Button>
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              title="Descargar PDF"
                              aria-label={`Descargar PDF de ${invoice.number}`}
                              disabled={isDownloading}
                              onClick={() => void downloadInvoicePdf(invoice)}
                            >
                              {isDownloading ? <Spinner /> : <DownloadIcon />}
                            </Button>
                            {invoice.status === "issued" ? (
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                title="Anular factura"
                                aria-label={`Anular ${invoice.number}`}
                                onClick={() => {
                                  setVoidReason("");
                                  setVoidingInvoice(invoice);
                                }}
                              >
                                <BanIcon className="text-destructive" />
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

      {!onPreviewInvoice ? (
        <MediaPreviewDialog
          item={internalPreview}
          onClose={() => setInternalPreview(null)}
        />
      ) : null}

      <AlertDialog
        open={voidingInvoice !== null}
        onOpenChange={(open) => {
          if (!open && !voidInvoice.isPending) {
            setVoidingInvoice(null);
            setVoidReason("");
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              ¿Anular la factura {voidingInvoice?.number}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              La factura quedará marcada como anulada en el historial y su PDF
              reflejará el estado anulado. Los cobros asociados volverán a estar
              disponibles para facturarse nuevamente.
            </AlertDialogDescription>
          </AlertDialogHeader>

          <Field>
            <FieldLabel htmlFor="void-invoice-reason">
              Motivo de anulación (opcional)
            </FieldLabel>
            <Textarea
              id="void-invoice-reason"
              rows={2}
              maxLength={300}
              placeholder="Ej.: Error en el importe o cambio de razón social"
              value={voidReason}
              onChange={(event) => setVoidReason(event.target.value)}
            />
          </Field>

          <AlertDialogFooter>
            <AlertDialogCancel disabled={voidInvoice.isPending}>
              Cancelar
            </AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={voidInvoice.isPending}
              onClick={handleConfirmVoid}
            >
              {voidInvoice.isPending ? <Spinner /> : null}
              Anular factura
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
