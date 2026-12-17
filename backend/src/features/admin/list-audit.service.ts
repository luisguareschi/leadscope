import type { AppContext } from "../../context.js";

export type ListAuditQuery = {
  companyId?: string;
  limit: number;
};

export async function listAdminAudit(ctx: AppContext, query: ListAuditQuery) {
  const entries = await ctx.db.adminAuditEntry.findMany({
    where: query.companyId ? { companyId: query.companyId } : {},
    orderBy: { createdAt: "desc" },
    take: query.limit,
    include: { company: { select: { name: true } } },
  });

  return entries.map((entry) => ({
    id: entry.id,
    companyId: entry.companyId,
    companySlug: entry.companySlug,
    companyName: entry.company?.name ?? null,
    adminEmail: entry.adminEmail,
    action: entry.action,
    status: entry.status,
    createdAt: entry.createdAt,
  }));
}
