import type { AppContext } from "../../context.js";
import type { Prisma } from "../../generated/prisma/client.js";
import {
  CLIENT_INVOICE_INCLUDE,
  toClientInvoiceDto,
  type ClientInvoiceDto,
} from "./invoice-dto.js";
import { PLATFORM_TIME_ZONE, monthBoundsUtc } from "./month-math.js";

export type ListInvoicesFilter = {
  companyId?: string;
  month?: string;
  status: "issued" | "voided" | "all";
};

export async function listAdminInvoices(
  ctx: AppContext,
  filter: ListInvoicesFilter,
): Promise<ClientInvoiceDto[]> {
  const where: Prisma.ClientInvoiceWhereInput = {};
  const companyId = filter.companyId?.trim();
  if (companyId) {
    where.companyId = companyId;
  }
  if (filter.status !== "all") {
    where.status = filter.status;
  }
  if (filter.month) {
    const { start, end } = monthBoundsUtc(filter.month, PLATFORM_TIME_ZONE);
    where.issueDate = { gte: start, lt: end };
  }

  const rows = await ctx.db.clientInvoice.findMany({
    where,
    orderBy: [{ issueDate: "desc" }, { createdAt: "desc" }],
    take: 200,
    include: CLIENT_INVOICE_INCLUDE,
  });

  return rows.map(toClientInvoiceDto);
}
