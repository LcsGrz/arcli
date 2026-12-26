import { ZodError } from 'zod';

import { addDaysToArcaDate, formatArcaDateAsArgentineDate, formatDateAsArcaDate } from '../../lib/dates/arca-date';
import type { DateInputRole } from '../../lib/dates/date-input-text';
import { previousMonthPeriod } from '../../lib/dates/periods';
import { parseDateInputAsArcaDate, relativeDateTooFarReason } from '../../lib/dates/relative-date';
import { AppError, InputValidationError } from '../../lib/errors/app-error';
import { describeInvalidInput } from '../../lib/errors/input-issue';
import { isZip } from '../../lib/files/zip';
import { parseCuit } from '../../lib/identity/cuit';
import { parseDni, parseDniNumber } from '../../lib/identity/dni';
import { closestName } from '../../lib/json/json-input-issues';
import { EXCHANGE_RATE_DECIMALS, parseArgentineAmount } from '../../lib/numbers/argentine-amount';
import { withoutDocumentSeparators } from '../../lib/numbers/strict-integer';
import { defined } from '../../lib/objects/defined';
import { type CsvRow, decodeCsv, readCsv, writeCsv } from '../../lib/text/csv';
import { joinWithAnd } from '../../lib/text/join-with-and';
import { normalizeSearchText, sameSearch, searchWords } from '../../lib/text/search';
import { billingConceptSchema } from '../catalog/voucher-values';
import { parseClientRef } from '../clients/client-rules';
import { resolveVoucherEmail } from '../email/email-request';

import type { BillingJsonInput } from './billing.json-input';
import { describeZodIssues } from './billing.zod-errors';

/*
 * La planilla de `--cargar` (un CSV) para facturas A, B y C, y el modelo que crea `arcli planilla`. Cada fila pasa a ser
 * un comprobante del JSON de `--cargar`; desde ahí es todo igual. Acá solo se lee lo escrito: las reglas del comprobante
 * son las de siempre.
 */

const COLUMNS = [
  'Cliente',
  'Monto',
  'Ítem',
  'Cantidad',
  'Descripción',
  'Concepto',
  'Fecha',
  'Servicio desde',
  'Servicio hasta',
  'Vencimiento',
  'Email',
] as const;

type Column = (typeof COLUMNS)[number];
/** Lo escrito en cada columna. Una celda vacía no está. */
type Cells = Readonly<Partial<Record<Column, string>>>;

const CREATE_MODEL = 'Con `arcli planilla` creás una con todas las columnas, para completar.';

/** Con esto empieza el cliente de la fila de ejemplo: un alias de verdad no lo lleva. */
const EXAMPLE_MARK = 'EJEMPLO:';

/** La planilla modelo: los títulos y una fila de ejemplo. */
export function spreadsheetTemplate(now: Date): string {
  const today = formatDateAsArcaDate(now);
  const service = previousMonthPeriod(now);
  const example: Readonly<Record<Column, string>> = {
    Cantidad: '',
    Cliente: `${EXAMPLE_MARK} 20-12345678-6`,
    Concepto: 'Servicios',
    Descripción: 'Diseño de logo',
    Email: 'ana@ejemplo.com',
    Fecha: formatArcaDateAsArgentineDate(today),
    Monto: '15000,50',
    'Servicio desde': service.from,
    'Servicio hasta': service.to,
    Vencimiento: formatArcaDateAsArgentineDate(addDaysToArcaDate(today, 10)),
    Ítem: '',
  };

  return writeCsv([COLUMNS, COLUMNS.map((column) => example[column])]);
}

/** El problema de una celda. */
interface CellProblem {
  readonly columna: Column;
  readonly mensaje: string;
}

const problemText = ({ columna, mensaje }: CellProblem) => `columna "${columna}": ${mensaje}`;

const WITH_DASHES = 'Escribilo con guiones (20-12345678-6): así Excel no lo cambia.';

/** El receptor: un documento, "consumidor final" o el alias de un cliente guardado. */
function readClient(value: string): Partial<BillingJsonInput> {
  if (sameSearch(value, 'consumidor final')) {
    return { tipoDocumento: 'consumidor-final' };
  }

  if (/^\d(?:[.,]\d+)?e\+?\d+$/i.test(value)) {
    throw new InputValidationError(`Excel cambió el número a "${value}" y se perdieron dígitos. ${WITH_DASHES}`);
  }

  if (parseClientRef(value).kind !== 'document') {
    return { cliente: value };
  }

  const digits = withoutDocumentSeparators(value);
  const isDni = digits.length <= 8;
  const parsed = isDni ? parseDni(parseDniNumber(value) ?? '') : parseCuit(value);

  if (!parsed.ok) {
    const hint = !isDni && digits.length < 11 ? ` Si Excel le sacó dígitos, completalo. ${WITH_DASHES}` : '';

    throw new InputValidationError(
      `${describeInvalidInput(isDni ? 'el DNI' : 'el CUIT', parsed.reason, value)}${hint}`,
    );
  }

  return { numeroDocumento: Number(parsed.value), tipoDocumento: isDni ? 'dni' : 'cuit' };
}

function readNumber(value: string, maxDecimals?: number): number {
  const parsed = parseArgentineAmount(value, { maxDecimals });

  if (!parsed.ok) {
    throw new InputValidationError(describeInvalidInput('', parsed.reason, value).trim());
  }

  return parsed.value;
}

function readConcept(value: string): string {
  const { data, success } = billingConceptSchema.safeParse(value.replace(/\s+/g, '-'));

  if (!success) {
    throw new InputValidationError(
      `"${value}" no es un concepto. Poné "Productos", "Servicios" o "Productos y servicios".`,
    );
  }

  return data;
}

/**
 * Controla la fecha y la deja como se escribió: la lee después lo mismo que lee la del JSON. Un número solo no vale, aunque
 * en un flag sea un día: Excel convierte `+10` en `10`.
 */
function checkedDate(value: string, role: DateInputRole, now: Date): string {
  try {
    if (/^\d+$/.test(value)) {
      throw new InputValidationError('Un número solo no es una fecha.');
    }

    parseDateInputAsArcaDate(value, role, now);

    return value;
  } catch (error) {
    if (!(error instanceof InputValidationError)) {
      throw error;
    }

    const tooFar = relativeDateTooFarReason(value);

    throw new InputValidationError(
      `La fecha "${value}" ${tooFar ?? 'no es válida: escribila con el año, como 15/12/2026'}.`,
    );
  }
}

/** Lo que falta o sobra entre `Monto`, `Ítem` y `Cantidad`: o el total escrito, o un ítem guardado y cuántos. */
function amountProblems({ Cantidad: quantity, Monto: amount, Ítem: item }: Cells): CellProblem[] {
  if (item === undefined) {
    return [
      ...(amount === undefined
        ? [{ columna: 'Monto', mensaje: 'está vacía. Completala, o completá "Ítem" y "Cantidad".' } as const]
        : []),
      ...(quantity === undefined
        ? []
        : [{ columna: 'Cantidad', mensaje: 'va con un ítem guardado en "Ítem".' } as const]),
    ];
  }

  return [
    ...(amount === undefined
      ? []
      : [{ columna: 'Monto', mensaje: 'no va junto con "Ítem": el total sale del ítem. Dejá uno.' } as const]),
    ...(quantity === undefined
      ? [{ columna: 'Cantidad', mensaje: 'está vacía: decí cuántos van del ítem.' } as const]
      : []),
  ];
}

/** Una fila como un comprobante del JSON de `--cargar`, o el error con todas sus celdas mal. */
function readVoucher(cells: Cells, now: Date): AppError | BillingJsonInput {
  if (cells.Cliente?.toUpperCase().startsWith(EXAMPLE_MARK)) {
    return new InputValidationError('es la fila de ejemplo. Borrala, o completala con tus datos.');
  }

  const problems: CellProblem[] = [
    ...(cells.Cliente === undefined
      ? [
          {
            columna: 'Cliente',
            mensaje: 'está vacía. Poné un CUIT, un DNI, el alias de un cliente guardado o "consumidor final".',
          } as const,
        ]
      : []),
    ...amountProblems(cells),
  ];
  const read = <T>(columna: Column, parse: (value: string) => T): T | undefined => {
    const value = cells[columna];

    if (value === undefined) {
      return undefined;
    }

    try {
      return parse(value);
    } catch (error) {
      if (!(error instanceof InputValidationError)) {
        throw error;
      }

      problems.push({ columna, mensaje: error.message });

      return undefined;
    }
  };
  const date = (columna: Column, role: DateInputRole = 'day') =>
    read(columna, (value) => checkedDate(value, role, now));
  const cantidad = read('Cantidad', (value) => readNumber(value, EXCHANGE_RATE_DECIMALS));
  const voucher: BillingJsonInput = {
    ...read('Cliente', readClient),
    concepto: read('Concepto', readConcept),
    descripcion: cells.Descripción,
    email: read('Email', (value) => {
      resolveVoucherEmail({ email: value });

      return value;
    }),
    fechaComprobante: date('Fecha'),
    items: cells.Ítem !== undefined && cantidad !== undefined ? [{ cantidad, item: cells.Ítem }] : undefined,
    montoTotal: read('Monto', readNumber),
    servicioDesde: date('Servicio desde', 'from'),
    servicioHasta: date('Servicio hasta', 'to'),
    vencimientoPago: date('Vencimiento'),
  };

  return problems.length > 0
    ? new InputValidationError(
        problems
          .sort((left, right) => COLUMNS.indexOf(left.columna) - COLUMNS.indexOf(right.columna))
          .map(problemText)
          .join(' '),
      )
    : defined(voucher);
}

/** Qué columna es cada título, sin mirar mayúsculas ni tildes; las que no son de la planilla no se usan. */
function readHeader({ cells }: CsvRow): ReadonlyArray<Column | undefined> {
  const header = cells.map((title) => COLUMNS.find((column) => sameSearch(column, title)));
  const repeated = COLUMNS.find((column) => header.filter((found) => found === column).length > 1);

  if (repeated) {
    throw new InputValidationError(`La planilla tiene dos columnas "${repeated}": dejá una.`);
  }

  const missing = COLUMNS.filter((column) => !header.includes(column));

  for (const [index, title] of cells.entries()) {
    const similar = header[index]
      ? undefined
      : missing.find((column) => closestName(normalizeSearchText(title), [normalizeSearchText(column)]));

    if (similar) {
      throw new InputValidationError(
        `La planilla no tiene una columna "${title.trim()}": ¿es "${similar}"?`,
        undefined,
        'Corregí el título. Si se ven mal las tildes, guardala de nuevo eligiendo "CSV UTF-8".',
      );
    }
  }

  if (missing.includes('Cliente') || (missing.includes('Monto') && missing.includes('Ítem'))) {
    throw new InputValidationError(
      `A la planilla le falta la columna ${missing.includes('Cliente') ? '"Cliente"' : '"Monto"'}.`,
      undefined,
      `Los títulos van en la primera fila. ${CREATE_MODEL}`,
    );
  }

  return header;
}

const FOR_ALL = 'Para todas las filas va con un flag:';

/** Los datos de un comprobante que la planilla no maneja, por el título de su columna, y cómo se hacen. */
const VOUCHER_COLUMNS: ReadonlyArray<readonly [title: RegExp, howTo: string]> = [
  [/\b(?:moneda|divisa|cotizacion|tipo de cambio)\b/, `${FOR_ALL} \`--moneda\` y \`--cotizacion-moneda\`.`],
  [/\bpunto de venta\b|^(?:pv|pto\.? ?(?:de )?(?:vta|venta)\.?)$/, `${FOR_ALL} \`--punto-venta\`.`],
  [/\bcondicion\b.*\biva\b|\biva (?:del )?(?:receptor|cliente)\b/, `${FOR_ALL} \`--iva-receptor\`.`],
  [/\bcondicion\b.*\bventa\b/, `${FOR_ALL} \`--condicion-venta\`.`],
  [/\balicuota\b|\biva\b/, `${FOR_ALL} \`--alicuota\`.`],
  [/\bexento\b/, `${FOR_ALL} \`--exento\`.`],
  [/\bno ?gravado\b/, `${FOR_ALL} \`--nogravado\`.`],
  [/^tipo$|\btipo (?:de )?(?:comprobante|factura)\b/, 'El tipo lo da el comando: `arcli fa`, `fb` o `fc`.'],
  [/^tipo (?:de )?doc/, 'El documento va en "Cliente", y ARCLI ve si es un CUIT o un DNI.'],
  [/\basociad[oa]s?\b/, 'Una nota sobre otro comprobante se carga desde un JSON.'],
];

/** Una columna que cambiaría la factura no se puede pasar por alto con un aviso: se emitiría otra cosa. */
function assertNoVoucherColumns(columns: readonly string[]): void {
  const problems = columns.flatMap((column) => {
    const [, howTo] = VOUCHER_COLUMNS.find(([title]) => title.test(titleText(column))) ?? [];

    return howTo ? [`La planilla no lleva una columna ${column}. ${howTo}`] : [];
  });

  if (problems.length > 0) {
    throw new InputValidationError(
      problems.join('\n'),
      undefined,
      'Sacá esa columna. Si cambia de una factura a otra, cargalas desde un JSON.',
    );
  }
}

/** Un título para compararlo: sin comillas, tildes, mayúsculas ni espacios de más. */
const titleText = (title: string) => searchWords(title.replaceAll('"', '')).join(' ');

const isBlank = (cell: string) => cell.trim() === '';

/** Unas comillas que abren y no cierran: la celda sigue en la línea de abajo. */
const isCutCell = (cell: string) => cell.startsWith('"') && (cell.match(/"/g)?.length ?? 0) % 2 === 1;

function readRow({ cells }: CsvRow, header: ReturnType<typeof readHeader>, now: Date): AppError | BillingJsonInput {
  const cut = cells.findIndex(isCutCell);

  if (cut >= 0) {
    return new InputValidationError(
      `columna "${header[cut] ?? cut + 1}": tiene un salto de línea. Escribilo en un solo renglón.`,
    );
  }

  if (cells.length > header.length) {
    return new InputValidationError(
      `tiene ${cells.length} celdas y la planilla, ${header.length} columnas. Si un monto lleva coma, va entre comillas: "1500,50".`,
    );
  }

  return readVoucher(
    Object.fromEntries(
      header.flatMap((column, index) => {
        const value = cells[index]?.trim();

        return column && value ? [[column, value]] : [];
      }),
    ),
    now,
  );
}

/** Una planilla leída, para seguir como el JSON de `--cargar`. */
export interface BillingSpreadsheet {
  /** Las columnas con algo escrito que la planilla no usa: su título entre comillas o, sin título, su número. */
  readonly ignoredColumns: readonly string[];
  /** La fila de cada comprobante, como se ve al abrir la planilla: la 1 es la de los títulos. */
  readonly rows: readonly number[];
  /** Un comprobante por fila o, en su lugar, el error de la que no se pudo leer. */
  readonly source: ReadonlyArray<AppError | BillingJsonInput>;
}

export function notCsvError(): InputValidationError {
  return new InputValidationError(
    'Es un Excel, y ARCLI lee la planilla en CSV.',
    undefined,
    'Abrila, elegí Guardar como (o Descargar) y el formato CSV, y cargá ese archivo.',
  );
}

/** El contenido de una planilla CSV, separada por `;` o por `,`. `now`: la referencia de las fechas. */
export function readBillingSpreadsheet(content: Uint8Array, now: Date): BillingSpreadsheet {
  if (isZip(content)) {
    throw notCsvError();
  }

  const text = decodeCsv(content);
  // Los títulos no llevan ninguno de los dos separadores.
  const separator = /[;,]/.exec(text)?.[0] === ',' ? ',' : ';';
  const [title, ...written] = readCsv(text, separator).filter(({ cells }) => !cells.every(isBlank));

  if (!title) {
    throw new InputValidationError('La planilla está vacía.', undefined, CREATE_MODEL);
  }

  const header = readHeader(title);
  // Después de una celda cortada, las filas ya no son las que se ven.
  const cut = written.findIndex(({ cells }) => cells.some(isCutCell));
  const rows = cut < 0 ? written : written.slice(0, cut + 1);

  if (rows.length === 0) {
    throw new InputValidationError(
      'La planilla no tiene ninguna factura: solo están los títulos.',
      undefined,
      'Completá una fila por factura y volvé a cargarla.',
    );
  }

  const ignored = title.cells.flatMap((name, index) =>
    !header[index] && rows.some(({ cells }) => !isBlank(cells[index] ?? ''))
      ? [name.trim() ? `"${name.trim()}"` : `${index + 1}, sin título,`]
      : [],
  );

  assertNoVoucherColumns(ignored);

  return {
    ignoredColumns: ignored,
    rows: rows.map(({ line }) => line),
    source: rows.map((row) => readRow(row, header, now)),
  };
}

export const ignoredColumnsNotice = (columns: readonly string[]): string =>
  columns.length === 1
    ? `La columna ${columns[0]} no es de la planilla de ARCLI: no se usa.`
    : `Las columnas ${joinWithAnd(columns)} no son de la planilla de ARCLI: no se usan.`;

/** La columna de cada clave del JSON de `--cargar` que llena la planilla. */
const COLUMN_BY_KEY: Readonly<Record<string, Column>> = {
  cliente: 'Cliente',
  concepto: 'Concepto',
  descripcion: 'Descripción',
  email: 'Email',
  fechaComprobante: 'Fecha',
  items: 'Ítem',
  montoTotal: 'Monto',
  numeroDocumento: 'Cliente',
  servicioDesde: 'Servicio desde',
  servicioHasta: 'Servicio hasta',
  vencimientoPago: 'Vencimiento',
};

/** La columna de un error de las reglas de siempre, si es de una sola. */
function columnOf(error: unknown): Column | undefined {
  if (error instanceof ZodError) {
    const columns = new Set(describeZodIssues(error).map(({ ruta }) => COLUMN_BY_KEY[ruta[0] ?? '']));

    return columns.size === 1 ? [...columns][0] : undefined;
  }

  if (!(error instanceof AppError)) {
    return undefined;
  }

  if (error.code === 'CLIENT_NOT_FOUND') {
    return 'Cliente';
  }

  return error.code === 'ITEM_NOT_FOUND' ? 'Ítem' : COLUMN_BY_KEY[String(error.details?.campo)];
}

/** El mensaje de un comprobante de la planilla, con su columna si es de una sola. */
export function withSpreadsheetColumn(error: unknown, mensaje: string): string {
  const columna = columnOf(error);

  return columna ? problemText({ columna, mensaje }) : mensaje;
}
