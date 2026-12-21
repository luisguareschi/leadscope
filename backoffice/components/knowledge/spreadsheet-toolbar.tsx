"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import {
  useXlsxViewer,
  useXlsxViewerEditing,
  useXlsxViewerLayout,
  useXlsxViewerSelection,
  useXlsxViewerZoom,
  type XlsxCellAddress,
  type XlsxCellStyleInput,
} from "@extend-ai/react-xlsx";
import {
  AlignCenterIcon,
  AlignLeftIcon,
  AlignRightIcon,
  BaselineIcon,
  BoldIcon,
  ChevronDownIcon,
  HashIcon,
  ItalicIcon,
  MinusIcon,
  PaintBucketIcon,
  PlusIcon,
  Redo2Icon,
  SnowflakeIcon,
  TableCellsMergeIcon,
  Undo2Icon,
  WrapTextIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Separator } from "@/components/ui/separator";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { SpreadsheetCapabilities } from "./spreadsheet-model";

type NumberFormatOption = {
  label: string;
  preview: string;
  style: XlsxCellStyleInput;
};

const NUMBER_FORMATS: NumberFormatOption[] = [
  {
    label: "General",
    preview: "1234",
    style: { numberFormat: { formatType: "general" } },
  },
  {
    label: "Moneda ($)",
    preview: "$1.234,50",
    style: {
      numberFormat: { formatType: "custom", formatString: "$#,##0.00" },
    },
  },
  {
    label: "Número",
    preview: "1.234,50",
    style: {
      numberFormat: { formatType: "custom", formatString: "#,##0.00" },
    },
  },
  {
    label: "Porcentaje (%)",
    preview: "12,5%",
    style: {
      numberFormat: { formatType: "custom", formatString: "0.0%" },
    },
  },
  {
    label: "Fecha",
    preview: "21/12/2026",
    style: {
      numberFormat: { formatType: "custom", formatString: "dd/mm/yyyy" },
    },
  },
];

type ColorSwatch = {
  label: string;
  hex: string;
};

const FILL_SWATCHES: ColorSwatch[] = [
  { label: "Blanco", hex: "FFFFFF" },
  { label: "Gris suave", hex: "F3F4F6" },
  { label: "Amarillo suave", hex: "FEF3C7" },
  { label: "Verde suave", hex: "DCFCE7" },
  { label: "Azul suave", hex: "DBEAFE" },
  { label: "Índigo suave", hex: "E0E7FF" },
  { label: "Rosa suave", hex: "FCE7F3" },
  { label: "Rojo suave", hex: "FEE2E2" },
  { label: "Naranja suave", hex: "FFEDD5" },
  { label: "Gris medio", hex: "D1D5DB" },
];

const TEXT_SWATCHES: ColorSwatch[] = [
  { label: "Negro", hex: "111827" },
  { label: "Gris oscuro", hex: "4B5563" },
  { label: "Gris", hex: "6B7280" },
  { label: "Rojo", hex: "DC2626" },
  { label: "Naranja", hex: "EA580C" },
  { label: "Ámbar", hex: "B45309" },
  { label: "Verde", hex: "15803D" },
  { label: "Azul", hex: "1D4ED8" },
  { label: "Índigo", hex: "4338CA" },
  { label: "Violeta", hex: "7E22CE" },
];

type ActiveCellStyleSnapshot = {
  bold: boolean;
  italic: boolean;
  horizontal: string | null;
  wrapText: boolean;
};

const EMPTY_STYLE: ActiveCellStyleSnapshot = {
  bold: false,
  italic: false,
  horizontal: null,
  wrapText: false,
};

type RawCellSnapshot = {
  text: string;
  isTextValue: boolean;
  isTextFormatted: boolean;
};

const EMPTY_RAW_CELL: RawCellSnapshot = {
  text: "",
  isTextValue: false,
  isTextFormatted: false,
};

const decimalSeparatorCache = new Map<string, string>();

function getLocaleDecimalSeparator(locale: string): string {
  const cached = decimalSeparatorCache.get(locale);
  if (cached) return cached;
  const separator =
    new Intl.NumberFormat(locale)
      .formatToParts(1.1)
      .find((part) => part.type === "decimal")?.value ?? ".";
  decimalSeparatorCache.set(locale, separator);
  return separator;
}

function readRawCellSnapshot(
  getActiveWorksheet: ReturnType<typeof useXlsxViewer>["getActiveWorksheet"],
  activeCell: XlsxCellAddress | null,
  formula: string,
  locale: string,
  fallbackDisplayValue: () => string,
): RawCellSnapshot {
  if (!activeCell) return EMPTY_RAW_CELL;

  let worksheet: ReturnType<typeof getActiveWorksheet> = null;
  let isTextFormatted = false;
  try {
    worksheet = getActiveWorksheet();
    if (worksheet) {
      const style = worksheet.getCellStyleAt(activeCell.row, activeCell.col) as
        | { numberFormat?: { formatString?: string; id?: number } }
        | null
        | undefined;
      isTextFormatted =
        style?.numberFormat?.formatString === "@" ||
        style?.numberFormat?.id === 49;
    }
  } catch {
    worksheet = null;
  }

  if (formula) {
    return {
      text: formula.startsWith("=") ? formula : `=${formula}`,
      isTextValue: false,
      isTextFormatted,
    };
  }

  if (!worksheet) {
    return {
      text: fallbackDisplayValue(),
      isTextValue: false,
      isTextFormatted,
    };
  }

  try {
    const cellValue = worksheet.getCellAt(activeCell.row, activeCell.col);
    try {
      if (!cellValue || cellValue.is_empty) {
        return { text: "", isTextValue: false, isTextFormatted };
      }
      if (cellValue.is_number) {
        const numeric = cellValue.asNumber();
        const decimal = getLocaleDecimalSeparator(locale);
        return {
          text:
            numeric !== undefined
              ? String(numeric).replace(".", decimal)
              : cellValue.toString(),
          isTextValue: false,
          isTextFormatted,
        };
      }
      if (cellValue.is_text) {
        return {
          text: cellValue.asText() ?? cellValue.toString(),
          isTextValue: true,
          isTextFormatted,
        };
      }
      return {
        text: cellValue.toString(),
        isTextValue: false,
        isTextFormatted,
      };
    } finally {
      cellValue?.free?.();
    }
  } catch {
    return {
      text: fallbackDisplayValue(),
      isTextValue: false,
      isTextFormatted,
    };
  }
}

function readActiveCellStyle(
  getActiveWorksheet: ReturnType<typeof useXlsxViewer>["getActiveWorksheet"],
  activeCell: XlsxCellAddress | null,
): ActiveCellStyleSnapshot {
  if (!activeCell) return EMPTY_STYLE;
  try {
    const worksheet = getActiveWorksheet();
    if (!worksheet) return EMPTY_STYLE;
    const raw = worksheet.getCellStyleAt(activeCell.row, activeCell.col) as
      | {
          font?: { bold?: boolean; italic?: boolean };
          alignment?: { horizontal?: string; wrapText?: boolean };
        }
      | null
      | undefined;
    if (!raw) return EMPTY_STYLE;
    return {
      bold: Boolean(raw.font?.bold),
      italic: Boolean(raw.font?.italic),
      horizontal: raw.alignment?.horizontal ?? null,
      wrapText: Boolean(raw.alignment?.wrapText),
    };
  } catch {
    return EMPTY_STYLE;
  }
}

function ToolbarIconButton({
  label,
  active = false,
  disabled = false,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            disabled={disabled}
            aria-label={label}
            aria-pressed={active ? true : undefined}
            className={cn(
              "size-7 rounded-md [&_svg:not([class*='size-'])]:size-3.5",
              active && "bg-muted text-foreground dark:bg-accent",
            )}
            onClick={onClick}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

export function SpreadsheetToolbar({
  capabilities,
}: {
  capabilities: SpreadsheetCapabilities;
}) {
  const controller = useXlsxViewer();
  const editing = useXlsxViewerEditing();
  const selection = useXlsxViewerSelection();
  const zoom = useXlsxViewerZoom();
  const layout = useXlsxViewerLayout();

  const [fillOpen, setFillOpen] = useState(false);
  const [textColorOpen, setTextColorOpen] = useState(false);
  const [draft, setDraft] = useState<{ key: string; value: string } | null>(
    null,
  );
  const skipNextBlurCommitRef = useRef(false);

  const disabled =
    controller.isLoading || Boolean(controller.error) || editing.readOnly;
  const hasTarget = Boolean(
    selection.activeCell ||
    selection.selection ||
    selection.selectionRanges.length > 0,
  );
  const formatDisabled = disabled || !hasTarget;

  const cellStyle = capabilities.supportsFormatting
    ? readActiveCellStyle(controller.getActiveWorksheet, selection.activeCell)
    : EMPTY_STYLE;

  const applyStyle = (style: XlsxCellStyleInput) => {
    if (formatDisabled) return;
    if (selection.selectionRanges.length > 0) {
      editing.setRangeStyle(selection.selectionRanges, style);
    } else if (selection.selection) {
      editing.setRangeStyle(selection.selection, style);
    } else if (selection.activeCell) {
      editing.setSelectedCellStyle(style);
    }
  };

  // Formula bar value synchronized with active cell or chart series without useEffect.
  const chartFormulaTarget =
    editing.selectedFormulaTarget?.kind === "chartSeries"
      ? editing.selectedFormulaTarget
      : null;
  const activeFormula = chartFormulaTarget
    ? editing.selectedFormula
    : selection.activeCell
      ? editing.getCellFormula(selection.activeCell)
      : "";
  const rawCell = chartFormulaTarget
    ? { text: activeFormula, isTextValue: false, isTextFormatted: false }
    : readRawCellSnapshot(
        controller.getActiveWorksheet,
        selection.activeCell,
        activeFormula,
        controller.locale,
        () => editing.getCellDisplayValue(selection.activeCell),
      );
  const cellText = rawCell.text;

  const selectionKey = chartFormulaTarget
    ? `chart:${chartFormulaTarget.chartId}:${chartFormulaTarget.seriesIndex}:${controller.revision}`
    : selection.activeCell
      ? `${controller.activeSheet?.workbookSheetIndex ?? 0}:${selection.activeCell.row}:${selection.activeCell.col}:${controller.revision}`
      : "none";

  const isEditingBar = draft !== null && draft.key === selectionKey;
  const formulaInputValue = isEditingBar ? draft.value : cellText;
  const canEditFormulaBar =
    capabilities.editable &&
    !disabled &&
    (Boolean(selection.activeCell) || chartFormulaTarget !== null);

  const commitFormulaBar = (nextValue: string) => {
    setDraft(null);
    if (!canEditFormulaBar || nextValue === cellText) return;
    if (chartFormulaTarget) {
      editing.setSelectedFormula(nextValue);
      return;
    }
    if (nextValue === "") {
      editing.setSelectedCellValue("");
      return;
    }
    if (!capabilities.supportsFormatting) {
      // In CSV/TSV mode every cell is plain text; prefixing "'" prevents number/formula coercion
      // and react-xlsx strips the single leading apostrophe before storing the literal string.
      const literal =
        rawCell.isTextFormatted && !nextValue.startsWith("'")
          ? nextValue
          : `'${nextValue}`;
      editing.setSelectedCellValue(
        literal === rawCell.text && !nextValue.startsWith("'")
          ? nextValue
          : literal,
      );
      return;
    }
    if (nextValue.startsWith("'")) {
      editing.setSelectedCellValue(nextValue);
      return;
    }
    if (rawCell.isTextFormatted) {
      editing.setSelectedCellValue(nextValue);
      return;
    }
    const trimmed = nextValue.trim();
    if (trimmed.startsWith("=")) {
      editing.setSelectedFormula(trimmed);
      return;
    }
    editing.setSelectedCellValue(nextValue);
  };

  const onFormulaKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      skipNextBlurCommitRef.current = true;
      commitFormulaBar(formulaInputValue);
      event.currentTarget.blur();
    } else if (event.key === "Escape") {
      event.preventDefault();
      skipNextBlurCommitRef.current = true;
      setDraft(null);
      event.currentTarget.blur();
    }
  };

  const isFrozen = Boolean(
    layout.frozenPanes &&
    (layout.frozenPanes.row > 0 || layout.frozenPanes.col > 0),
  );

  return (
    <div className="shrink-0 bg-background">
      <div
        role="toolbar"
        aria-label="Herramientas de hoja de cálculo"
        className="flex min-h-10 flex-wrap items-center gap-1 border-b border-border/60 px-3 py-1 sm:px-4"
      >
        {capabilities.editable ? (
          <div className="flex items-center gap-0.5">
            <ToolbarIconButton
              label="Deshacer"
              disabled={disabled || !editing.canUndo}
              onClick={editing.undo}
            >
              <Undo2Icon />
            </ToolbarIconButton>
            <ToolbarIconButton
              label="Rehacer"
              disabled={disabled || !editing.canRedo}
              onClick={editing.redo}
            >
              <Redo2Icon />
            </ToolbarIconButton>
          </div>
        ) : null}

        {capabilities.supportsFormatting ? (
          <>
            <Separator orientation="vertical" className="mx-1 h-4" />

            <div className="flex items-center gap-0.5">
              <ToolbarIconButton
                label="Negrita"
                active={cellStyle.bold}
                disabled={formatDisabled}
                onClick={() => applyStyle({ font: { bold: !cellStyle.bold } })}
              >
                <BoldIcon />
              </ToolbarIconButton>
              <ToolbarIconButton
                label="Cursiva"
                active={cellStyle.italic}
                disabled={formatDisabled}
                onClick={() =>
                  applyStyle({ font: { italic: !cellStyle.italic } })
                }
              >
                <ItalicIcon />
              </ToolbarIconButton>
            </div>

            <Separator orientation="vertical" className="mx-1 h-4" />

            <div className="flex items-center gap-0.5">
              <ToolbarIconButton
                label="Alinear a la izquierda"
                active={cellStyle.horizontal === "left"}
                disabled={formatDisabled}
                onClick={() =>
                  applyStyle({ alignment: { horizontal: "left" } })
                }
              >
                <AlignLeftIcon />
              </ToolbarIconButton>
              <ToolbarIconButton
                label="Centrar"
                active={cellStyle.horizontal === "center"}
                disabled={formatDisabled}
                onClick={() =>
                  applyStyle({ alignment: { horizontal: "center" } })
                }
              >
                <AlignCenterIcon />
              </ToolbarIconButton>
              <ToolbarIconButton
                label="Alinear a la derecha"
                active={cellStyle.horizontal === "right"}
                disabled={formatDisabled}
                onClick={() =>
                  applyStyle({ alignment: { horizontal: "right" } })
                }
              >
                <AlignRightIcon />
              </ToolbarIconButton>
              <ToolbarIconButton
                label="Ajustar texto"
                active={cellStyle.wrapText}
                disabled={formatDisabled}
                onClick={() =>
                  applyStyle({ alignment: { wrapText: !cellStyle.wrapText } })
                }
              >
                <WrapTextIcon />
              </ToolbarIconButton>
            </div>

            <Separator orientation="vertical" className="mx-1 h-4" />

            <DropdownMenu>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <DropdownMenuTrigger
                      render={
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          disabled={formatDisabled}
                          aria-label="Formato de número"
                          className="h-7 gap-1 rounded-md px-2 text-xs text-muted-foreground hover:text-foreground"
                        />
                      }
                    />
                  }
                >
                  <HashIcon className="size-3.5" />
                  <span className="hidden sm:inline">Formato</span>
                  <ChevronDownIcon className="size-3 opacity-60" />
                </TooltipTrigger>
                <TooltipContent side="bottom">Formato de número</TooltipContent>
              </Tooltip>
              <DropdownMenuContent align="start" className="min-w-44">
                {NUMBER_FORMATS.map((option) => (
                  <DropdownMenuItem
                    key={option.label}
                    onClick={() => applyStyle(option.style)}
                  >
                    <span className="flex-1">{option.label}</span>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {option.preview}
                    </span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>

            <DropdownMenu open={fillOpen} onOpenChange={setFillOpen}>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <DropdownMenuTrigger
                      render={
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          disabled={formatDisabled}
                          aria-label="Color de relleno"
                          className="h-7 gap-0.5 rounded-md px-1.5"
                        />
                      }
                    />
                  }
                >
                  <PaintBucketIcon className="size-3.5" />
                  <ChevronDownIcon className="size-3 opacity-60" />
                </TooltipTrigger>
                <TooltipContent side="bottom">Color de relleno</TooltipContent>
              </Tooltip>
              <DropdownMenuContent align="start" className="w-44 p-2">
                <p className="mb-1.5 px-0.5 text-[11px] font-medium text-muted-foreground">
                  Color de relleno
                </p>
                <div className="grid grid-cols-5 gap-1.5">
                  {FILL_SWATCHES.map((swatch) => (
                    <button
                      key={swatch.hex}
                      type="button"
                      title={swatch.label}
                      aria-label={swatch.label}
                      className="size-6 rounded-md border border-border/80 transition-transform hover:scale-110 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      style={{ backgroundColor: `#${swatch.hex}` }}
                      onClick={() => {
                        applyStyle({
                          fill: {
                            fillType: "solid",
                            color: { colorType: "rgb", hex: swatch.hex },
                          },
                        });
                        setFillOpen(false);
                      }}
                    />
                  ))}
                </div>
                <DropdownMenuSeparator className="my-2" />
                <button
                  type="button"
                  className="flex w-full items-center justify-center rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
                  onClick={() => {
                    applyStyle({ fill: { fillType: "none" } });
                    setFillOpen(false);
                  }}
                >
                  Sin relleno
                </button>
              </DropdownMenuContent>
            </DropdownMenu>

            <DropdownMenu open={textColorOpen} onOpenChange={setTextColorOpen}>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <DropdownMenuTrigger
                      render={
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          disabled={formatDisabled}
                          aria-label="Color de texto"
                          className="h-7 gap-0.5 rounded-md px-1.5"
                        />
                      }
                    />
                  }
                >
                  <BaselineIcon className="size-3.5" />
                  <ChevronDownIcon className="size-3 opacity-60" />
                </TooltipTrigger>
                <TooltipContent side="bottom">Color de texto</TooltipContent>
              </Tooltip>
              <DropdownMenuContent align="start" className="w-44 p-2">
                <p className="mb-1.5 px-0.5 text-[11px] font-medium text-muted-foreground">
                  Color de texto
                </p>
                <div className="grid grid-cols-5 gap-1.5">
                  {TEXT_SWATCHES.map((swatch) => (
                    <button
                      key={swatch.hex}
                      type="button"
                      title={swatch.label}
                      aria-label={swatch.label}
                      className="size-6 rounded-md border border-border/80 transition-transform hover:scale-110 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      style={{ backgroundColor: `#${swatch.hex}` }}
                      onClick={() => {
                        applyStyle({
                          font: {
                            color: { colorType: "rgb", hex: swatch.hex },
                          },
                        });
                        setTextColorOpen(false);
                      }}
                    />
                  ))}
                </div>
                <DropdownMenuSeparator className="my-2" />
                <button
                  type="button"
                  className="flex w-full items-center justify-center rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
                  onClick={() => {
                    applyStyle({
                      font: { color: { colorType: "auto" } },
                    });
                    setTextColorOpen(false);
                  }}
                >
                  Automático
                </button>
              </DropdownMenuContent>
            </DropdownMenu>

            <Separator orientation="vertical" className="mx-1 h-4" />

            <DropdownMenu>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <DropdownMenuTrigger
                      render={
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          disabled={formatDisabled}
                          aria-label="Combinar celdas"
                          className="h-7 gap-0.5 rounded-md px-1.5"
                        />
                      }
                    />
                  }
                >
                  <TableCellsMergeIcon className="size-3.5" />
                  <ChevronDownIcon className="size-3 opacity-60" />
                </TooltipTrigger>
                <TooltipContent side="bottom">Combinar celdas</TooltipContent>
              </Tooltip>
              <DropdownMenuContent align="start" className="min-w-48">
                <DropdownMenuItem
                  onClick={() => editing.mergeSelection("center")}
                >
                  Combinar y centrar
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => editing.mergeSelection("cells")}
                >
                  Combinar celdas
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => editing.mergeSelection("across")}
                >
                  Combinar horizontalmente
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => editing.unmergeSelection()}>
                  Separar celdas
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            <ToolbarIconButton
              label={
                isFrozen
                  ? "Quitar inmovilización de paneles"
                  : "Inmovilizar paneles"
              }
              active={isFrozen}
              disabled={
                disabled ||
                layout.canChangeFreezePanes === false ||
                (!isFrozen && !layout.canFreezePanes)
              }
              onClick={() => {
                if (isFrozen) layout.unfreezePanes();
                else layout.freezePanes();
              }}
            >
              <SnowflakeIcon />
            </ToolbarIconButton>
          </>
        ) : null}

        <div className="ml-auto flex items-center gap-0.5">
          <ToolbarIconButton
            label="Alejar"
            disabled={controller.isLoading || !zoom.canZoomOut}
            onClick={zoom.zoomOut}
          >
            <MinusIcon />
          </ToolbarIconButton>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={controller.isLoading}
                  aria-label="Restablecer zoom"
                  className="h-7 min-w-12 rounded-md px-1.5 font-mono text-xs tabular-nums text-muted-foreground hover:text-foreground"
                  onClick={zoom.resetZoom}
                />
              }
            >
              {Math.round(zoom.zoomScale)}%
            </TooltipTrigger>
            <TooltipContent side="bottom">Restablecer zoom</TooltipContent>
          </Tooltip>
          <ToolbarIconButton
            label="Acercar"
            disabled={controller.isLoading || !zoom.canZoomIn}
            onClick={zoom.zoomIn}
          >
            <PlusIcon />
          </ToolbarIconButton>
        </div>
      </div>

      <div className="flex h-9 items-center gap-2 border-b border-border/60 bg-background px-3 sm:px-4">
        <span
          title="Celda seleccionada"
          className="inline-flex h-6 min-w-13 shrink-0 items-center justify-center rounded-md border border-border/70 bg-muted/40 px-2 font-mono text-xs font-medium text-muted-foreground tabular-nums"
        >
          {selection.selectedRangeAddress ?? selection.activeCellAddress ?? "—"}
        </span>
        <span
          aria-hidden
          className="shrink-0 font-serif text-xs font-semibold text-muted-foreground/80 italic select-none"
        >
          fx
        </span>
        <input
          type="text"
          aria-label="Barra de fórmulas"
          readOnly={!canEditFormulaBar}
          value={formulaInputValue}
          placeholder={
            !selection.activeCell && !chartFormulaTarget
              ? "Selecciona una celda…"
              : capabilities.editable
                ? capabilities.supportsFormatting
                  ? "Escribe un valor o fórmula (=SUM…)"
                  : "Escribe un valor…"
                : ""
          }
          className={cn(
            "h-7 min-w-0 flex-1 rounded-md bg-transparent px-2 font-mono text-xs text-foreground outline-none placeholder:font-sans placeholder:text-muted-foreground/60",
            canEditFormulaBar
              ? "focus:bg-muted/40 focus:ring-1 focus:ring-ring/50"
              : "cursor-default text-muted-foreground",
          )}
          onChange={(event) => {
            if (!canEditFormulaBar) return;
            setDraft({ key: selectionKey, value: event.target.value });
          }}
          onKeyDown={onFormulaKeyDown}
          onBlur={() => {
            if (skipNextBlurCommitRef.current) {
              skipNextBlurCommitRef.current = false;
              return;
            }
            if (isEditingBar) commitFormulaBar(draft.value);
          }}
        />
      </div>
    </div>
  );
}
