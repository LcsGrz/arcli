import { UI_THEME, type UiWidthPreset } from '../theme/theme';

import { colorize, padEndVisible, toneText, visibleWidth } from './text';

/** El panel donde van las filas: una ficha (`sheetPanel`) o el comprobante (`ticketPanel`). */
export type KeyValuePanel = 'sheet' | 'ticket';

export interface RenderKeyValueOptions {
  /** Espacios antes de la etiqueta, para filas que van bajo un subtitulo dentro del panel. */
  readonly indent?: number;
  readonly labelWidth?: number;
  /** El panel que las lleva, que pone el tono de la etiqueta. Por defecto, una ficha. */
  readonly panel?: KeyValuePanel;
}

/**
 * El tono de la etiqueta lo pone el panel, no quien arma las filas (docs/design-system.md, "Un tipo, un componente"):
 * en una ficha, atenuada para que se lea primero el valor; en el comprobante, en negrita, porque es un documento y la
 * etiqueta ordena la lectura.
 */
function styleLabel(label: string, panel: KeyValuePanel): string {
  return panel === 'ticket' ? toneText(label, 'neutral') : colorize(label, 'muted');
}

/**
 * Ancho de la columna de etiquetas en un panel de `preset`: la proporcion del tema para ese ancho
 * (`table.labelColumn`), sin bajar de lo que necesita la etiqueta mas larga. Asi los valores arrancan en la misma
 * columna en todos los paneles del mismo ancho.
 */
export function resolveKeyValueLabelWidth(
  preset: UiWidthPreset,
  rows: ReadonlyArray<readonly [string, ...unknown[]]>,
): number {
  const innerWidth =
    UI_THEME.widths[preset].min -
    (UI_THEME.spacing.panelPadding.left ?? 0) -
    (UI_THEME.spacing.panelPadding.right ?? 0) -
    2;
  const proportionalWidth = Math.round(innerWidth * (UI_THEME.table.labelColumn[preset] / 100));
  const naturalWidth = Math.max(...rows.map(([label]) => visibleWidth(label)), 0);

  return Math.max(naturalWidth, proportionalWidth);
}

export type KeyValueRow = readonly [string, string | number | null | undefined];

function hasValue(row: KeyValueRow): row is readonly [string, string | number] {
  const [, value] = row;

  return value !== null && value !== undefined && value !== '';
}

/**
 * Filas "etiqueta  valor" con el valor en una columna alineada. Sin `labelWidth`, la etiqueta mas larga. Una fila sin
 * valor no se muestra: si tiene que estar igual, quien la arma pone el texto que diga que pasa ("sin CAE"), nunca "N/D".
 */
export function renderKeyValueRows(rows: readonly KeyValueRow[], options: RenderKeyValueOptions = {}): string[] {
  const shown = rows.filter(hasValue);
  const labelWidth = options.labelWidth ?? Math.max(...shown.map(([label]) => visibleWidth(label)), 0);
  const indent = ' '.repeat(options.indent ?? 0);
  const gap = ' '.repeat(UI_THEME.table.gap);

  return shown.map(([label, value]) => {
    const styledLabel = styleLabel(padEndVisible(label, labelWidth), options.panel ?? 'sheet');

    return `${indent}${styledLabel}${gap}${String(value)}`;
  });
}

/** Un grupo de filas con su título, como "Comprobantes · testing" en `arcli datos`. */
export interface KeyValueSection {
  readonly rows: readonly KeyValueRow[];
  readonly title: string;
}

/** Sangría de las filas de una sección, bajo su título. */
const SECTION_INDENT = 2;

/**
 * Una ficha por partes, en orden y separadas por una línea en blanco: filas sueltas y secciones con su título (en
 * `info`) y sus filas corridas debajo, así se leen aun sin color. Todos los valores en la misma columna, la del ancho
 * de etiqueta de `preset`. Una sección sin filas con valor no va.
 */
export function renderKeyValueSections(
  blocks: ReadonlyArray<KeyValueSection | readonly KeyValueRow[]>,
  options: { readonly preset: UiWidthPreset },
): string[] {
  const parts = blocks
    .map((block) => ('title' in block ? block : { rows: block, title: undefined }))
    .map(({ rows, title }) => ({ rows: rows.filter(hasValue), title }))
    .filter(({ rows }) => rows.length > 0);
  const labelWidth = resolveKeyValueLabelWidth(
    options.preset,
    parts.flatMap(({ rows }) => rows),
  );

  return parts.flatMap(({ rows, title }, index) => [
    ...(index > 0 ? [''] : []),
    ...(title === undefined
      ? renderKeyValueRows(rows, { labelWidth: labelWidth + SECTION_INDENT })
      : [colorize(title, 'info'), ...renderKeyValueRows(rows, { indent: SECTION_INDENT, labelWidth })]),
  ]);
}
