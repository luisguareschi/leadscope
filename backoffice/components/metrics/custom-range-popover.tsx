"use client";

import { useState, type ReactNode } from "react";
import { Popover } from "@base-ui/react/popover";
import {
  CalendarIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
} from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import {
  formatCompactRangeLabel,
  formatCount,
  formatRangeLabel,
  validateCustomRange,
  zonedToday,
  type CustomDateRange,
  type MetricsRangeSelection,
} from "@/lib/metrics-format";

type DraftSelection =
  | { readonly step: "empty" }
  | { readonly step: "picking-end"; readonly start: string }
  | { readonly step: "complete"; readonly from: string; readonly to: string };

/** `month` is 0-indexed. */
type CalendarMonth = { readonly year: number; readonly month: number };

type Band = CustomDateRange & {
  readonly preview: boolean;
  readonly invalid: boolean;
};

const WEEKDAYS = ["Lu", "Ma", "Mi", "Ju", "Vi", "Sá", "Do"] as const;
const MONTHS = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
] as const;
const YEARS_BACK = 5;
const GRID_CELLS = 42;

const dayLabelFormat = new Intl.DateTimeFormat("es", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

function isoDay(year: number, month: number, day: number): string {
  const yyyy = String(year).padStart(4, "0");
  const mm = String(month + 1).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function monthOf(date: string): CalendarMonth {
  return {
    year: Number(date.slice(0, 4)),
    month: Number(date.slice(5, 7)) - 1,
  };
}

function monthIndex({ year, month }: CalendarMonth): number {
  return year * 12 + month;
}

function shiftMonth(value: CalendarMonth, delta: number): CalendarMonth {
  const index = monthIndex(value) + delta;
  return { year: Math.floor(index / 12), month: index % 12 };
}

/** Monday first, always six rows so two months side by side line up. */
function monthCells({ year, month }: CalendarMonth): (string | null)[] {
  const lead = (new Date(Date.UTC(year, month, 1)).getUTCDay() + 6) % 7;
  const length = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return Array.from({ length: GRID_CELLS }, (_, index) => {
    const day = index - lead + 1;
    return day >= 1 && day <= length ? isoDay(year, month, day) : null;
  });
}

function dayLabel(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  return dayLabelFormat.format(new Date(Date.UTC(year, month - 1, day)));
}

function daysLabel(days: number): string {
  return days === 1 ? "1 día" : `${formatCount(days)} días`;
}

function orderedRange(a: string, b: string): CustomDateRange {
  return a <= b ? { from: a, to: b } : { from: b, to: a };
}

function initialDraft(
  selection: MetricsRangeSelection,
  activeRange: CustomDateRange | undefined,
): DraftSelection {
  if (selection.kind === "custom") {
    return { step: "complete", from: selection.from, to: selection.to };
  }
  if (activeRange) {
    return { step: "complete", from: activeRange.from, to: activeRange.to };
  }
  return { step: "empty" };
}

function bandFor(draft: DraftSelection, hovered: string | null): Band | null {
  let range: CustomDateRange;
  let preview = false;
  if (draft.step === "complete") {
    range = draft;
  } else if (draft.step === "picking-end") {
    preview = hovered !== null;
    range = orderedRange(draft.start, hovered ?? draft.start);
  } else {
    return null;
  }
  const invalid = !validateCustomRange(range.from, range.to).ok;
  return { from: range.from, to: range.to, preview, invalid };
}

function statusFor(
  draft: DraftSelection,
  hovered: string | null,
): { text: string; error: boolean } {
  if (draft.step === "empty") {
    return { text: "Elige las fechas del período.", error: false };
  }
  if (draft.step === "picking-end" && hovered === null) {
    return { text: "Elige la fecha final o repite el día.", error: false };
  }
  const range =
    draft.step === "complete"
      ? draft
      : orderedRange(draft.start, hovered ?? draft.start);
  const validation = validateCustomRange(range.from, range.to);
  if (!validation.ok) return { text: validation.error, error: true };
  return {
    text: `${formatRangeLabel(range.from, range.to)} · ${daysLabel(validation.days)}`,
    error: false,
  };
}

export function CustomRangePopover({
  selection,
  activeRange,
  timeZone,
  onApply,
}: {
  selection: MetricsRangeSelection;
  /** The range on screen, used as the starting draft when a preset is active. */
  activeRange?: CustomDateRange;
  timeZone: string;
  onApply: (selection: MetricsRangeSelection) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DraftSelection>({ step: "empty" });
  const [view, setView] = useState<CalendarMonth>(() =>
    monthOf(zonedToday(timeZone)),
  );
  const [hovered, setHovered] = useState<string | null>(null);

  const today = zonedToday(timeZone);
  const todayMonth = monthOf(today);
  const isCustom = selection.kind === "custom";
  const canGoNext = monthIndex(view) < monthIndex(todayMonth);
  const previous = shiftMonth(view, -1);

  const band = bandFor(draft, hovered);
  const status = statusFor(draft, hovered);
  const committed: CustomDateRange | null =
    draft.step === "complete"
      ? draft
      : draft.step === "picking-end"
        ? { from: draft.start, to: draft.start }
        : null;
  const tentative =
    draft.step === "picking-end" && hovered !== draft.start ? hovered : null;
  const applicable =
    draft.step === "complete" && validateCustomRange(draft.from, draft.to).ok
      ? draft
      : null;

  const baseYears = Array.from(
    { length: YEARS_BACK + 1 },
    (_, index) => todayMonth.year - YEARS_BACK + index,
  );
  const years = baseYears.includes(view.year)
    ? baseYears
    : [...baseYears, view.year].sort((a, b) => a - b);

  const navigateView = (next: CalendarMonth) => {
    setHovered(null);
    setView(monthIndex(next) > monthIndex(todayMonth) ? todayMonth : next);
  };

  const handleOpenChange = (next: boolean) => {
    if (next) {
      const start = initialDraft(selection, activeRange);
      const currentMonth = monthOf(zonedToday(timeZone));
      const target =
        start.step === "complete" ? monthOf(start.to) : currentMonth;
      setDraft(start);
      setView(
        monthIndex(target) > monthIndex(currentMonth) ? currentMonth : target,
      );
      setHovered(null);
    }
    setOpen(next);
  };

  const pick = (day: string) => {
    setHovered(null);
    setDraft((current) =>
      current.step === "picking-end"
        ? { step: "complete", ...orderedRange(current.start, day) }
        : { step: "picking-end", start: day },
    );
  };

  const hover = (day: string) => {
    if (draft.step === "picking-end") setHovered(day);
  };

  const clearHover = () => setHovered(null);

  const pickYear = (year: number) => {
    navigateView({ year, month: view.month });
  };

  const apply = () => {
    if (!applicable) return;
    onApply({ kind: "custom", from: applicable.from, to: applicable.to });
    setOpen(false);
  };

  const grid = (month: CalendarMonth) => (
    <MonthGrid
      month={month}
      today={today}
      band={band}
      committed={committed}
      tentative={tentative}
      onPick={pick}
      onHover={hover}
      onLeave={clearHover}
    />
  );

  return (
    <Popover.Root open={open} onOpenChange={handleOpenChange}>
      <Popover.Trigger
        render={
          <Button
            type="button"
            size="sm"
            variant={isCustom ? "default" : "outline"}
            data-active={isCustom || undefined}
            className="shrink-0"
          />
        }
      >
        <CalendarIcon data-icon="inline-start" className="size-3.5" />
        {selection.kind === "custom"
          ? formatCompactRangeLabel(selection.from, selection.to)
          : "Personalizado"}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          side="bottom"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          className="isolate z-50"
        >
          <Popover.Popup
            aria-label="Elegir período"
            className="max-h-(--available-height) max-w-[calc(100vw-24px)] origin-(--transform-origin) overflow-y-auto rounded-xl bg-popover text-popover-foreground shadow-xl ring-1 ring-border/70 outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95"
          >
            <div className="relative flex gap-6 p-3">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Mes anterior"
                className="absolute top-3 left-3"
                onClick={() => navigateView(previous)}
              >
                <ChevronLeftIcon />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Mes siguiente"
                className="absolute top-3 right-3"
                disabled={!canGoNext}
                onClick={() => navigateView(shiftMonth(view, 1))}
              >
                <ChevronRightIcon />
              </Button>
              <MonthPane className="hidden sm:flex" grid={grid(previous)}>
                <span className="text-sm font-semibold">
                  {MONTHS[previous.month]} {previous.year}
                </span>
              </MonthPane>
              <MonthPane className="flex" grid={grid(view)}>
                <InlineSelect
                  label="Mes"
                  display={MONTHS[view.month]}
                  value={view.month}
                  onChange={(month) => navigateView({ year: view.year, month })}
                >
                  {MONTHS.map((name, month) => (
                    <option
                      key={name}
                      value={month}
                      disabled={
                        monthIndex({ year: view.year, month }) >
                        monthIndex(todayMonth)
                      }
                    >
                      {name}
                    </option>
                  ))}
                </InlineSelect>
                <InlineSelect
                  label="Año"
                  display={String(view.year)}
                  value={view.year}
                  onChange={pickYear}
                >
                  {years.map((year) => (
                    <option key={year} value={year}>
                      {year}
                    </option>
                  ))}
                </InlineSelect>
              </MonthPane>
            </div>
            <div className="flex flex-col gap-2 border-t border-border/70 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <p
                aria-live="polite"
                role={status.error ? "alert" : undefined}
                className={cn(
                  "min-w-0 text-xs tabular-nums",
                  status.error ? "text-destructive" : "text-muted-foreground",
                )}
              >
                {status.text}
              </p>
              <div className="flex shrink-0 justify-end gap-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setOpen(false)}
                >
                  Cancelar
                </Button>
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  disabled={!applicable}
                  onClick={apply}
                >
                  Aplicar
                </Button>
              </div>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function MonthPane({
  className,
  grid,
  children,
}: {
  className: string;
  grid: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={cn("w-66 flex-col gap-2 sm:w-63", className)}>
      <div className="flex h-8 items-center justify-center gap-0.5 px-9 sm:px-8">
        {children}
      </div>
      {grid}
    </div>
  );
}

function InlineSelect({
  label,
  display,
  value,
  onChange,
  children,
}: {
  label: string;
  display: string;
  value: number;
  onChange: (value: number) => void;
  children: ReactNode;
}) {
  return (
    <span className="relative inline-flex h-7 items-center gap-0.5 rounded-md px-2 text-sm font-semibold text-foreground transition-colors hover:bg-muted has-focus-visible:ring-2 has-focus-visible:ring-ring/40 dark:hover:bg-accent">
      <span aria-hidden>{display}</span>
      <ChevronDownIcon aria-hidden className="size-3.5 text-muted-foreground" />
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="absolute inset-0 h-full w-full cursor-pointer text-base opacity-0 outline-none sm:text-sm [&>option]:bg-popover [&>option]:text-popover-foreground"
      >
        {children}
      </select>
    </span>
  );
}

function MonthGrid({
  month,
  today,
  band,
  committed,
  tentative,
  onPick,
  onHover,
  onLeave,
}: {
  month: CalendarMonth;
  today: string;
  band: Band | null;
  committed: CustomDateRange | null;
  tentative: string | null;
  onPick: (day: string) => void;
  onHover: (day: string) => void;
  onLeave: () => void;
}) {
  const cells = monthCells(month);
  const spans = band !== null && band.from < band.to;
  const bandTone = band?.invalid
    ? "bg-destructive/10"
    : band?.preview
      ? "bg-primary/8"
      : "bg-primary/12";

  return (
    <div
      role="group"
      aria-label={`${MONTHS[month.month]} ${month.year}`}
      className="grid grid-cols-7 gap-y-1"
      onPointerLeave={onLeave}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onLeave();
      }}
    >
      {WEEKDAYS.map((weekday) => (
        <span
          key={weekday}
          aria-hidden
          className="flex h-8 items-center justify-center text-xs font-medium text-muted-foreground"
        >
          {weekday}
        </span>
      ))}
      {cells.map((day, index) => {
        if (day === null) {
          return <span key={`pad-${index}`} aria-hidden className="h-9" />;
        }
        const column = index % 7;
        const inBand = spans && band.from <= day && day <= band.to;
        const isEndpoint =
          band !== null && (day === band.from || day === band.to);
        const opensRow =
          day === band?.from || column === 0 || day.endsWith("-01");
        const closesRow =
          day === band?.to || column === 6 || cells[index + 1] == null;
        const disabled = day > today;
        const isToday = day === today;
        const pressed =
          committed !== null && committed.from <= day && day <= committed.to;

        return (
          <div
            key={day}
            className={cn(
              "flex h-9 items-center justify-center",
              inBand && bandTone,
              inBand && opensRow && "rounded-l-full",
              inBand && closesRow && "rounded-r-full",
            )}
          >
            <button
              type="button"
              disabled={disabled}
              aria-label={dayLabel(day)}
              aria-pressed={pressed}
              aria-current={isToday ? "date" : undefined}
              onClick={() => onPick(day)}
              onPointerEnter={(event) => {
                if (event.pointerType !== "touch" && !disabled) onHover(day);
              }}
              onFocus={(event) => {
                if (event.currentTarget.matches(":focus-visible")) onHover(day);
              }}
              className={cn(
                "flex size-9 items-center justify-center rounded-full text-sm tabular-nums transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                isEndpoint
                  ? day === tentative
                    ? "bg-foreground/75 font-semibold text-background"
                    : "bg-foreground font-semibold text-background"
                  : disabled
                    ? "cursor-not-allowed text-muted-foreground/40"
                    : "text-foreground hover:bg-foreground/8",
                isToday &&
                  !isEndpoint &&
                  "font-semibold text-primary ring-1 ring-primary/40",
              )}
            >
              {Number(day.slice(8))}
            </button>
          </div>
        );
      })}
    </div>
  );
}
