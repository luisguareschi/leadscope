import { formatPhone, formatUsername } from "./format";
import { isBotFilter, isStageFilter } from "./thread-status";
import type { BotFilter, StageConfig, StageFilter, Thread } from "./types";

export type ThreadUrlFilters = {
  stage: StageFilter;
  bot: BotFilter;
  mine: boolean;
  search: string;
};

const STAGE_KEY_PATTERN = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;

export function parseThreadUrlFilters(
  params: Pick<URLSearchParams, "get">,
  options: {
    companyStages?: StageConfig[];
    canBeAssigned: boolean;
  },
): ThreadUrlFilters {
  const rawStage = params.get("stage");
  const rawBot = params.get("bot");
  const stage: StageFilter =
    options.companyStages === undefined &&
    rawStage &&
    STAGE_KEY_PATTERN.test(rawStage)
      ? rawStage
      : isStageFilter(rawStage, options.companyStages)
        ? rawStage
        : "all";
  const bot: BotFilter = isBotFilter(rawBot) ? rawBot : "all";
  const mine = options.canBeAssigned && params.get("mine") === "1";
  const search = params.get("q") ?? "";
  return { stage, bot, mine, search };
}

export function updateThreadFilterParams(
  current: Pick<URLSearchParams, "toString">,
  next: Partial<ThreadUrlFilters>,
  resolved: ThreadUrlFilters,
): string {
  const updated = new URLSearchParams(current.toString());
  const values: ThreadUrlFilters = {
    stage: next.stage ?? resolved.stage,
    bot: next.bot ?? resolved.bot,
    mine: next.mine ?? resolved.mine,
    search: next.search ?? resolved.search,
  };
  for (const key of ["stage", "bot"] as const) {
    if (values[key] === "all") updated.delete(key);
    else updated.set(key, values[key]);
  }
  if (values.mine) updated.set("mine", "1");
  else updated.delete("mine");
  if (values.search) updated.set("q", values.search);
  else updated.delete("q");
  return updated.toString();
}

export function buildThreadFilterQuery(filters: ThreadUrlFilters): string {
  const query = updateThreadFilterParams(
    new URLSearchParams(),
    filters,
    filters,
  );
  return query ? `?${query}` : "";
}

export function threadDetailHref(
  threadId: string,
  filters: ThreadUrlFilters,
): string {
  return `/threads/${encodeURIComponent(threadId)}${buildThreadFilterQuery(filters)}`;
}

export function threadsIndexHref(filters: ThreadUrlFilters): string {
  return `/threads${buildThreadFilterQuery(filters)}`;
}

export function hasActiveThreadFilters(filters: ThreadUrlFilters): boolean {
  return (
    filters.stage !== "all" ||
    filters.bot !== "all" ||
    filters.mine ||
    Boolean(filters.search)
  );
}

export function threadLeadTitle(
  thread: Pick<Thread, "name" | "username">,
): string {
  if (thread.name) return thread.name;
  if (thread.username) return formatUsername(thread.username);
  return "Sin nombre";
}

export function threadLeadSubtitle(
  thread: Pick<Thread, "phone" | "name" | "username" | "bsuid">,
): string {
  if (thread.phone) return formatPhone(thread.phone);
  if (thread.name && thread.username) return formatUsername(thread.username);
  if (thread.username) return "Sin teléfono";
  return thread.bsuid ?? "Sin teléfono";
}
