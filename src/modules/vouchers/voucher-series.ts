import { addDaysToArcaDate, formatDateAsArcaDate, isoDateToArcaDate } from '../../lib/dates/arca-date';
import { LONGEST_BILLING_DAYS_BEFORE } from '../billing/billing.rules';
import { isExportVoucherType } from '../catalog/voucher-types';
import type { FacturaA } from '../catalog/voucher-values';
import type { ArcliEnvironment } from '../config/config.schemas';
import { EXPORT_DATE_WINDOW_DAYS } from '../export/export.dates';

import { fetchRangeCommand, voucherCommandType } from './voucher-fetch-command';
import { MAX_RECENT_VOUCHERS } from './voucher-history';
import type {
  LastNumber,
  PeriodBoundary,
  PeriodNeighbor,
  VoucherNumber,
  VoucherPeriod,
  VoucherRecordStore,
} from './voucher-record-store';
import {
  chainCandidates,
  type ChainEnd,
  chainLookup,
  type ExportReach,
  exportReach,
  isWithinExportReach,
  missingNumbers,
  walkBack,
  walkForward,
} from './voucher-series.export-chain';

/*
 * La numeración de cada tipo y punto de venta en un período, desde lo guardado en esta computadora: qué números faltan y
 * qué borde no está confirmado, con el comando que trae cada uno. ARCLI no sabe todo lo emitido, pero sí qué no sabe.
 * Lo comparten el Libro IVA (`vat-book.completeness.ts`), que frena si falta algo, y `arcli comprobantes`
 * (`period-vouchers.missing.ts`), que avisa. Pura, salvo `readOutOfPeriod`, que lee del puerto. Los comandos no llevan
 * el entorno: lo agrega quien los muestra.
 */

/** Los días que se miran, los dos incluidos, en `YYYY-MM-DD`. */
export interface VoucherDateRange {
  readonly desde: string;
  readonly hasta: string;
}

/** Tipo y punto de venta: lo que tiene numeración propia. */
export interface VoucherSeries {
  readonly puntoVenta: number;
  readonly tipo: number;
}

/** Una serie con `emisor.facturaA`, que dice si a un A se lo nombra en los comandos con el atajo o con su código. */
export interface CommandSeries extends VoucherSeries {
  readonly facturaA?: FacturaA;
}

/**
 * Un comprobante vigente del período (lo que hace falta de `readPeriod`).
 *
 * @internal Exportado para los tests.
 */
export interface PeriodVoucher extends VoucherNumber {
  readonly detalleCompleto?: boolean;
  readonly fecha: string;
}

/**
 * Lo que devuelve `readPeriod` (`VoucherPeriod`) y el período que se leyó. De cada comprobante alcanza con el número y
 * la fecha.
 */
export interface VoucherSeriesInput extends Omit<VoucherPeriod, 'records'> {
  /**
   * En la E, los números que ya se buscaron fuera del período (`exportSeriesLookups`): uno que se buscó y no está,
   * falta. Sin indicar, ninguno.
   */
  readonly buscados?: readonly VoucherNumber[];
  readonly facturaA?: FacturaA;
  /**
   * Lo guardado fuera del período con los números que pide `exportSeriesLookups`: en la E, la cadena de los anteriores y
   * los siguientes, y en una serie cuya numeración no sigue las fechas, los que faltan en el período.
   */
  readonly outOfPeriod?: readonly PeriodVoucher[];
  readonly periodo: VoucherDateRange;
  readonly records: readonly PeriodVoucher[];
}

/** Un rango de números que faltan, con el comando que los trae (`arcli consultar fb 121 --pv 3`). */
export interface SeriesGap extends VoucherSeries {
  readonly comando: string;
  readonly desde: number;
  readonly hasta: number;
}

/** Un borde sin confirmar: qué números serían y el comando que lo confirma. */
export interface SeriesEdge extends VoucherSeries {
  readonly comando: string;
  readonly desde: number;
  /** `null`: no se sabe cuál es el último. */
  readonly hasta: number | null;
  /** Es el principio: se puede buscar desde `hasta` hacia atrás, sin bajar de este número. */
  readonly haciaAtras?: number;
  /** `inicio`: puede haber antes del primero; `fin`: después del último; `mes`: no hay del período y no se sabe. */
  readonly lado: 'fin' | 'inicio' | 'mes';
}

/**
 * ARCA deja fechar un comprobante unos días antes del día en que se emite: después del fin del mes todavía pueden
 * aparecer comprobantes con fecha del mes. Hasta 10 días en WSFEv1 (servicios; 5 en productos y FCE, error 10016) y 5
 * en WSFEX (error 1500). Se usa la mayor para todos: la base no siempre sabe el concepto.
 */
const LATE_EMISSION_DAYS = Math.max(LONGEST_BILLING_DAYS_BEFORE, EXPORT_DATE_WINDOW_DAYS);

/** El último día en que todavía se pudo emitir un comprobante con fecha del período (yyyymmdd). */
export function lastEmissionDayOf(periodo: VoucherDateRange): string {
  return addDaysToArcaDate(isoDateToArcaDate(periodo.hasta), LATE_EMISSION_DAYS);
}

/** Si ARCA dijo el último cuando ya no se podía fechar en el período: el día en la Argentina, como fecha ARCA. */
export function afterLastEmission(periodo: VoucherDateRange): (lastNumber: LastNumber) => boolean {
  const lastEmissionDay = lastEmissionDayOf(periodo);

  return (lastNumber) => formatDateAsArcaDate(new Date(lastNumber.consultadoEl)) > lastEmissionDay;
}

/** Lo que se busca en la base de una serie de la E, fuera del período. */
type SeriesLookup = VoucherSeries & { readonly numeros: readonly number[] };

/** Lo que se sabe de un tipo y punto de venta. */
export interface SeriesFacts extends CommandSeries {
  readonly boundary?: PeriodBoundary;
  /** Los números del período con su fecha. */
  readonly inMonth: ReadonlyMap<number, string>;
  /** La E (WSFEX): sus fechas pueden bajar con el número. */
  readonly isExport: boolean;
  readonly lastNumber?: LastNumber;
  readonly numbers: readonly number[];
  /** En la E, los números de la serie guardados fuera del período (de `outOfPeriod`), con su fecha. */
  readonly outside: ReadonlyMap<number, string>;
  /**
   * De `outside`, los que pueden ser de un número del período: a una distancia que WSFEX deja cruzar. Uno más lejos (una
   * homologación reiniciada en testing) no tapa un hueco.
   */
  readonly fillers: ReadonlySet<number>;
  /** En la E, todo lo guardado fuera del período que se conoce (`outside` y los vecinos), número → fecha. */
  readonly stored: ReadonlyMap<number, string>;
  /** En la E, los números ya buscados fuera del período. */
  readonly searched: ReadonlySet<number>;
}

/** Hasta cuántos números de una serie desordenada se buscan fuera del período; los de más quedan como huecos. */
const MAX_OUT_OF_ORDER_LOOKUPS = 1000;

/**
 * Lo que hay que buscar guardado fuera del mes en la E: en una serie desordenada, los números que faltan en el mes, y
 * en todas, lo que sigue de la cadena de anteriores y siguientes (`voucher-series.export-chain.ts`). Pura: quien la llama los
 * busca en la base y vuelve a llamarla con lo encontrado en `outOfPeriod` y lo buscado en `buscados`, hasta que no pide
 * nada. En WSFEv1 no pide nada: las fechas no bajan (error 10016), y una serie desordenada es una homologación
 * reiniciada en testing, donde un número viejo de otro mes no tapa un hueco. `isTrusted`: si
 * el último número que dijo ARCA vale para cerrar el período.
 */
export function exportSeriesLookups(
  input: VoucherSeriesInput,
  isTrusted: (lastNumber: LastNumber) => boolean,
): readonly SeriesLookup[] {
  const reach = exportReach(input.periodo);

  return collectSeries(input)
    .filter((facts) => facts.isExport)
    .map((facts) => {
      const gaps = isOutOfOrder(facts)
        ? missingNumbers(facts.numbers, MAX_OUT_OF_ORDER_LOOKUPS)
            .filter((numero) => !facts.searched.has(numero))
            .slice(0, MAX_OUT_OF_ORDER_LOOKUPS)
        : [];
      const chains = exportChains(facts, reach);
      // Hacia adelante, no más allá del último de ARCA, si sirve para este período: uno de antes, o menor que alguno
      // guardado, quedó viejo.
      const latest =
        facts.lastNumber !== undefined &&
        isTrusted(facts.lastNumber) &&
        [...facts.numbers, ...facts.stored.keys()].every((numero) => numero <= (facts.lastNumber?.numero ?? 0))
          ? facts.lastNumber.numero
          : undefined;
      const numeros = [
        ...new Set([
          ...gaps,
          ...(chains
            ? [
                ...chainLookup(chains.back, 'back', facts.searched),
                ...chainLookup(chains.forward, 'forward', facts.searched, latest),
              ]
            : []),
        ]),
      ];

      return { numeros, puntoVenta: facts.puntoVenta, tipo: facts.tipo };
    })
    .filter(({ numeros }) => numeros.length > 0);
}

/**
 * Las dos cadenas de una E: hacia atrás desde el anterior al primero del mes y hacia adelante desde el siguiente al
 * último. Sin comprobantes en el mes, desde el último guardado antes del mes (o, sin ese, desde el primero después).
 * Sin nada de eso, ninguna.
 */
function exportChains(
  facts: SeriesFacts,
  reach: ExportReach,
): { readonly back: ChainEnd; readonly forward: ChainEnd } | undefined {
  const first = facts.numbers[0];
  const last = facts.numbers.at(-1);
  const { next, previous } = facts.boundary ?? {};

  if (first !== undefined && last !== undefined) {
    return { back: walkBack(facts.stored, first - 1, reach), forward: walkForward(facts.stored, last + 1, reach) };
  }

  if (previous) {
    return {
      back: walkBack(facts.stored, previous.numero, reach),
      forward: walkForward(facts.stored, previous.numero + 1, reach),
    };
  }

  return next
    ? { back: walkBack(facts.stored, next.numero - 1, reach), forward: walkForward(facts.stored, next.numero, reach) }
    : undefined;
}

/** Lo leído fuera del período: lo encontrado, lo buscado y las series que no se terminaron de revisar. */
export interface OutOfPeriodRead {
  readonly buscados: readonly VoucherNumber[];
  readonly outOfPeriod: readonly PeriodVoucher[];
  readonly sinTerminar?: readonly VoucherSeries[];
}

/**
 * Cuántas vueltas de búsqueda fuera del mes como mucho (de a 1000 números por cadena): una serie que no se terminó de
 * revisar va a `sinRevisar`.
 */
const MAX_LOOKUP_ROUNDS = 20;

/**
 * En la E, lo guardado fuera del mes que hace falta para cerrar el mes (`exportSeriesLookups`): las cadenas de anteriores y
 * siguientes y, en una serie desordenada, los números que faltan en el mes. Se busca de a tandas hasta que no se pide
 * nada más. Son lecturas después de `readPeriod`: si otro proceso guarda en el medio, uno con fecha del mes no cuenta
 * como de afuera y uno nuevo solo puede alargar la cadena, así que a lo sumo se pide de más.
 */
export async function readOutOfPeriod(
  store: Pick<VoucherRecordStore, 'findByNumbers'>,
  lookupsFor: (found: Pick<VoucherSeriesInput, 'buscados' | 'outOfPeriod'>) => readonly SeriesLookup[],
): Promise<OutOfPeriodRead> {
  const outOfPeriod: PeriodVoucher[] = [];
  const buscados: VoucherNumber[] = [];

  for (let round = 0; ; round += 1) {
    const lookups = lookupsFor({ buscados, outOfPeriod });

    if (lookups.length === 0) {
      return { buscados, outOfPeriod };
    }

    if (round === MAX_LOOKUP_ROUNDS) {
      // Lo que todavía pedía no se pudo revisar: se dice así, no se pide un número que tal vez está guardado.
      return {
        buscados,
        outOfPeriod,
        sinTerminar: lookups.map(({ puntoVenta, tipo }) => ({ puntoVenta, tipo })),
      };
    }

    const found = await Promise.all(
      lookups.map(({ numeros, puntoVenta, tipo }) => store.findByNumbers(tipo, puntoVenta, numeros)),
    );

    outOfPeriod.push(...found.flat());
    buscados.push(
      ...lookups.flatMap(({ numeros, puntoVenta, tipo }) => numeros.map((numero) => ({ numero, puntoVenta, tipo }))),
    );
  }
}

/**
 * La numeración no sigue las fechas: el anterior al mes tiene un número mayor o igual al primero del mes, o el
 * siguiente, uno menor o igual al último. Pasa cuando ARCA reinicia la homologación en testing (los números vuelven a
 * empezar) y en WSFEX, que deja fechar unos días antes que el anterior (error 1500).
 */
function isOutOfOrder(facts: SeriesFacts): boolean {
  return crossingNeighbor(facts) !== undefined;
}

/** El vecino del mes que cruza la numeración: el anterior si su número no es menor al primero, si no el siguiente. */
export function crossingNeighbor({ boundary, numbers }: SeriesFacts): PeriodNeighbor | undefined {
  const first = numbers[0];
  const last = numbers.at(-1);

  if (first === undefined || last === undefined) {
    return undefined;
  }

  if (boundary?.previous !== undefined && boundary.previous.numero >= first) {
    return boundary.previous;
  }

  return boundary?.next !== undefined && boundary.next.numero <= last ? boundary.next : undefined;
}

/** Cada tipo y punto de venta conocido, por punto de venta y tipo, con sus números del mes ordenados y sin repetir. */
export function collectSeries({
  boundaries,
  facturaA,
  lastNumbers,
  outOfPeriod = [],
  periodo,
  records,
  buscados = [],
}: VoucherSeriesInput): SeriesFacts[] {
  const key = ({ puntoVenta, tipo }: VoucherSeries) => `${puntoVenta}-${tipo}`;
  const outsideOf = (series: VoucherSeries) =>
    isExportVoucherType(series.tipo)
      ? outOfPeriod.filter((voucher) => key(voucher) === key(series) && !isInPeriod(voucher.fecha, periodo))
      : [];
  const numbersOf = (series: VoucherSeries) =>
    records.filter((voucher) => key(voucher) === key(series)).map(({ numero }) => numero);
  const neighborsOf = (series: VoucherSeries) => {
    const boundary = boundaries.find((candidate) => key(candidate) === key(series));

    return [boundary?.previous, boundary?.next].filter((neighbor) => neighbor !== undefined);
  };
  const known = new Map(
    [...records, ...boundaries, ...lastNumbers].map(({ puntoVenta, tipo }) => [
      key({ puntoVenta, tipo }),
      { puntoVenta, tipo },
    ]),
  );

  return [...known.values()].toSorted(bySeries).map((series) => ({
    ...series,
    facturaA,
    boundary: boundaries.find((boundary) => key(boundary) === key(series)),
    lastNumber: lastNumbers.find((lastNumber) => key(lastNumber) === key(series)),
    inMonth: new Map(
      records.filter((voucher) => key(voucher) === key(series)).map(({ fecha, numero }) => [numero, fecha]),
    ),
    isExport: isExportVoucherType(series.tipo),
    numbers: [
      ...new Set(records.filter((voucher) => key(voucher) === key(series)).map(({ numero }) => numero)),
    ].toSorted((left, right) => left - right),
    // Solo lo que de verdad está fuera del mes (uno del mes guardado entre las dos lecturas no cuenta), y solo en la
    // E: en WSFEv1 las fechas no bajan.
    outside: new Map(outsideOf(series).map(({ fecha, numero }) => [numero, fecha])),
    stored: new Map(
      isExportVoucherType(series.tipo)
        ? chainCandidates([...neighborsOf(series), ...outsideOf(series)], numbersOf(series), exportReach(periodo)).map(
            ({ fecha, numero }) => [numero, fecha] as const,
          )
        : [],
    ),
    searched: new Set(buscados.filter((voucher) => key(voucher) === key(series)).map(({ numero }) => numero)),
    fillers: new Set(
      outsideOf(series)
        .filter(({ fecha }) => isWithinExportReach(fecha, exportReach(periodo)))
        .map(({ numero }) => numero),
    ),
  }));
}

function isInPeriod(fecha: string, { desde, hasta }: VoucherDateRange): boolean {
  return fecha >= desde && fecha <= hasta;
}

/**
 * Los números que faltan entre el menor y el mayor del mes, en rangos de seguidos. Uno guardado fuera del mes no falta:
 * es de otro mes (numeración desordenada).
 */
export function gapsOf(facts: SeriesFacts): SeriesGap[] {
  const gaps: SeriesGap[] = [];
  const known = [...facts.numbers, ...facts.fillers].toSorted((left, right) => left - right);
  const inRange = [...new Set(known)].filter(
    (numero) => numero >= (facts.numbers[0] ?? 0) && numero <= (facts.numbers.at(-1) ?? 0),
  );

  inRange.forEach((numero, index) => {
    const previous = inRange[index - 1];

    if (previous !== undefined && numero - previous > 1) {
      const desde = previous + 1;
      const hasta = numero - 1;

      gaps.push({
        comando: gapCommand(facts, desde, hasta),
        desde,
        hasta,
        puntoVenta: facts.puntoVenta,
        tipo: facts.tipo,
      });
    }
  });

  return gaps;
}

/** Cómo se cierra el final de una serie de la E. */
export interface ExportEdgesOptions {
  /** Si se pide el último número a ARCA cuando no se sabe (por defecto). En un período que sigue abierto, no. */
  readonly asksForLast?: boolean;
  /** Si el último número que dijo ARCA vale para cerrar el período. */
  readonly isTrusted: (lastNumber: LastNumber) => boolean;
}

/**
 * Los bordes de la E: cada cadena (`exportChains`) tiene que llegar a un comprobante guardado lejos del mes. Hacia
 * adelante también alcanza con que ARCA haya dicho el último (consultado cuando ya no se podía fechar en el mes) y que
 * hasta él estén todos guardados. Lo que falta se pide por número; sin un último de ARCA, con `arcli ultimos`. Sin
 * comprobantes en el mes, un problema en cualquiera de los dos lados es `mes`.
 */
export function exportEdgesOf(
  facts: SeriesFacts,
  reach: ExportReach,
  { asksForLast = true, isTrusted }: ExportEdgesOptions,
): SeriesEdge[] {
  const { lastNumber, numbers, puntoVenta, tipo } = facts;
  const series = { puntoVenta, tipo };
  const chains = exportChains(facts, reach);
  const hasMonth = numbers.length > 0;
  const latest = lastNumber !== undefined && isTrusted(lastNumber) ? lastNumber.numero : undefined;

  if (!chains) {
    // Solo un último de ARCA: confirma un mes sin comprobantes si dice que no hubo ninguno.
    if (latest !== undefined && latest > 0 && !asksForLast) {
      const comando = rangeCommand(facts, 1, latest);

      return [{ ...series, comando, desde: 1, haciaAtras: 1, hasta: latest, lado: 'mes' }];
    }

    return latest === 0 || !asksForLast
      ? []
      : [{ ...series, comando: recentCommand(facts), desde: 1, haciaAtras: 1, hasta: null, lado: 'mes' }];
  }

  const edges: SeriesEdge[] = [];

  if (chains.back.kind === 'missing') {
    const hasta = chains.back.numero;
    const before = Math.max(0, ...[...facts.stored.keys()].filter((numero) => numero < hasta));

    edges.push({
      ...series,
      comando: consultCommand(facts, hasta),
      // Con un anterior guardado, faltan todos los del medio; sin uno, solo se sabe de este.
      desde: before === 0 ? hasta : before + 1,
      hasta,
      haciaAtras: before + 1,
      lado: hasMonth ? 'inicio' : 'mes',
    });
  }

  const forward = chains.forward;
  const lado = hasMonth ? 'fin' : 'mes';

  if (forward.kind === 'missing') {
    // Lo guardado llega hasta forward.numero - 1: ARCA tiene que decir justo ese. Uno menor (una homologación
    // reiniciada en testing) no confirma nada, y sin uno, hay que preguntarlo.
    if (latest === undefined || latest < forward.numero - 1) {
      if (asksForLast) {
        edges.push({ ...series, comando: recentCommand(facts), desde: forward.numero, hasta: null, lado });
      }
    } else if (latest >= forward.numero) {
      // ARCA dijo un último más allá de lo guardado: hay que traer de ahí en adelante.
      edges.push({
        ...series,
        comando: rangeCommand(facts, forward.numero, latest),
        desde: forward.numero,
        hasta: latest,
        lado,
      });
    }
  }

  return edges;
}

/** De un número al último que dijo ARCA, con el comando que los trae juntos. */
export function rangeCommand({ facturaA, puntoVenta, tipo }: CommandSeries, desde: number, latest: number): string {
  return fetchRangeCommand({
    from: desde,
    latest,
    pointOfSale: puntoVenta,
    shortcut: voucherCommandType(tipo, facturaA),
  });
}

/** Uno solo se consulta; varios seguidos, con la misma regla que después de emitir un lote. */
export function gapCommand(facts: SeriesFacts, desde: number, hasta: number): string {
  if (desde === hasta) {
    return consultCommand(facts, desde);
  }

  const latest = facts.lastNumber?.numero;

  return fetchRangeCommand({
    from: desde,
    // Un último anterior al hueco no sirve: `ultimos` lista desde el último de verdad, que es otro.
    ...(latest !== undefined && latest >= hasta ? { latest } : {}),
    pointOfSale: facts.puntoVenta,
    shortcut: voucherCommandType(facts.tipo, facts.facturaA),
  });
}

/** El archivo que se baja de Mis Comprobantes, con el nombre de los ejemplos de la ayuda. */
export const IMPORT_COMMAND = 'arcli comprobantes importar emitidos.csv';

/** Cómo se traen los números que faltan: el comando y, si hace falta, algo que hay que saber antes de correrlo. */
export interface MissingFix {
  readonly comando: string;
  readonly detalle?: string;
}

/** Varios seguidos, con el archivo de Mis Comprobantes. */
export function importFix(desde: number, hasta: number): MissingFix & { readonly detalle: string } {
  return {
    comando: IMPORT_COMMAND,
    detalle: `Bajá de Mis Comprobantes un archivo que incluya del ${desde} al ${hasta}`,
  };
}

/**
 * Si faltan varios seguidos y su comando los trae de a uno (`<número>`): justo los que lista `ultimos`, con él, y si no,
 * con el archivo. En testing no hay archivo, y de la E no trae las que están en moneda extranjera
 * (`readIssuedVouchers`): ahí, y si el comando ya los trae juntos, nada. `last`: el último que dijo ARCA.
 */
export function longRangeFix(
  { comando, desde, hasta, ...series }: CommandSeries & Pick<SeriesEdge, 'comando' | 'desde' | 'hasta'>,
  environment: ArcliEnvironment,
  last?: number,
): MissingFix | undefined {
  if (
    environment === 'testing' ||
    isExportVoucherType(series.tipo) ||
    hasta === null ||
    !comando.includes('<número>')
  ) {
    return undefined;
  }

  return hasta === last && hasta - desde + 1 <= MAX_RECENT_VOUCHERS
    ? { comando: `${recentCommand(series)} --cantidad ${MAX_RECENT_VOUCHERS}` }
    : importFix(desde, hasta);
}

export function consultCommand({ facturaA, puntoVenta, tipo }: CommandSeries, numero: number): string {
  return `arcli consultar ${voucherCommandType(tipo, facturaA)} ${numero} --pv ${puntoVenta}`;
}

export function recentCommand({ facturaA, puntoVenta, tipo }: CommandSeries): string {
  return `arcli ultimos ${voucherCommandType(tipo, facturaA)} --pv ${puntoVenta}`;
}

export function bySeries(left: VoucherSeries, right: VoucherSeries): number {
  return left.puntoVenta - right.puntoVenta || left.tipo - right.tipo;
}

export function byNumber(left: VoucherNumber, right: VoucherNumber): number {
  return bySeries(left, right) || left.numero - right.numero;
}
