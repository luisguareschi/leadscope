"use client";

import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  currentYearMonth,
  formatYearMonth,
  shiftYearMonth,
} from "@/lib/kapso-plans";

export function MonthPicker({
  month,
  onChange,
}: {
  month: string;
  onChange: (next: string) => void;
}) {
  const current = currentYearMonth();
  const isCurrent = month === current;

  return (
    <div className="inline-flex flex-wrap items-center gap-1.5">
      <div className="inline-flex items-center rounded-full bg-card p-1 ring-1 ring-border/60 dark:ring-0">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="rounded-full"
          aria-label="Mes anterior"
          onClick={() => onChange(shiftYearMonth(month, -1))}
        >
          <ChevronLeftIcon />
        </Button>
        <span className="min-w-36 px-2 text-center text-sm font-medium tabular-nums">
          {formatYearMonth(month)}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="rounded-full"
          aria-label="Mes siguiente"
          onClick={() => onChange(shiftYearMonth(month, 1))}
        >
          <ChevronRightIcon />
        </Button>
      </div>
      {!isCurrent ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onChange(current)}
        >
          Mes actual
        </Button>
      ) : null}
    </div>
  );
}
