import type { AppContext } from "../../context.js";
import {
  toBillingSettingsDto,
  type PlatformBillingSettingsDto,
} from "./invoice-dto.js";

export type UpdateBillingSettingsInput = {
  issuerName: string;
  issuerEmail?: string | null;
  issuerPhone?: string | null;
  issuerAddress?: string | null;
  paymentDetails?: string | null;
  footerNotes?: string | null;
  invoicePrefix: string;
};

function normalizeNullable(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export async function updateAdminBillingSettings(
  ctx: AppContext,
  input: UpdateBillingSettingsInput,
): Promise<PlatformBillingSettingsDto> {
  const data = {
    issuerName: input.issuerName.trim(),
    issuerEmail: normalizeNullable(input.issuerEmail),
    issuerPhone: normalizeNullable(input.issuerPhone),
    issuerAddress: normalizeNullable(input.issuerAddress),
    paymentDetails: normalizeNullable(input.paymentDetails),
    footerNotes: normalizeNullable(input.footerNotes),
    invoicePrefix: input.invoicePrefix,
  };

  const saved = await ctx.db.platformBillingSettings.upsert({
    where: { id: "default" },
    create: { id: "default", ...data },
    update: data,
  });

  return toBillingSettingsDto(saved);
}
