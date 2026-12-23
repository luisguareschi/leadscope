import type { AppContext } from "../../context.js";
import { notFound } from "../../lib/http-error.js";
import { CLIENT_INVOICE_INCLUDE } from "../admin/invoice-dto.js";
import { PLATFORM_TIME_ZONE, currentMonthInTz } from "../admin/month-math.js";
import {
  ADMIN_CHARGE_INCLUDE,
  buildCompanyCharges,
} from "../admin/shared-queries.js";
import {
  computeClientBillingSummary,
  toClientBillingChargeDto,
  toClientBillingInvoiceDto,
  toClientBillingPlan,
  toClientPaymentInfoDto,
  type ClientBillingOverview,
} from "./billing-dto.js";

export async function getClientBilling(
  ctx: AppContext,
  companyId: string,
): Promise<ClientBillingOverview> {
  const [company, realCharges, invoices, issuedInvoicesCount, settingsRow] =
    await Promise.all([
      ctx.db.company.findUnique({
        where: { id: companyId },
        select: {
          id: true,
          name: true,
          slug: true,
          archivedAt: true,
          billingProfile: {
            select: {
              monthlyFeeCents: true,
              billingDay: true,
              billingStartMonth: true,
              status: true,
              anthropicPaidByPlatform: true,
            },
          },
        },
      }),
      ctx.db.clientCharge.findMany({
        where: { companyId },
        orderBy: [{ month: "desc" }, { createdAt: "desc" }],
        include: ADMIN_CHARGE_INCLUDE,
      }),
      ctx.db.clientInvoice.findMany({
        where: { companyId, status: "issued" },
        orderBy: [{ issueDate: "desc" }, { createdAt: "desc" }],
        take: 200,
        include: CLIENT_INVOICE_INCLUDE,
      }),
      ctx.db.clientInvoice.count({
        where: { companyId, status: "issued" },
      }),
      ctx.db.platformBillingSettings.findUnique({
        where: { id: "default" },
        select: {
          issuerName: true,
          issuerEmail: true,
          issuerPhone: true,
          paymentDetails: true,
        },
      }),
    ]);

  if (!company) throw notFound("Empresa no encontrada");

  const now = ctx.now();
  const currentMonth = currentMonthInTz(now, PLATFORM_TIME_ZONE);
  const allCharges = await buildCompanyCharges(
    ctx,
    company,
    realCharges,
    now,
    currentMonth,
  );

  const charges = allCharges.map(toClientBillingChargeDto);
  const mappedInvoices = invoices.map(toClientBillingInvoiceDto);
  const summary = computeClientBillingSummary(
    currentMonth,
    charges,
    issuedInvoicesCount,
  );

  return {
    company: { id: company.id, name: company.name },
    plan: toClientBillingPlan(company.billingProfile),
    summary,
    paymentInfo: toClientPaymentInfoDto(settingsRow),
    charges,
    invoices: mappedInvoices,
  };
}
