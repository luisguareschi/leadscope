import { parseCompanyConfig } from "../../companies/company-config.js";
import type { AppContext } from "../../context.js";
import { findStage } from "../../engine/stages.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { badRequest } from "../../lib/http-error.js";
import {
  assigneeWhere,
  botWhere,
  loadLastOutboundFailedByThread,
  stageWhere,
  threadInclude,
  toThreadDto,
  type AssigneeFilter,
  type BotFilter,
  type StageFilter,
} from "./thread-dto.js";

export type ListThreadsInput = {
  stage: StageFilter;
  bot: BotFilter;
  assignee: AssigneeFilter;
  search?: string;
  cursor?: string;
  limit: number;
};

function searchWhere(search: string | undefined): Prisma.ThreadWhereInput {
  const term = search?.trim();
  if (!term) return {};
  const handle = term.replace(/^@+/, "");
  // "099 777 002" (national, with the trunk 0) should find +59899777002.
  const digits = term.replace(/\D/g, "").replace(/^0+/, "");
  return {
    OR: [
      { name: { contains: term, mode: "insensitive" } },
      { email: { contains: term, mode: "insensitive" } },
      ...(handle
        ? [{ username: { contains: handle, mode: "insensitive" as const } }]
        : []),
      { bsuid: { contains: term, mode: "insensitive" } },
      ...(digits.length >= 3 ? [{ phone: { contains: digits } }] : []),
    ],
  };
}

/** Por contactar is the advisors' queue: whoever has waited longest comes first. */
function orderFor(stage: StageFilter): Prisma.ThreadOrderByWithRelationInput[] {
  if (stage === "to_contact")
    return [{ handedOffAt: { sort: "asc", nulls: "first" } }, { id: "asc" }];
  return [{ lastMessageAt: { sort: "desc", nulls: "last" } }, { id: "desc" }];
}

export async function listThreads(
  ctx: AppContext,
  companyId: string,
  operatorId: string | null,
  input: ListThreadsInput,
) {
  if (input.stage !== "all") {
    const company = await ctx.db.company.findUnique({
      where: { id: companyId },
      select: { name: true, config: true },
    });
    const config = parseCompanyConfig(company?.config, company?.name);
    if (!findStage(config.stages, input.stage)) {
      throw badRequest("Etapa no válida.", "invalid_input");
    }
  }
  const rows = await ctx.db.thread.findMany({
    where: {
      AND: [
        { companyId },
        stageWhere(input.stage),
        botWhere(input.bot),
        assigneeWhere(input.assignee, operatorId),
        searchWhere(input.search),
      ],
    },
    include: threadInclude,
    orderBy: orderFor(input.stage),
    take: input.limit + 1,
    ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
  });
  const page = rows.slice(0, input.limit);
  const failedThreads = await loadLastOutboundFailedByThread(
    ctx.db,
    page.map((row) => row.id),
  );
  return {
    threads: page.map((row) => toThreadDto(row, failedThreads.has(row.id))),
    nextCursor: rows.length > input.limit ? (page.at(-1)?.id ?? null) : null,
  };
}
