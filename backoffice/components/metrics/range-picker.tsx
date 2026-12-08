"use client";

import { useEffect, useRef } from "react";
import { CustomRangePopover } from "@/components/metrics/custom-range-popover";
import { Button } from "@/components/ui/button";
import {
  RANGE_PRESETS,
  type CustomDateRange,
  type MetricsRangeSelection,
} from "@/lib/metrics-format";

export function RangePicker({
  value,
  activeRange,
  timeZone,
  onChange,
}: {
  value: MetricsRangeSelection;
  activeRange?: CustomDateRange;
  timeZone: string;
  onChange: (value: MetricsRangeSelection) => void;
}) {
  const stripRef = useRef<HTMLDivElement>(null);
  const selectedKey =
    value.kind === "custom" ? `custom:${value.from}:${value.to}` : value.preset;

  // Below `sm` the presets are one scrollable strip, so keep the chosen one in view.
  // Scrolls the strip only, never the page.
  useEffect(() => {
    const strip = stripRef.current;
    const button = strip?.querySelector<HTMLElement>('[data-active="true"]');
    if (!strip || !button || strip.scrollWidth <= strip.clientWidth) return;
    const stripBox = strip.getBoundingClientRect();
    const buttonBox = button.getBoundingClientRect();
    const gutter = 16;
    if (buttonBox.left < stripBox.left + gutter) {
      strip.scrollBy({
        left: buttonBox.left - stripBox.left - gutter,
        behavior: "smooth",
      });
    } else if (buttonBox.right > stripBox.right - gutter) {
      strip.scrollBy({
        left: buttonBox.right - stripBox.right + gutter,
        behavior: "smooth",
      });
    }
  }, [selectedKey]);

  return (
    <div
      ref={stripRef}
      role="group"
      aria-label="Período"
      className="scrollbar-none scroll-fade-x -mx-4 flex flex-nowrap gap-1.5 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0"
    >
      {RANGE_PRESETS.map((preset) => {
        const selected = value.kind === "preset" && value.preset === preset.id;
        return (
          <Button
            key={preset.id}
            type="button"
            size="sm"
            variant={selected ? "default" : "outline"}
            aria-pressed={selected}
            data-active={selected || undefined}
            className="shrink-0"
            onClick={() => onChange({ kind: "preset", preset: preset.id })}
          >
            {preset.label}
          </Button>
        );
      })}
      <CustomRangePopover
        selection={value}
        activeRange={activeRange}
        timeZone={timeZone}
        onApply={onChange}
      />
    </div>
  );
}
