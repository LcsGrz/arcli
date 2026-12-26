import {
  addDaysToArcaDate,
  formatArcaDateAsArgentineDate,
  formatArcaPeriodAsArgentinePeriod,
  isoDateToArcaDate,
} from '../../lib/dates/arca-date';
import { MONTH_NAMES } from '../../lib/dates/periods';
import { AppError } from '../../lib/errors/app-error';
import { formatShellCommand } from '../../lib/shell/shell-argument';
import { joinWithAnd } from '../../lib/text/join-with-and';
import { attentionPanel } from '../../ui/components';
import { formatVoucherLabel, formatVoucherPlural } from '../catalog/voucher-names';
import { namedVoucherKind, voucherRangeLabel } from '../catalog/voucher-types';
import type { ArcliEnvironment } from '../config/config.schemas';
import { IMPORT_COMMAND, importFix } from '../vouchers/voucher-series';

import type { VatBookIncompleteDetails, VatBookSeries, VatBookSummary } from './vat-book';
import type { NumberSpan } from './vat-book.completeness';
import type { VatBookUnrepresentableReason } from './vat-book.records';

/*
 * Lo que dice `arcli libro-iva`, sin pantalla: el `--json`, los avisos (los mismos en el texto y en `avisos`) y los
 * errores. El panel lo arma la app (`src/cli/vat-book-output.ts`).
 */

/** Los nombres de los dos archivos: los del diseño de registro, con `.txt` [S: el Portal no validaría el nombre]. */
export const VAT_BOOK_FILE_NAMES = {
  alicuotas: 'LIBRO_IVA_DIGITAL_VENTAS_ALICUOTAS.txt',
  cbte: 'LIBRO_IVA_DIGITAL_VENTAS_CBTE.txt',
} as const;

/** La opción que hay que elegir al importar: los importes van en la moneda de cada comprobante. */
export const ORIGINAL_CURRENCY_OPTION = 'Moneda Original del Comprobante';

/** Un archivo escrito, con su ruta absoluta. */
interface VatBookWrittenFile {
  readonly bytes: number;
  readonly nombre: string;
  readonly registros: number;
  readonly ruta: string;
}

/** Lo que salió del comando: el resumen del caso de uso y dónde quedó. */
export interface VatBookOutput {
  /** Vacío si no hubo movimiento. */
  readonly archivos: readonly VatBookWrittenFile[];
  /** La carpeta del libro (`libro-iva-<CUIT>-<AAAAMM>[-testing]`), absoluta; sin movimiento, la que habría sido. */
  readonly carpeta: string;
  readonly cuit: number;
  readonly entorno: ArcliEnvironment;
  /** Copias de un libro anterior que no se pudieron borrar después de escribir el nuevo. */
  readonly restos?: readonly string[];
  readonly summary: VatBookSummary;
}

/** `libro-iva-20111111112-202611` y, en testing, con `-testing`: lo de prueba no se mezcla con lo real. */
export function vatBookFolderName(cuit: number, periodo: string, environment: ArcliEnvironment): string {
  return `libro-iva-${cuit}-${periodo.replace('-', '')}${environment === 'testing' ? '-testing' : ''}`;
}

// --- Nombres ----------------------------------------------------------------------------------------------------------

/** `factura A`: para una fila del panel. */
export function vatBookKindLabel(tipo: number): string {
  return formatVoucherLabel(namedVoucherKind(tipo));
}

/** `facturas A y notas de crédito A del pv 3, y facturas de exportación E del pv 4`. */
function seriesList(series: readonly VatBookSeries[]): string {
  const byPointOfSale = new Map<number, number[]>();

  for (const { puntoVenta, tipo } of series) {
    byPointOfSale.set(puntoVenta, [...(byPointOfSale.get(puntoVenta) ?? []), tipo]);
  }

  return joinWithAnd(
    [...byPointOfSale.entries()].map(
      ([puntoVenta, tipos]) =>
        `${joinWithAnd(tipos.map((tipo) => formatVoucherPlural(namedVoucherKind(tipo))))} del pv ${puntoVenta}`,
    ),
    ', y ',
  );
}

// --- Avisos -----------------------------------------------------------------------------------------------------------

/** Importar en general, sin un hueco que cubrir. */
const IMPORT_ANY_COMMAND = 'arcli comprobantes importar <archivo>';

/**
 * Qué tipos y puntos de venta se revisaron, y que lo de otros no se ve: avisa, no frena. Importar es solo de producción:
 * en testing se trae con `arcli ultimos`.
 */
export function reviewedNotice(revisado: readonly VatBookSeries[], entorno: ArcliEnvironment): string {
  const command = entorno === 'testing' ? 'arcli ultimos <atajo> --pv <punto de venta>' : IMPORT_ANY_COMMAND;
  const fetchBefore = `traelo antes con \`${command}\``;

  return revisado.length === 0
    ? `ARCLI no tiene comprobantes guardados para revisar. Si emitiste con otro tipo o punto de venta (por ejemplo, desde Comprobantes en línea), ${fetchBefore}.`
    : `Revisé ${seriesList(revisado)}. Si emitiste con otro tipo o punto de venta (por ejemplo, desde Comprobantes en línea), ${fetchBefore}.`;
}

export const TESTING_NOTICE = 'Son comprobantes de prueba (testing): no los subas al Portal IVA.';

/**
 * Sin comprobantes para el libro: no hay archivos. Si no hubo ninguno, en el Portal se declara "sin movimiento"; si
 * solo hubo comprobantes C (que el libro de un inscripto no lleva), no: eso no es un mes sin movimiento.
 */
export function noMovementNotice({ afuera, periodo }: Pick<VatBookSummary, 'afuera' | 'periodo'>): string {
  const month = formatPeriod(periodo);

  return afuera > 0
    ? `En ${month} solo hay ${afuera === 1 ? '1 comprobante C' : `${afuera} comprobantes C`}, que no van en el libro de ventas de un responsable inscripto: no hay archivos para importar. Revisá tu condición frente al IVA (\`emisor.condicionIva\`).`
    : `Sin comprobantes en ${month}: no hay archivos para importar. Cuenta solo lo emitido o consultado con ARCLI; si no emitiste nada más, en el Portal IVA declaralo "sin movimiento".`;
}

/** El mes de una fecha (`YYYY-MM-DD`): `octubre`. */
function monthOf(fecha: string): string {
  return MONTH_NAMES[Number(fecha.slice(5, 7)) - 1] ?? fecha;
}

/** `2026-11` como lo muestra ARCLI: `11/2026`. */
export function formatPeriod(periodo: string): string {
  return formatArcaPeriodAsArgentinePeriod(periodo.replace('-', ''));
}

/** Los avisos del libro, en el orden en que se leen: los mismos en el texto y en `avisos` del `--json`. */
function vatBookNotices({ entorno, restos, summary }: Pick<VatBookOutput, 'entorno' | 'restos' | 'summary'>): string[] {
  return [
    ...(entorno === 'testing' ? [TESTING_NOTICE] : []),
    ...(summary.cantidad === 0 ? [noMovementNotice(summary)] : []),
    ...vatBookWarnings(summary),
    ...leftoverNotices(restos),
    reviewedNotice(summary.revisado, entorno),
  ];
}

/** Las copias de lo anterior que quedaron al reemplazar: lo escrito está bien, pero sobran. */
export function leftoverNotices(restos: readonly string[] = [], what: 'archivo' | 'libro' = 'libro'): string[] {
  return restos.map((path) => `Quedó una copia del ${what} anterior en ${path}: borrala cuando no la necesites.`);
}

/**
 * Lo que hay que mirar antes de presentar: lo que salió del archivo de ARCA, series sin confirmar, numeración desordenada,
 * comprobantes C afuera y nombres cambiados.
 */
export function vatBookWarnings(summary: VatBookSummary): string[] {
  return [
    ...(summary.delArchivo > 0
      ? [
          `Los importes de ${summary.delArchivo === 1 ? '1 comprobante' : `${summary.delArchivo} comprobantes`} son los del archivo de ARCA que importaste: ARCLI no tiene su detalle completo.`,
        ]
      : []),
    ...summary.sinConfirmar.map(
      ({ hasta, puntoVenta, tipo }) =>
        `No está confirmado si hubo más ${seriesList([{ puntoVenta, tipo }])} después del número ${hasta}. Compará con Mis Comprobantes antes de presentar: los que no se importaron, como los que están en moneda extranjera, no están en el libro.`,
    ),
    ...summary.desordenadas.map(
      ({ dentro, fuera, puntoVenta, tipo }) =>
        `En ${seriesList([{ puntoVenta, tipo }])} la numeración no sigue a las fechas: la ${fuera.numero} tiene fecha de ${monthOf(fuera.fecha)} y la ${dentro.numero} de ${monthOf(dentro.fecha)}. Revisalas antes de presentar.`,
    ),
    // Sin ninguno en el libro, lo dice el aviso principal.
    ...(summary.afuera > 0 && summary.cantidad > 0
      ? [
          `Quedaron afuera ${summary.afuera === 1 ? '1 comprobante C' : `${summary.afuera} comprobantes C`}: el libro de ventas de un responsable inscripto no los lleva.`,
        ]
      : []),
    ...summary.cambiados.map(
      ({ escrito, numero, original, puntoVenta, tipo }) =>
        `En ${voucherRangeLabel(tipo, puntoVenta, numero)}, el nombre del receptor se escribió "${escrito}" (está guardado como "${original}").`,
    ),
  ];
}

// --- JSON -------------------------------------------------------------------------------------------------------------

const toPesos = (centavos: number) => centavos / 100;

/**
 * El `--json` de `arcli libro-iva`.
 *
 * @internal Lo leen los tests del comando.
 */
export type VatBookJson = ReturnType<typeof serializeVatBook>;

/** El `--json` de `arcli libro-iva`. Los importes, en pesos con 2 decimales y con las notas de crédito restando. */
export function serializeVatBook(output: VatBookOutput) {
  const { summary } = output;

  return {
    archivos: output.archivos,
    avisos: vatBookNotices(output),
    carpeta: output.carpeta,
    comprobantes: { cantidad: summary.cantidad, porTipo: summary.porTipo },
    cuit: output.cuit,
    entorno: output.entorno,
    monedaDeLosImportes: 'original' as const,
    periodo: summary.periodo,
    revisado: summary.revisado,
    totales: {
      exento: toPesos(summary.totales.exento),
      iva: toPesos(summary.totales.iva),
      neto: toPesos(summary.totales.neto),
      noGravado: toPesos(summary.totales.noGravado),
      total: toPesos(summary.totales.total),
    },
  };
}

// --- Errores ----------------------------------------------------------------------------------------------------------

/** Por qué no se puede escribir, para la persona (el `motivo` del `--json` es el código). */
const UNREPRESENTABLE_TEXTS: Readonly<Record<VatBookUnrepresentableReason, string>> = {
  'alicuota-fuera-de-tabla': 'tiene una alícuota que no está en la tabla del Libro IVA',
  'alicuota-repetida': 'tiene la misma alícuota en dos filas',
  'con-tributos': 'tiene tributos (percepciones o impuestos internos): cargalo a mano en el Portal IVA',
  'cotizacion-fuera-de-rango': 'la cotización no entra en el formato del Libro IVA (es de 10.000 o más)',
  'documento-fuera-de-tabla':
    'el tipo de documento del receptor todavía no se probó en el Portal IVA (por ahora, solo CUIT, CUIL, DNI, pasaporte y consumidor final)',
  'documento-invalido': 'el número de documento del receptor no es válido',
  'fecha-invalida': 'la fecha guardada no es válida',
  'importe-fuera-de-rango': 'un importe no entra en el formato del Libro IVA (más de 13 cifras)',
  'importe-negativo': 'tiene un importe negativo',
  'moneda-fuera-de-tabla': 'la moneda no está en la tabla del Libro IVA',
  'numero-invalido': 'el número guardado no es válido',
  'punto-de-venta-fuera-de-rango': 'el punto de venta es 9998 o más, y el Libro IVA no los acepta',
  'sin-codigo-de-operacion': 'solo tiene IVA 0 %, sin exento ni no gravado: no se sabe qué código de operación lleva',
  'sin-cuit-pais': 'falta la CUIT del país del cliente',
  'sin-dato-de-cabecera': 'le falta la moneda, la cotización o el tipo de documento del receptor',
  'sin-detalle': 'no tiene el detalle completo',
  'sin-nombre': 'falta el nombre del receptor',
  'tipo-no-incluido': 'ese tipo de comprobante no va en el libro de ventas',
  'total-no-cuadra': 'el total no es la suma de sus importes',
};

/**
 * Qué no se sabe de un borde y el comando que lo confirma. El día desde el que sirve va solo con `arcli ultimos`, que es
 * el que depende de cuándo se corre. Sin comprobantes del mes, "no hay ninguno guardado del mes" va una vez por serie
 * (`intro`), y cada borde dice lo suyo. `archivo`: se trae con otro archivo, con esos números si se sabe cuáles
 * son (varios seguidos, o una serie importada, que por web service ARCA puede no tener). `suffix`: el entorno, si va.
 */
function edgeText(
  { comando, lado }: Pick<VatBookIncompleteDetails['bordes'][number], 'comando' | 'lado'>,
  ultimosDespuesDel: string | undefined,
  intro: boolean,
  archivo: NumberSpan | boolean,
  suffix: string,
): string {
  const recent = comando.startsWith('arcli ultimos ');
  const from = recent && ultimosDespuesDel ? `, desde el ${recentFrom(ultimosDespuesDel)}` : '';
  const before = 'no sé si hubo del mes antes de lo guardado';
  const after = 'no sé si hubo después de lo guardado';
  const what = lado === 'inicio' || (lado === 'mes' && !recent) ? before : after;
  const prefix = lado === 'mes' && intro ? 'no hay ninguno guardado del mes y ' : '';
  const fix =
    typeof archivo === 'object'
      ? withSpan(`${IMPORT_COMMAND}${suffix}`, archivo)
      : archivo
        ? `Importá un archivo de ARCA que incluya los días que faltan: \`${IMPORT_ANY_COMMAND}${suffix}\``
        : `\`${comando}\`${from}`;

  return `${prefix}${what}. ${fix}`;
}

/** El comando con lo que tiene que traer el archivo, si es el de importar. */
function withSpan(comando: string, { desde, hasta }: NumberSpan): string {
  return `\`${comando}\`${comando.startsWith(IMPORT_COMMAND) ? `. ${importFix(desde, hasta).detalle}` : ''}`;
}

/** El título del grupo de bordes: cuando todos son del fin del mes. */
function edgesTitle(details: VatBookIncompleteDetails): string {
  return details.bordes.every(({ lado }) => lado === 'fin')
    ? 'Fin de mes sin confirmar'
    : 'Bordes del mes sin confirmar';
}

/** El día desde el que `arcli ultimos` confirma el fin del mes: el siguiente a `ultimosDespuesDel`. */
function recentFrom(ultimosDespuesDel: string): string {
  return formatArcaDateAsArgentineDate(addDaysToArcaDate(isoDateToArcaDate(ultimosDespuesDel), 1));
}

/** Cómo se vuelve a generar: el mismo mes y, si no es el de la config, el entorno. */
function rerunCommand(periodo: string, rerun: VatBookRerun): string {
  return formatShellCommand(
    [
      'arcli',
      'libro-iva',
      '--periodo',
      formatPeriod(periodo),
      ...(rerun.carpeta === undefined ? [] : ['--carpeta', rerun.carpeta]),
      ...(rerun.reemplazar ? ['--reemplazar'] : []),
      ...(rerun.commandEnvironment === undefined ? [] : [`--${rerun.commandEnvironment}`]),
    ],
    rerun.platform,
  );
}

/**
 * Lo que hace falta para volver a correr el mismo libro: la carpeta, `--reemplazar` si se usó y el entorno si no es el
 * de la config.
 */
export interface VatBookRerun {
  /** Absoluta: el comando se puede pegar desde otra carpeta. */
  readonly carpeta?: string;
  readonly commandEnvironment?: ArcliEnvironment;
  /** El del libro. */
  readonly entorno: ArcliEnvironment;
  /** Para qué shell van las comillas de la carpeta. */
  readonly platform: NodeJS.Platform;
  /** Si se pidió `--reemplazar`, el comando lo conserva. */
  readonly reemplazar?: boolean;
}

/**
 * `VAT_BOOK_INCOMPLETE`: todo lo que falta junto, agrupado, cada uno con el comando que lo completa; los `detalles`
 * tienen la misma lista. No se escribió nada. La lista va numerada de punta a punta: se lee igual en ASCII, y el
 * mensaje es también el `error` del `--json`.
 */
export function vatBookIncompleteError(
  details: VatBookIncompleteDetails,
  rerun: VatBookRerun,
  porImportar: ReadonlyArray<NumberSpan | boolean> = [],
): AppError {
  const suffix = rerun.commandEnvironment ? ` --${rerun.commandEnvironment}` : '';
  const gaps = details.huecos.map(
    ({ comando, desde, hasta, puntoVenta, tipo }) =>
      `${voucherRangeLabel(tipo, puntoVenta, desde, hasta)}: ${withSpan(comando, { desde, hasta })}`,
  );
  const introduced = new Set<string>();
  const edges = details.bordes.map((edge, index) => {
    const series = `${edge.puntoVenta}-${edge.tipo}`;
    const intro = !introduced.has(series);

    introduced.add(series);

    return `${formatVoucherPlural(namedVoucherKind(edge.tipo))} del pv ${edge.puntoVenta}: ${edgeText(edge, details.ultimosDespuesDel, intro, porImportar[index] ?? false, suffix)}`;
  });
  const unreviewed = details.sinRevisar.map(
    ({ puntoVenta, tipo }) =>
      `${formatVoucherPlural(namedVoucherKind(tipo))} del pv ${puntoVenta}: hay demasiados comprobantes seguidos cerca del mes para revisarlos desde ARCLI. Revisalos en el Portal IVA.`,
  );
  const missingDetail = details.sinDetalle.map(
    ({ comando, numero, puntoVenta, tipo }) => `${voucherRangeLabel(tipo, puntoVenta, numero)}: \`${comando}\``,
  );
  const unrepresentable = details.noRepresentables.map(
    ({ comando, motivo, numero, puntoVenta, tipo }) =>
      `${voucherRangeLabel(tipo, puntoVenta, numero)}: ${UNREPRESENTABLE_TEXTS[motivo]}${comando ? `. \`${comando}\`` : '.'}`,
  );
  let counter = 0;
  const numbered = (title: string, items: readonly string[]) =>
    items.length === 0 ? [] : ['', title, ...items.map((text) => `${(counter += 1)}. ${text}`)];
  const lines = [
    `El libro de ${formatPeriod(details.periodo)} no está completo: no escribí ningún archivo.`,
    ...numbered('Números que no están en ARCLI', gaps),
    ...numbered(edgesTitle(details), edges),
    ...numbered('Sin el detalle completo', missingDetail),
    ...numbered('No se pueden pasar al libro', unrepresentable),
    ...numbered('No se pudieron revisar', unreviewed),
    '',
    reviewedNotice(details.revisado, rerun.entorno),
  ];

  return new AppError(lines.join('\n'), {
    code: 'VAT_BOOK_INCOMPLETE',
    details: { ...details },
    suggestion: `Corré esos comandos y volvé a \`${rerunCommand(details.periodo, rerun)}\`.`,
  });
}

/** Ya hay un libro de ese mes en esa carpeta: el texto del error del comando y de la caja del asistente. */
function vatBookExistsText(folder: string, periodo: string): string {
  return `Ya hay un libro de ${formatPeriod(periodo)} en ${folder}.`;
}

/** `VAT_BOOK_REPLACE_CONFIRMATION`: ya hay un libro de ese mes en esa carpeta. */
export function vatBookReplaceError(folder: string, periodo: string): AppError {
  return new AppError(vatBookExistsText(folder, periodo), {
    code: 'VAT_BOOK_REPLACE_CONFIRMATION',
    details: { path: folder },
    suggestion: 'Para pisarlo, sumá `--reemplazar`; para dejarlo, elegí otra carpeta con `--carpeta`.',
  });
}

/**
 * Lo que muestra el asistente antes de reemplazar un libro ya escrito: la caja titulada con la acción y el mismo texto
 * que `VAT_BOOK_REPLACE_CONFIRMATION` en el comando.
 */
export function formatVatBookReplacementAsText(folder: string, periodo: string): string {
  return attentionPanel('Reemplazar libro', vatBookExistsText(folder, periodo));
}
