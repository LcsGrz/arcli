import { formatArcaDateAsArgentineDate } from '../../lib/dates/arca-date';
import { formatArgentineAmount } from '../../lib/numbers/argentine-amount';
import { attentionNoticesPanel, listingPanel, moreHint, sheetPanel } from '../../ui/components';
import {
  bold,
  colorize,
  markRow,
  panelContentWidth,
  renderKeyValueRows,
  resolveKeyValueLabelWidth,
  uiSymbol,
  visibleWidth,
} from '../../ui/primitives';
import { formatMoneyLabel } from '../catalog/labels';

import {
  findMonotributoCategory,
  MONOTRIBUTO_CATEGORIES_URL,
  type MonotributoCategory,
  type MonotributoCategoryLetter,
  nextMonotributoCategory,
} from './monotributo';
import {
  columnGaps,
  type ColumnWindow,
  enterColumnWindow,
  moveColumnWindow,
  NARROW_GAP,
  ROW_PREFIX_WIDTH,
  windowColumns,
} from './monotributo.columns';
import { serializeMonotributoCategory } from './monotributo.serialization';
import type { LoadedMonotributoTable } from './monotributo.service';

/** Lo que muestran las vistas de `arcli monotributo` y "Categorías del monotributo". */
export interface MonotributoReport extends LoadedMonotributoTable {
  /** `monotributo.tope` de la config, si esta. */
  readonly configuredLimit?: number;
  /** La categoria del padron para el CUIT de la config; null si no se sabe o no es monotributista. */
  readonly ownCategory: MonotributoCategoryLetter | null;
  /** Version de ARCLI, para nombrar la tabla incluida. */
  readonly version: string;
}

/** Los bloques de `--completa` y de "Ver todas las columnas": los límites y la cuota, en desglose y total. */
export type MonotributoBlock = 'desglose' | 'limites' | 'total';

export const MONOTRIBUTO_BLOCKS: readonly MonotributoBlock[] = ['limites', 'desglose', 'total'];

/** Como se pasa de un bloque al otro: uno debajo del otro (`--completa`) o con ←/→ (modo interactivo). */
export type MonotributoBlockNavigation = 'apilados' | 'flechas';

interface ViewOptions {
  /** Columnas para el contenido del panel; por defecto, las de la terminal. Los tests lo fijan. */
  readonly width?: number;
}

const OWN_LABEL = 'tu categoría';

// ---------------------------------------------------------------------------------------------------------------
// JSON
// ---------------------------------------------------------------------------------------------------------------

/** `--json`: con `letter`, `categorias` trae solo esa. */
export function serializeMonotributo(report: MonotributoReport, letter?: MonotributoCategoryLetter) {
  const categories = letter
    ? report.table.categories.filter((category) => category.letter === letter)
    : report.table.categories;

  return {
    vigenteDesde: report.table.validFrom,
    fuente: report.source,
    consultadaEl: report.consultedOn,
    url: MONOTRIBUTO_CATEGORIES_URL,
    tuCategoria: report.ownCategory,
    categorias: categories.map(serializeMonotributoCategory),
    avisos: report.notices,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Piezas comunes
// ---------------------------------------------------------------------------------------------------------------

/** Los avisos (tabla vieja, sin conexion, pagina cambiada) en el panel de avisos, arriba de la tabla. */
export function formatMonotributoNotices(notices: readonly string[]): string | undefined {
  return notices.length === 0 ? undefined : attentionNoticesPanel('Avisos', notices);
}

function sinceLabel(report: MonotributoReport): string {
  return `desde el ${formatArcaDateAsArgentineDate(report.table.validFrom)}`;
}

/** "Tabla de ARCA, consultada el 18/11/2026." o "Tabla incluida en ARCLI 2.6.0." */
function formatMonotributoSource(report: MonotributoReport): string {
  return report.consultedOn && report.source !== 'incluida'
    ? `Tabla de ARCA, consultada el ${formatArcaDateAsArgentineDate(report.consultedOn)}.`
    : `Tabla incluida en ARCLI ${report.version}.`;
}

/**
 * El primer titulo que entra en el borde del panel (el contenido mas el margen, menos lo que ocupan las esquinas):
 * boxen corta el que no entra y "DESDE EL 01/08/2026" quedaria a medias.
 */
function panelTitle(width: number, first: string, ...rest: readonly string[]): string {
  const candidates = [first, ...rest];

  return candidates.find((title) => visibleWidth(title) + 4 <= width + 6) ?? rest.at(-1) ?? first;
}

/** La leyenda de la marca, si hay categoria propia: "❯ tu categoría". */
function ownCategoryLegend(report: MonotributoReport): string[] {
  return report.ownCategory ? [`${uiSymbol('pointer')} ${OWN_LABEL}`] : [];
}

/** `❯ ` en la fila propia, dos espacios en las demas: asi la marca se lee sin color. */
function rowPrefix(isOwn: boolean): string {
  return isOwn ? `${uiSymbol('pointer')} ` : '  ';
}

/** La fila propia, en negrita y con el fondo `mark` hasta `width` (sin color, solo la `❯`). */
function emphasize(line: string, isOwn: boolean, width: number): string {
  return isOwn ? markRow(bold(line), width) : line;
}

interface Column {
  readonly align: 'left' | 'right';
  readonly header: string;
  readonly value: (category: MonotributoCategory) => string;
}

const CATEGORY_COLUMN: Column = { align: 'left', header: 'CAT.', value: (category) => category.letter };

function columnWidths(columns: readonly Column[], categories: readonly MonotributoCategory[]): number[] {
  return columns.map((column) =>
    Math.max(visibleWidth(column.header), ...categories.map((category) => visibleWidth(column.value(category)))),
  );
}

function pad(text: string, width: number, align: Column['align']): string {
  const fill = ' '.repeat(Math.max(0, width - visibleWidth(text)));

  return align === 'right' ? `${fill}${text}` : `${text}${fill}`;
}

/**
 * Tabla en columnas a todo el ancho (ver `columnGaps`): encabezado y una fila por categoria, con la propia marcada.
 * `undefined` si no entra en `width`.
 */
function renderColumns(
  columns: readonly Column[],
  categories: readonly MonotributoCategory[],
  ownCategory: MonotributoCategoryLetter | null,
  width: number,
): string[] | undefined {
  const widths = columnWidths(columns, categories);
  const gaps = columnGaps(widths, width);

  if (!gaps) return undefined;

  const join = (cells: readonly string[]) =>
    cells
      .map(
        (cell, index) =>
          `${index > 0 ? ' '.repeat(gaps[index - 1] ?? NARROW_GAP) : ''}${pad(cell, widths[index] ?? 0, columns[index]?.align ?? 'left')}`,
      )
      .join('');
  const header = `${' '.repeat(ROW_PREFIX_WIDTH)}${join(columns.map((column) => column.header))}`;
  const rows = categories.map((category) => {
    const isOwn = category.letter === ownCategory;

    return emphasize(`${rowPrefix(isOwn)}${join(columns.map((column) => column.value(category)))}`, isOwn, width);
  });

  return [bold(header.trimEnd()), ...rows];
}

// ---------------------------------------------------------------------------------------------------------------
// Vista por defecto: tope y cuota de cada categoria
// ---------------------------------------------------------------------------------------------------------------

const SUMMARY_COLUMNS: readonly Column[] = [
  CATEGORY_COLUMN,
  {
    align: 'right',
    header: 'INGRESOS ANUALES HASTA',
    value: (category) => formatMoneyLabel(category.grossIncomeLimit),
  },
  {
    align: 'right',
    header: 'CUOTA SERVICIOS',
    value: (category) => formatMoneyLabel(category.monthlyFee.services),
  },
  { align: 'right', header: 'CUOTA VENTAS', value: (category) => formatMoneyLabel(category.monthlyFee.sales) },
];

/**
 * Terminal angosta: cada categoria en dos lineas, el tope arriba y "cuota serv. · cuota ventas" abajo. La propia, con
 * el fondo en las dos.
 */
function summaryNarrow(report: MonotributoReport, width: number): string[] {
  const separator = ` ${uiSymbol('separator')} `;
  const indent = ' '.repeat(5);
  // Sin "CAT.": no entra sobre la letra, que se entiende sola.
  const lines = [bold(`${indent}INGRESOS ANUALES HASTA`), bold(`${indent}CUOTA SERV.${separator}CUOTA VENTAS`)];

  for (const category of report.table.categories) {
    const isOwn = category.letter === report.ownCategory;
    const pair = [
      `${rowPrefix(isOwn)}${category.letter}  ${formatMoneyLabel(category.grossIncomeLimit)}`,
      `${indent}${formatMoneyLabel(category.monthlyFee.services)}${separator}${formatMoneyLabel(category.monthlyFee.sales)}`,
    ];

    lines.push(...pair.map((line) => emphasize(line, isOwn, width)));
  }

  return lines;
}

/**
 * Vista por defecto: `CATEGORÍAS DEL MONOTRIBUTO · DESDE EL …`, con tope y cuota de cada categoria y la propia
 * marcada. Abajo, que es la cuota, de donde sale la tabla y, con `hints`, los comandos para ver mas.
 */
export function formatMonotributoSummaryAsText(
  report: MonotributoReport,
  options: ViewOptions & { readonly hints?: boolean } = {},
): string {
  const width = options.width ?? panelContentWidth('wide');
  const table =
    renderColumns(SUMMARY_COLUMNS, report.table.categories, report.ownCategory, width) ?? summaryNarrow(report, width);
  const example = report.ownCategory ?? 'E';
  const notes = [
    ...ownCategoryLegend(report),
    'La cuota es mensual: impuesto integrado, aporte jubilatorio (SIPA) y obra social.',
    formatMonotributoSource(report),
    ...(report.configuredLimit === undefined
      ? []
      : [`Tu tope de ingresos configurado (\`monotributo.tope\`): ${formatMoneyLabel(report.configuredLimit)}.`]),
  ];
  const hints = options.hints
    ? [
        '',
        `Una categoría completa: \`arcli monotributo --categoria ${example}\``,
        'Todas las columnas: `arcli monotributo --completa`',
      ]
    : [];

  const separator = uiSymbol('separator');
  const title = panelTitle(
    width,
    `Categorías del monotributo ${separator} ${sinceLabel(report)}`,
    `Monotributo ${separator} ${sinceLabel(report)}`,
  );

  return listingPanel(title, table, { contentWidth: options.width, legend: [...notes, ...hints] });
}

// ---------------------------------------------------------------------------------------------------------------
// --categoria: la ficha de una categoria
// ---------------------------------------------------------------------------------------------------------------

function formatArea(value: number): string {
  return `${formatArgentineAmount(value)} m${uiSymbol('squared')}`;
}

function formatEnergy(value: number): string {
  return `${formatArgentineAmount(value)} kWh`;
}

function ownCategoryRow(
  report: MonotributoReport,
  letter: MonotributoCategoryLetter,
): Array<readonly [string, string]> {
  if (!report.ownCategory) return [];

  return [['Tu categoría', report.ownCategory === letter ? 'sí' : `no (la tuya es la ${report.ownCategory})`]];
}

/**
 * `--categoria E`: vigencia, si es la propia, limites anuales, cuota mensual con su desglose y la categoria
 * siguiente. Al pie, de donde sale la tabla.
 */
export function formatMonotributoCategoryAsText(report: MonotributoReport, letter: MonotributoCategoryLetter): string {
  const category = findMonotributoCategory(report.table, letter);

  if (!category) {
    throw new Error(`La tabla no tiene la categoría ${letter}.`);
  }

  const separator = uiSymbol('separator');
  const head: Array<readonly [string, string]> = [
    ['Vigente desde', formatArcaDateAsArgentineDate(report.table.validFrom)],
    ...ownCategoryRow(report, letter),
  ];
  const limits: Array<readonly [string, string]> = [
    ['Ingresos brutos', formatMoneyLabel(category.grossIncomeLimit)],
    ['Superficie', formatArea(category.areaLimitM2)],
    ['Energía eléctrica', formatEnergy(category.energyLimitKwh)],
    ['Alquileres', formatMoneyLabel(category.rentLimit)],
    ['Precio unitario máximo', `${formatMoneyLabel(category.maxUnitPrice)} (solo venta de cosas muebles)`],
  ];
  const fee: Array<readonly [string, string]> = [
    ['Servicios', formatMoneyLabel(category.monthlyFee.services)],
    ['Ventas', formatMoneyLabel(category.monthlyFee.sales)],
    [
      'Impuesto integrado',
      `${formatMoneyLabel(category.integratedTax.services)} servicios ${separator} ${formatMoneyLabel(category.integratedTax.sales)} ventas`,
    ],
    ['Aporte jubilatorio (SIPA)', formatMoneyLabel(category.pensionContribution)],
    ['Obra social', `${formatMoneyLabel(category.healthInsurance)} por titular; cada adherente suma lo mismo`],
  ];
  const labelWidth = resolveKeyValueLabelWidth(
    'standard',
    [...head, ...limits, ...fee].map(([label]) => [`  ${label}`]),
  );
  const next = nextMonotributoCategory(report.table, letter);
  const section = (title: string, rows: ReadonlyArray<readonly [string, string]>) => [
    '',
    colorize(title, 'info'),
    ...renderKeyValueRows(rows, { indent: 2, labelWidth: labelWidth - 2 }),
  ];

  return sheetPanel(
    `Categoría ${letter} del monotributo`,
    [
      ...renderKeyValueRows(head, { labelWidth }),
      ...section('Límites anuales', limits),
      ...section('Cuota mensual', fee),
      '',
      next
        ? `Categoría siguiente ${next.letter}, hasta ${formatMoneyLabel(next.grossIncomeLimit)}.`
        : 'Es la categoría más alta.',
    ],
    { footer: formatMonotributoSource(report), footerTone: 'muted' },
  );
}

// ---------------------------------------------------------------------------------------------------------------
// --completa y "Ver todas las columnas": limites anuales y cuota mensual
// ---------------------------------------------------------------------------------------------------------------

function moneyColumn(header: string, amount: (category: MonotributoCategory) => number): Column {
  return { align: 'right', header, value: (category) => formatMoneyLabel(amount(category)) };
}

const BLOCK_COLUMNS: Readonly<Record<MonotributoBlock, readonly Column[]>> = {
  desglose: [
    CATEGORY_COLUMN,
    moneyColumn('IMP. SERV.', (category) => category.integratedTax.services),
    moneyColumn('IMP. VENTAS', (category) => category.integratedTax.sales),
    moneyColumn('SIPA', (category) => category.pensionContribution),
    moneyColumn('OBRA SOCIAL', (category) => category.healthInsurance),
  ],
  limites: [
    CATEGORY_COLUMN,
    moneyColumn('INGRESOS', (category) => category.grossIncomeLimit),
    { align: 'right', header: 'SUPERFICIE', value: (category) => formatArea(category.areaLimitM2) },
    { align: 'right', header: 'ENERGÍA', value: (category) => formatEnergy(category.energyLimitKwh) },
    moneyColumn('ALQUILERES', (category) => category.rentLimit),
    moneyColumn('PRECIO UNIT.', (category) => category.maxUnitPrice),
  ],
  total: [
    CATEGORY_COLUMN,
    moneyColumn('TOTAL SERV.', (category) => category.monthlyFee.services),
    moneyColumn('TOTAL VENTAS', (category) => category.monthlyFee.sales),
  ],
};

const BLOCK_TITLES: Readonly<Record<MonotributoBlock, string>> = {
  desglose: 'Cuota mensual: desglose',
  limites: 'Límites anuales',
  total: 'Cuota mensual: total',
};

/** Como se nombra cada bloque desde los otros, corto para que la linea de posicion entre en una terminal angosta. */
const BLOCK_NAMES: Readonly<Record<MonotributoBlock, string>> = {
  desglose: 'desglose',
  limites: 'límites anuales',
  total: 'total',
};

/**
 * La linea de arriba de cada bloque: en cual estas y donde estan los otros. Con ←/→, el anterior y el siguiente;
 * apilados, el que sigue y, en el ultimo, el de arriba.
 *
 * @internal Exportado para los tests.
 */
export function formatMonotributoBlockPosition(
  block: MonotributoBlock,
  navigation: MonotributoBlockNavigation,
): string {
  const index = MONOTRIBUTO_BLOCKS.indexOf(block);
  const position = `${index + 1}/${MONOTRIBUTO_BLOCKS.length}`;
  const previous = MONOTRIBUTO_BLOCKS[index - 1];
  const next = MONOTRIBUTO_BLOCKS[index + 1];

  if (navigation === 'flechas') {
    return [
      ...(previous ? [moreHint('left', { text: BLOCK_NAMES[previous] })] : []),
      position,
      ...(next ? [moreHint('right', { text: BLOCK_NAMES[next] })] : []),
    ].join('  ');
  }

  const other = next
    ? moreHint('below', { arrowAt: 'end', text: `sigue abajo: ${BLOCK_NAMES[next]}` })
    : previous && moreHint('above', { text: `arriba: ${BLOCK_NAMES[previous]}` });

  return [position, ...(other ? [other] : [])].join('  ');
}

/**
 * Sin lugar para las columnas, cada categoria apilada: la letra y debajo un dato por linea, con el nombre de la
 * columna.
 */
function stackedBlock(columns: readonly Column[], report: MonotributoReport, width: number): string[] {
  const [, ...data] = columns;

  return report.table.categories.flatMap((category, index) => {
    const isOwn = category.letter === report.ownCategory;
    const rows = data.map((column) => [column.header.toLowerCase(), column.value(category)] as const);

    // La propia, con el fondo en la letra y en cada dato, como el resumen en dos lineas.
    return [
      ...(index > 0 ? [''] : []),
      ...[`${rowPrefix(isOwn)}${category.letter}`, ...renderKeyValueRows(rows, { indent: 4 })].map((line) =>
        emphasize(line, isOwn, width),
      ),
    ];
  });
}

/** Las columnas de un bloque que se ven a la vez en "Ver todas las columnas" (ver `enterColumnWindow`). */
export type MonotributoColumnWindow = ColumnWindow;

/** "columnas 2 a 4 de 5", con ← si hay columnas a la izquierda y → si hay a la derecha. */
function formatColumnWindow({ first, last, total }: MonotributoColumnWindow): string {
  return [
    first > 1 ? `${moreHint('left')}  ` : '',
    `columnas ${first} a ${last} de ${total}`,
    last < total ? `  ${moreHint('right')}` : '',
  ].join('');
}

/**
 * La ventana con la que se entra a `block` desde `side`; `undefined` si entra entero o si alguna columna no entra ni
 * sola (va apilado, entrando por cualquier lado).
 */
export function enterMonotributoColumnWindow(
  report: MonotributoReport,
  block: MonotributoBlock,
  side: 'left' | 'right',
  options: ViewOptions = {},
): MonotributoColumnWindow | undefined {
  const widths = columnWidths(BLOCK_COLUMNS[block], report.table.categories);

  return enterColumnWindow(widths, side, options.width ?? panelContentWidth('wide'));
}

/** La ventana corrida una columna hacia `direction`; `undefined` si ya no hay columnas de ese lado. */
export function moveMonotributoColumnWindow(
  report: MonotributoReport,
  block: MonotributoBlock,
  window: MonotributoColumnWindow,
  direction: 'left' | 'right',
  options: ViewOptions = {},
): MonotributoColumnWindow | undefined {
  const widths = columnWidths(BLOCK_COLUMNS[block], report.table.categories);

  return moveColumnWindow(widths, window, direction, options.width ?? panelContentWidth('wide'));
}

/**
 * Un bloque de `--completa` o de "Ver todas las columnas", con la columna de categoria, la propia marcada y su linea
 * de posicion arriba. Con `window` (solo en el asistente), las columnas de esa ventana y cuales son, abajo; sin
 * ventana, si no entra va apilado. La fuente de la tabla va una vez, en la leyenda del ultimo bloque.
 */
export function formatMonotributoBlockAsText(
  report: MonotributoReport,
  block: MonotributoBlock,
  options: ViewOptions & {
    readonly navigation: MonotributoBlockNavigation;
    readonly window?: MonotributoColumnWindow;
  },
): string {
  const width = options.width ?? panelContentWidth('wide');
  const columns = options.window
    ? windowColumns(BLOCK_COLUMNS[block], options.window.first, options.window.last)
    : BLOCK_COLUMNS[block];
  const table = renderColumns(columns, report.table.categories, report.ownCategory, width);
  // Si la ventana ya no entra (la terminal se achico), apilado y sin el indicador de columnas.
  const window = table ? options.window : undefined;
  const lines = table ?? stackedBlock(BLOCK_COLUMNS[block], report, width);

  const separator = uiSymbol('separator');
  const title = panelTitle(
    width,
    `${BLOCK_TITLES[block]} ${separator} ${sinceLabel(report)}`,
    `${BLOCK_TITLES[block]} ${separator} ${formatArcaDateAsArgentineDate(report.table.validFrom)}`,
  );

  return listingPanel(
    title,
    [
      colorize(formatMonotributoBlockPosition(block, options.navigation), 'muted'),
      '',
      ...lines,
      ...(window ? ['', colorize(formatColumnWindow(window), 'muted')] : []),
    ],
    {
      contentWidth: options.width,
      legend: block === MONOTRIBUTO_BLOCKS.at(-1) ? [formatMonotributoSource(report)] : [],
    },
  );
}

/** `--completa`: los bloques, uno debajo del otro. */
export function formatMonotributoFullAsText(report: MonotributoReport, options: ViewOptions = {}): string {
  return MONOTRIBUTO_BLOCKS.map((block) =>
    formatMonotributoBlockAsText(report, block, { ...options, navigation: 'apilados' }),
  ).join('\n\n');
}
