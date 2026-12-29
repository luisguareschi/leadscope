"use client";

import { useCallback, useState } from "react";
import { toast } from "sonner";
import type { MediaPreviewItem } from "@/components/knowledge/file-preview-dialog";
import { StatusPill, type Tone } from "@/components/panel";
import { useFetchBlob } from "@/lib/queries";
import type { ClientChargeDto, ClientInvoiceStatus } from "@/lib/types";

export const INVOICE_STATUS_META: Record<
  ClientInvoiceStatus,
  { label: string; tone: Tone }
> = {
  issued: { label: "Emitida", tone: "ok" },
  voided: { label: "Anulada", tone: "muted" },
};

export function InvoiceStatusPill({
  status,
  className,
}: {
  status: ClientInvoiceStatus;
  className?: string;
}) {
  const meta = INVOICE_STATUS_META[status];
  return (
    <StatusPill tone={meta.tone} className={className}>
      {meta.label}
    </StatusPill>
  );
}

const DEFAULT_INVOICE_BASE_PATH = "/internal/admin/billing/invoices";

export function invoicePdfPath(
  invoiceId: string,
  updatedAt?: string,
  download?: boolean,
  basePath = DEFAULT_INVOICE_BASE_PATH,
): string {
  const params = new URLSearchParams();
  if (updatedAt) params.set("v", updatedAt);
  if (download) params.set("download", "1");
  const qs = params.toString();
  return qs
    ? `${basePath}/${invoiceId}/pdf?${qs}`
    : `${basePath}/${invoiceId}/pdf`;
}

export function toInvoiceMediaPreview(
  invoice: {
    id: string;
    number: string;
    companyName?: string;
    recipientName?: string;
    updatedAt?: string;
  },
  basePath = DEFAULT_INVOICE_BASE_PATH,
): MediaPreviewItem {
  const clientLabel = invoice.recipientName || invoice.companyName;
  return {
    id: invoice.updatedAt ? `${invoice.id}:${invoice.updatedAt}` : invoice.id,
    name: `${invoice.number}.pdf`,
    mimeType: "application/pdf",
    downloadPath: invoicePdfPath(
      invoice.id,
      invoice.updatedAt,
      false,
      basePath,
    ),
    description: clientLabel
      ? `Factura comercial · ${clientLabel}`
      : "Factura comercial en PDF",
  };
}

export function useDownloadInvoicePdf(basePath = DEFAULT_INVOICE_BASE_PATH) {
  const fetchBlob = useFetchBlob();
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const downloadInvoicePdf = useCallback(
    async (invoice: { id: string; number: string; updatedAt?: string }) => {
      setDownloadingId(invoice.id);
      try {
        const rawBlob = await fetchBlob(
          invoicePdfPath(invoice.id, invoice.updatedAt, true, basePath),
        );
        const pdfBlob = new Blob([rawBlob], { type: "application/pdf" });
        const url = URL.createObjectURL(pdfBlob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `${invoice.number}.pdf`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5_000);
      } catch (error) {
        toast.error(
          error instanceof Error
            ? error.message
            : "No se pudo descargar el PDF de la factura.",
        );
      } finally {
        setDownloadingId(null);
      }
    },
    [fetchBlob, basePath],
  );

  return { downloadingId, downloadInvoicePdf };
}

export function chargeSelectionKey(charge: ClientChargeDto): string {
  return charge.id && !charge.synthetic
    ? `id:${charge.id}`
    : `exp:${charge.companyId}:${charge.month}:${charge.kind}`;
}

export function isChargeInvoiceable(charge: ClientChargeDto): boolean {
  return charge.status !== "waived" && !charge.invoice;
}

const PLATFORM_TIME_ZONE = "America/Montevideo";

const utcDateFormat = new Intl.DateTimeFormat("es", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

const platformDateFormat = new Intl.DateTimeFormat("es", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: PLATFORM_TIME_ZONE,
});

const platformIsoDateFormat = new Intl.DateTimeFormat("en-CA", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  timeZone: PLATFORM_TIME_ZONE,
});

/** Formats a date-only (`YYYY-MM-DD`) or platform-timezone ISO timestamp consistently with the PDF. */
export function formatInvoiceDate(value: string | null | undefined): string {
  if (!value) return "—";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return utcDateFormat.format(new Date(`${value}T00:00:00Z`));
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  if (
    date.getUTCHours() === 0 &&
    date.getUTCMinutes() === 0 &&
    date.getUTCSeconds() === 0 &&
    date.getUTCMilliseconds() === 0
  ) {
    return utcDateFormat.format(date);
  }
  return platformDateFormat.format(date);
}

/** Local calendar date as `YYYY-MM-DD`. */
export function todayIsoDate(now = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Extracts `YYYY-MM-DD` from a date-only or ISO timestamp string, or returns `""`. */
export function extractIsoDate(value: string | null | undefined): string {
  if (!value) return "";
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) return "";
  if (
    date.getUTCHours() === 0 &&
    date.getUTCMinutes() === 0 &&
    date.getUTCSeconds() === 0 &&
    date.getUTCMilliseconds() === 0
  ) {
    return date.toISOString().slice(0, 10);
  }
  return platformIsoDateFormat.format(date);
}
