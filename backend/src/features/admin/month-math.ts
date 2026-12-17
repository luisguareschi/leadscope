import { localParts, zonedDayStart } from "../metrics/time-zone.js";

/** Canonical timezone for platform billing, operating costs, and monthly summaries. */
export const PLATFORM_TIME_ZONE = "America/Montevideo";

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function isValidMonth(month: string): boolean {
  return MONTH_RE.test(month);
}

function parseMonth(month: string): { year: number; month: number } {
  if (!MONTH_RE.test(month)) {
    throw new Error(`Invalid month: ${month}`);
  }
  return {
    year: Number(month.slice(0, 4)),
    month: Number(month.slice(5, 7)),
  };
}

export function currentMonthInTz(now: Date, tz: string): string {
  return localParts(now, tz).dateStr.slice(0, 7);
}

export function prevMonth(month: string): string {
  const { year, month: m } = parseMonth(month);
  if (m === 1) return `${year - 1}-12`;
  return `${year}-${String(m - 1).padStart(2, "0")}`;
}

export function nextMonth(month: string): string {
  const { year, month: m } = parseMonth(month);
  if (m === 12) return `${year + 1}-01`;
  return `${year}-${String(m + 1).padStart(2, "0")}`;
}

/** Returns `count` consecutive calendar months ending at `endMonth`, oldest first. */
export function recentMonths(endMonth: string, count: number): string[] {
  parseMonth(endMonth);
  if (count <= 0) return [];
  const months: string[] = [];
  let cursor = endMonth;
  for (let i = 0; i < count; i += 1) {
    months.push(cursor);
    cursor = prevMonth(cursor);
  }
  return months.reverse();
}

/**
 * Returns consecutive calendar months from `startMonth` through `endMonth` inclusive
 * (oldest first), bounded to at most the latest `maxMonths` months ending at `endMonth`.
 */
export function monthsRange(
  startMonth: string,
  endMonth: string,
  maxMonths = 12,
): string[] {
  parseMonth(startMonth);
  parseMonth(endMonth);
  if (startMonth > endMonth || maxMonths <= 0) return [];
  const months: string[] = [];
  let cursor = endMonth;
  while (cursor >= startMonth && months.length < maxMonths) {
    months.push(cursor);
    if (cursor === startMonth) break;
    cursor = prevMonth(cursor);
  }
  return months.reverse();
}

export function daysInMonth(month: string): number {
  const { year, month: m } = parseMonth(month);
  return new Date(Date.UTC(year, m, 0)).getUTCDate();
}

/** Inclusive UTC start and exclusive UTC end of a calendar month in `tz`. */
export function monthBoundsUtc(
  month: string,
  tz: string,
): { start: Date; end: Date } {
  parseMonth(month);
  return {
    start: zonedDayStart(`${month}-01`, tz),
    end: zonedDayStart(`${nextMonth(month)}-01`, tz),
  };
}

/** UTC instant for the due date of a monthly charge on `billingDay` (1..28) in `tz`. */
export function billingDueDate(
  month: string,
  billingDay: number,
  tz: string,
): Date {
  const maxDay = Math.min(28, daysInMonth(month));
  const clampedDay = Math.max(1, Math.min(maxDay, Math.floor(billingDay)));
  return zonedDayStart(`${month}-${String(clampedDay).padStart(2, "0")}`, tz);
}

/** UTC instant for the last calendar day of `month` in `tz` (e.g. 28/29/30/31). */
export function monthEndDueDate(month: string, tz: string): Date {
  const lastDay = daysInMonth(month);
  return zonedDayStart(`${month}-${String(lastDay).padStart(2, "0")}`, tz);
}

/**
 * Resolves the calendar date (`YYYY-MM-DD`) of a stored dueDate.
 * Date-only UTC midnights (00:00:00Z) preserve their UTC calendar date so
 * they do not shift backward into the previous day in negative-offset zones.
 */
function dueDateCalendarStr(dueDate: Date, tz: string): string {
  if (
    dueDate.getUTCHours() === 0 &&
    dueDate.getUTCMinutes() === 0 &&
    dueDate.getUTCSeconds() === 0 &&
    dueDate.getUTCMilliseconds() === 0
  ) {
    return dueDate.toISOString().slice(0, 10);
  }
  return localParts(dueDate, tz).dateStr;
}

/**
 * A charge is overdue only while `pending`:
 * - If `dueDate` is set, overdue once today's calendar date in `tz` is strictly after `dueDate`.
 * - Otherwise, overdue if the charge's `month` is strictly before the current month in `tz`.
 */
export function isChargeOverdue(
  charge: { status: string; month: string; dueDate?: Date | null },
  now: Date,
  tz: string,
): boolean {
  if (charge.status !== "pending") return false;
  const todayStr = localParts(now, tz).dateStr;
  if (charge.dueDate) {
    return todayStr > dueDateCalendarStr(charge.dueDate, tz);
  }
  return charge.month < todayStr.slice(0, 7);
}

export type CostSchedule = {
  frequency: "monthly" | "yearly" | "one_time";
  amountCents: number;
  startMonth: string;
  endMonth: string | null;
};

export function isCostActiveInMonth(
  cost: Pick<CostSchedule, "frequency" | "startMonth" | "endMonth">,
  month: string,
): boolean {
  if (cost.frequency === "one_time") {
    return cost.startMonth === month;
  }
  return cost.startMonth <= month && (!cost.endMonth || month <= cost.endMonth);
}

/** Monthly amortized USD cents for a platform cost in `month`. */
export function monthlyCostCentsForMonth(
  cost: CostSchedule,
  month: string,
): number {
  if (!isCostActiveInMonth(cost, month)) return 0;
  if (cost.frequency === "yearly") {
    return Math.round(cost.amountCents / 12);
  }
  return cost.amountCents;
}
