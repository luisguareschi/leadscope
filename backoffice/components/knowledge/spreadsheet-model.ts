import type { XlsxViewerMessages } from "@extend-ai/react-xlsx";
import type { KnowledgeFile } from "@/lib/types";

export type SpreadsheetMode = "xlsx-editable" | "csv-editable" | "readonly";
export type CreatableSpreadsheetFormat = "xlsx" | "csv";

export type SpreadsheetCapabilities = {
  mode: SpreadsheetMode;
  editable: boolean;
  /** True only for native `.xlsx` workbooks where Excel styles persist on save. */
  supportsFormatting: boolean;
  /** True only for multi-sheet `.xlsx` workbooks; hidden for flat CSV/TSV and read-only files. */
  supportsSheets: boolean;
  /** Short Spanish reason shown when the workbook opens in read-only mode. */
  readonlyReason: string | null;
};

/** Capabilities for a newly created blank spreadsheet in Conocimiento. */
export function createSpreadsheetCapabilities(
  format: CreatableSpreadsheetFormat,
): SpreadsheetCapabilities {
  if (format === "xlsx") {
    return {
      mode: "xlsx-editable",
      editable: true,
      supportsFormatting: true,
      supportsSheets: true,
      readonlyReason: null,
    };
  }
  return {
    mode: "csv-editable",
    editable: true,
    supportsFormatting: false,
    supportsSheets: false,
    readonlyReason: null,
  };
}

/**
 * Classifies a Conocimiento file for the spreadsheet workspace.
 * Returns `null` when the file is not a spreadsheet or has no stored original binary
 * (so the workspace falls back to `KnowledgeFileViewerPane`).
 */
export function spreadsheetCapabilities(
  file: Pick<KnowledgeFile, "format" | "name" | "hasFile">,
): SpreadsheetCapabilities | null {
  if (!file.hasFile) return null;

  const lowerName = file.name.trim().toLowerCase();
  const format = file.format.toLowerCase();

  if (lowerName.endsWith(".xlsm") || format === "xlsm") {
    return {
      mode: "readonly",
      editable: false,
      supportsFormatting: false,
      supportsSheets: false,
      readonlyReason: "Solo lectura (.xlsm con macros)",
    };
  }

  if (format === "xlsx") {
    return {
      mode: "xlsx-editable",
      editable: true,
      supportsFormatting: true,
      supportsSheets: true,
      readonlyReason: null,
    };
  }

  if (format === "csv") {
    return {
      mode: "csv-editable",
      editable: true,
      supportsFormatting: false,
      supportsSheets: false,
      readonlyReason: null,
    };
  }

  if (format === "xls") {
    return {
      mode: "readonly",
      editable: false,
      supportsFormatting: false,
      supportsSheets: false,
      readonlyReason: "Solo lectura (Excel 97-2003)",
    };
  }

  if (format === "ods") {
    return {
      mode: "readonly",
      editable: false,
      supportsFormatting: false,
      supportsSheets: false,
      readonlyReason: "Solo lectura (OpenDocument)",
    };
  }

  return null;
}

/** Neutral Spanish (`tú` forms) localization for `@extend-ai/react-xlsx` built-in viewer strings. */
export const SPANISH_XLSX_MESSAGES: Partial<XlsxViewerMessages> = {
  sortAscending: "Ordenar de A a Z",
  sortDescending: "Ordenar de Z a A",
  openMenuForColumn: "Abrir menú de {column}",
  cut: "Cortar",
  copy: "Copiar",
  paste: "Pegar",
  editCell: "Editar celda",
  clearContents: "Borrar contenido",
  undo: "Deshacer",
  redo: "Rehacer",
  mergeAndCenter: "Combinar y centrar",
  mergeAcross: "Combinar horizontalmente",
  mergeCells: "Combinar celdas",
  unmergeCells: "Separar celdas",
  rowHeight: "Alto de fila",
  columnWidth: "Ancho de columna",
  pixels: "Píxeles",
  cancel: "Cancelar",
  ok: "Aceptar",
  hide: "Ocultar",
  unhide: "Mostrar",
  hiddenRowRange: "Filas ocultas {range}",
  hiddenColumnRange: "Columnas ocultas {range}",
  unhideRowRange: "Mostrar filas {range}",
  unhideColumnRange: "Mostrar columnas {range}",
  selectRow: "Seleccionar fila",
  selectColumn: "Seleccionar columna",
  selectAll: "Seleccionar todo",
  showPivotFieldList: "Mostrar lista de campos",
  hidePivotFieldList: "Ocultar lista de campos",
  pivotTableFields: "Campos de tabla dinámica",
  refreshPivotTable: "Actualizar tabla dinámica",
  showPivotDetails: "Mostrar detalles",
  expandPivotGroup: "Expandir grupo",
  collapsePivotGroup: "Contraer grupo",
  contextMenu: "Menú contextual de la hoja de cálculo",
  clipboardCopyUnavailable:
    "No se puede acceder al portapapeles. Usa el atajo de teclado para copiar.",
  clipboardPasteUnavailable:
    "No se puede acceder al portapapeles. Usa el atajo de teclado para pegar.",
  nothingToPaste: "No hay celdas ni texto disponibles para pegar.",
  actionFailed: "No se pudo completar la acción.",
  workbookSheets: "Hojas del libro",
  downloadWorkbook: "Descargar libro",
  zoomIn: "Acercar",
  zoomOut: "Alejar",
  resetZoom: "Restablecer zoom",
  hiddenSheet: "{sheet} (oculta)",
  veryHiddenSheet: "{sheet} (muy oculta)",
  loadingWorkbook: "Cargando hoja de cálculo…",
  emptyWorkbook: "No hay ninguna hoja cargada.",
  loadWorkbookFailed: "No se pudo cargar la hoja de cálculo.",
  fileTooLarge:
    "El tamaño del archivo ({size}) supera el límite permitido de {limit}.",
  largeWorkbook: "Archivo grande detectado",
  deferredLoadDescription:
    "Esta hoja de cálculo pesa {size}. Cargarla puede volver lenta la página por un momento.",
  loadAnyway: "Cargar de todos modos",
  worksheetGrid: "Cuadrícula de la hoja {sheet}",
  workbookGrid: "Cuadrícula de la hoja de cálculo",
  dropdownControl: "Control de lista desplegable",
  listBoxControl: "Control de cuadro de lista",
  scrollbarControl: "Control de barra de desplazamiento",
  spinnerControl: "Control de incremento",
  chart: "Gráfico",
  loadingChart: "Cargando gráfico…",
  loadChartFailed: "No se pudo cargar el gráfico.",
  mapUnavailable: "Los datos del mapa no están disponibles.",
  chartUnavailable: "Este gráfico no se puede mostrar.",
  chartsheetUnavailable: "No hay ningún gráfico disponible en esta hoja.",
};
