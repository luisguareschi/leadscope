import type { Tone } from "@/components/panel";
import type { WhatsAppTemplate } from "@/lib/types";

const CATEGORY_LABELS: Record<string, string> = {
  MARKETING: "Marketing",
  UTILITY: "Utilidad",
  AUTHENTICATION: "Autenticación",
};

const STATUS_META: Record<string, { label: string; tone: Tone }> = {
  APPROVED: { label: "Aprobada", tone: "ok" },
  PENDING: { label: "En revisión", tone: "warning" },
  PAUSED: { label: "Pausada", tone: "muted" },
  REJECTED: { label: "Rechazada", tone: "error" },
  DISABLED: { label: "Desactivada", tone: "muted" },
};

export function templateCategoryLabel(category: string): string {
  return (
    CATEGORY_LABELS[category] ??
    category.charAt(0) + category.slice(1).toLowerCase()
  );
}

export function templateStatusMeta(status: string): {
  label: string;
  tone: Tone;
} {
  const formatted = status.replace(/_/g, " ");
  return (
    STATUS_META[status] ?? {
      label: formatted.charAt(0) + formatted.slice(1).toLowerCase(),
      tone: "muted",
    }
  );
}

export function templateKey(
  template: Pick<WhatsAppTemplate, "name" | "language">,
): string {
  return `${template.name}:${template.language}`;
}

export function templatePreviewText(
  template: Pick<WhatsAppTemplate, "headerText" | "bodyText" | "footerText">,
): string {
  return [template.headerText, template.bodyText, template.footerText]
    .filter((part): part is string => Boolean(part?.trim()))
    .join("\n\n");
}
