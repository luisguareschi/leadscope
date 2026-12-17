import type { AppContext } from "../../context.js";
import type { ClientBillingStatus } from "../../generated/prisma/client.js";
import { notFound } from "../../lib/http-error.js";

export type UpdateCompanyBillingInput = {
  monthlyFeeCents: number;
  billingDay: number;
  billingStartMonth?: string | null;
  status: ClientBillingStatus;
  anthropicPaidByPlatform: boolean;
  notes?: string | null;
};

export async function updateCompanyBilling(
  ctx: AppContext,
  companyId: string,
  input: UpdateCompanyBillingInput,
) {
  const company = await ctx.db.company.findUnique({
    where: { id: companyId },
    select: { id: true },
  });
  if (!company) throw notFound("Empresa no encontrada");

  const data = {
    monthlyFeeCents: input.monthlyFeeCents,
    billingDay: input.billingDay,
    billingStartMonth: input.billingStartMonth ?? null,
    status: input.status,
    anthropicPaidByPlatform: input.anthropicPaidByPlatform,
    notes: input.notes?.trim() || null,
  };

  const row = await ctx.db.companyBillingProfile.upsert({
    where: { companyId },
    create: { companyId, ...data },
    update: data,
  });

  return {
    id: row.id,
    companyId: row.companyId,
    configured: true,
    monthlyFeeCents: row.monthlyFeeCents,
    billingDay: row.billingDay,
    billingStartMonth: row.billingStartMonth,
    status: row.status,
    anthropicPaidByPlatform: row.anthropicPaidByPlatform,
    notes: row.notes ?? "",
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
