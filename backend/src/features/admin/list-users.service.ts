import type { AppContext } from "../../context.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { isPlatformAdmin } from "../../http/platform-admin.js";
import {
  lookupOperatorAuth,
  type OperatorAuthState,
} from "../operators/operator-dto.js";

export type ListAdminUsersQuery = {
  search?: string;
  companyId?: string;
  status: "active" | "archived" | "all";
};

export async function listAdminUsers(
  ctx: AppContext,
  query: ListAdminUsersQuery,
) {
  const where: Prisma.OperatorWhereInput = {};
  if (query.status === "active") {
    where.archivedAt = null;
  } else if (query.status === "archived") {
    where.archivedAt = { not: null };
  }
  if (query.companyId) {
    where.companyId = query.companyId;
  }
  if (query.search) {
    where.OR = [
      { email: { contains: query.search, mode: "insensitive" } },
      { company: { name: { contains: query.search, mode: "insensitive" } } },
      { company: { slug: { contains: query.search, mode: "insensitive" } } },
    ];
  }

  const operators = await ctx.db.operator.findMany({
    where,
    select: {
      id: true,
      companyId: true,
      email: true,
      supabaseUserId: true,
      archivedAt: true,
      invitedAt: true,
      inviteError: true,
      createdAt: true,
      company: {
        select: {
          id: true,
          name: true,
          slug: true,
          archivedAt: true,
        },
      },
    },
    orderBy: [{ email: "asc" }, { createdAt: "asc" }],
  });

  // Deduplicate auth lookups when the same Supabase login belongs to multiple companies,
  // with bounded concurrency to avoid spiking Supabase Admin Auth.
  const uniqueUserIds = [
    ...new Set(
      operators
        .map((operator) => operator.supabaseUserId)
        .filter((id): id is string => id !== null),
    ),
  ];
  const authByUserId = new Map<string, OperatorAuthState | null>();
  const concurrency = 4;
  let nextIndex = 0;
  await Promise.all(
    Array.from(
      { length: Math.min(concurrency, uniqueUserIds.length) },
      async () => {
        while (nextIndex < uniqueUserIds.length) {
          const id = uniqueUserIds[nextIndex]!;
          nextIndex += 1;
          authByUserId.set(id, await lookupOperatorAuth(ctx, id));
        }
      },
    ),
  );

  return operators.map((operator) => {
    const auth = operator.supabaseUserId
      ? (authByUserId.get(operator.supabaseUserId) ?? null)
      : null;
    return {
      id: operator.id,
      email: operator.email,
      companyId: operator.companyId,
      companyName: operator.company.name,
      companySlug: operator.company.slug,
      companyArchived: operator.company.archivedAt !== null,
      createdAt: operator.createdAt,
      archivedAt: operator.archivedAt,
      hasLogin: operator.supabaseUserId !== null,
      confirmed: auth?.confirmed ?? false,
      lastSignInAt: auth?.lastSignInAt ?? null,
      invitedAt: operator.invitedAt,
      inviteError: operator.inviteError,
      platformAdmin: isPlatformAdmin(ctx.env, operator.email),
    };
  });
}
