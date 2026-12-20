import {
  addDaysToArcaDate,
  arcaDateToIsoDate,
  formatDateAsArcaDate,
  isoDateToArcaDate,
} from '../../lib/dates/arca-date';
import { LONGEST_BILLING_DAYS_BEFORE } from '../billing/billing.rules';
import { EXPORT_DATE_WINDOW_DAYS } from '../export/export.dates';
import { fetchRangeCommand } from '../vouchers/voucher-fetch-command';
import type {
  LastNumber,
  PeriodBoundary,
  PeriodNeighbor,
  VoucherNumber,
  VoucherPeriod,
} from '../vouchers/voucher-record-store';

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
} from './vat-book.export-chain';
import { isExportVoucherType, isVatBookVoucherType, lacksFullDetail, vatBookShortcut } from './vat-book.voucher-types';

/*
 * Qué falta para que el mes esté entero: ARCA pide "integridad, correlatividad y consecutividad" de las operaciones
 * (página de IVA Simple), y ARCLI no sabe todo lo emitido, pero sí qué no sabe. Pura: entra lo leído de la base y sale
 * cada problema con el comando que lo arregla. Los comandos no llevan el entorno: lo agrega quien los muestra.
 */

/** El mes, del primero al último día, en `YYYY-MM-DD`. */
interface VatBookPeriod {
  readonly desde: string;
  readonly hasta: string;
}

/** Tipo y punto de venta: lo que tiene numeración propia. */
interface VoucherSeries {
  readonly puntoVenta: number;
  readonly tipo: number;
}

/** Un comprobante vigente del mes (lo que hace falta de `readPeriod`). */
export interface PeriodVoucher extends VoucherNumber {
  readonly detalleCompleto?: boolean;
  readonly fecha: string;
}

/**
 * Lo que devuelve `readPeriod` (`VoucherPeriod`) y el mes que se leyó: `{ ...await store.readPeriod(desde, hasta),
 * periodo: { desde, hasta } }`. De cada comprobante alcanza con el número, la fecha y si tiene el detalle.
 */
export interface VatBookCompletenessInput extends Omit<VoucherPeriod, 'records'> {
  /**
   * En la E, los números que ya se buscaron fuera del mes (`exportLookups`): uno que se buscó y no está, falta. Sin
   * indicar, ninguno.
   */
  readonly buscados?: readonly VoucherNumber[];
  /**
   * En la E, las series en las que se dejó de buscar fuera del mes sin terminar la cadena (demasiados comprobantes cerca
   * del mes): no se pueden revisar, y no se pide un número que tal vez ya está guardado.
   */
  readonly sinTerminar?: readonly VoucherSeries[];
  /**
   * Lo guardado fuera del mes con los números que pide `exportLookups`: en la E, la cadena de los anteriores y los
   * siguientes del mes, y en una serie cuya numeración no sigue las fechas, los que faltan en el mes.
   */
  readonly outOfPeriod?: readonly PeriodVoucher[];
  readonly periodo: VatBookPeriod;
  readonly records: readonly PeriodVoucher[];
}

/** Cada problema trae el comando que lo arregla (`arcli consultar fb 121 --pv 3`), uno por grupo. */
interface VatBookGap extends VoucherSeries {
  readonly comando: string;
  readonly desde: number;
  readonly hasta: number;
}

interface VatBookEdge extends VoucherSeries {
  readonly comando: string;
  /** `inicio`: puede haber del mes antes del primero; `fin`: después del último; `mes`: no hay del mes y no se sabe. */
  readonly lado: 'fin' | 'inicio' | 'mes';
}

interface VatBookMissingDetail extends VoucherNumber {
  readonly comando: string;
}

/** Un comprobante guardado, por su número y su fecha (`YYYY-MM-DD`). */
interface DatedNumber {
  readonly fecha: string;
  readonly numero: number;
}

/**
 * Una serie con la numeración que no sigue las fechas, con un par que lo muestra: `fuera`, uno de otro mes con un
 * número del rango del mes (o el vecino que lo cruza), y `dentro`, el del mes de al lado.
 */
export interface OutOfOrderSeries extends VoucherSeries {
  readonly dentro: DatedNumber;
  readonly fuera: DatedNumber;
}

/**
 * Las series con la numeración que no sigue las fechas (un anterior al mes con número mayor que el primero del mes, o
 * un siguiente con número menor que el último): solo están si hay alguna. En la E, sus huecos se miran contra lo
 * guardado fuera del mes (`outOfPeriod`).
 */
interface OutOfOrder {
  readonly desordenadas?: readonly OutOfOrderSeries[];
}

export type VatBookCompleteness =
  | (OutOfOrder & { readonly completo: true; readonly revisado: readonly VoucherSeries[] })
  | (OutOfOrder & {
      readonly bordes: readonly VatBookEdge[];
      readonly completo: false;
      readonly huecos: readonly VatBookGap[];
      readonly revisado: readonly VoucherSeries[];
      readonly sinDetalle: readonly VatBookMissingDetail[];
      /** Las series de la E que no se pudieron revisar: demasiados comprobantes seguidos cerca del mes. */
      readonly sinRevisar: readonly VoucherSeries[];
      /**
       * Con un borde `fin` o `mes`: el último día en que todavía se pudo emitir un comprobante con fecha del mes
       * (`YYYY-MM-DD`). Un `arcli ultimos` lo confirma si se corre desde el día siguiente; antes, no alcanza.
       */
      readonly ultimosDespuesDel?: string;
    });

/** Lo que se sabe de un tipo y punto de venta. */
interface SeriesFacts extends VoucherSeries {
  readonly boundary?: PeriodBoundary;
  /** Los números del mes con su fecha. */
  readonly inMonth: ReadonlyMap<number, string>;
  /** La E (WSFEX): sus fechas pueden bajar con el número. */
  readonly isExport: boolean;
  readonly lastNumber?: LastNumber;
  readonly numbers: readonly number[];
  /** En la E, los números de la serie guardados fuera del mes (de `outOfPeriod`), con su fecha. */
  readonly outside: ReadonlyMap<number, string>;
  /**
   * De `outside`, los que pueden ser de un número del mes: a una distancia que WSFEX deja cruzar. Uno más lejos (una
   * homologación reiniciada en testing) no tapa un hueco.
   */
  readonly fillers: ReadonlySet<number>;
  /** En la E, todo lo guardado fuera del mes que se conoce (`outside` y los vecinos), número → fecha. */
  readonly stored: ReadonlyMap<number, string>;
  /** En la E, los números ya buscados fuera del mes. */
  readonly searched: ReadonlySet<number>;
}

/** Hasta cuántos números de una serie desordenada se buscan fuera del mes; los de más quedan como huecos. */
const MAX_OUT_OF_ORDER_LOOKUPS = 1000;

/**
 * ARCA deja fechar un comprobante unos días antes del día en que se emite: después del fin del mes todavía pueden
 * aparecer comprobantes con fecha del mes. Hasta 10 días en WSFEv1 (servicios; 5 en productos y FCE, error 10016) y 5
 * en WSFEX (error 1500). Se usa la mayor para todos: la base no siempre sabe el concepto.
 */
const LATE_EMISSION_DAYS = Math.max(LONGEST_BILLING_DAYS_BEFORE, EXPORT_DATE_WINDOW_DAYS);

/**
 * Pura: qué falta para que el mes esté entero. `revisado`, los tipos y puntos de venta que miró: los que
 * aparecen en lo guardado o en los últimos números y entran en el libro (una C vieja de cuando era monotributista no
 * frena el libro de un inscripto).
 */
export function checkVatBookCompleteness(input: VatBookCompletenessInput): VatBookCompleteness {
  const unfinished = new Set((input.sinTerminar ?? []).map(seriesKey));
  const sinRevisar = collectSeries(input)
    .filter((facts) => unfinished.has(seriesKey(facts)))
    .map(({ puntoVenta, tipo }) => ({ puntoVenta, tipo }));
  const series = collectSeries(input);
  const lastEmissionDay = lastEmissionDayOf(input.periodo);
  const isAfterLastEmission = afterLastEmission(input.periodo);

  const huecos = series.flatMap(gapsOf);
  const reach = exportReach(input.periodo);
  // Una serie sin terminar de revisar no pide bordes: el número que pediría puede estar guardado.
  const bordes = series
    .filter((facts) => !unfinished.has(seriesKey(facts)))
    .flatMap((facts) => edgesOf(facts, reach, isAfterLastEmission));
  const sinDetalle = input.records
    .filter((voucher) => isVatBookVoucherType(voucher.tipo) && lacksFullDetail(voucher))
    .toSorted(byNumber)
    .map(({ numero, puntoVenta, tipo }) => ({
      comando: `${consultCommand(tipo, numero, puntoVenta)} --arca`,
      numero,
      puntoVenta,
      tipo,
    }));
  const revisado = series.map(({ puntoVenta, tipo }) => ({ puntoVenta, tipo }));
  const outOfOrder = series.flatMap((facts) => outOfOrderExample(facts, input.periodo));
  const desordenadas = outOfOrder.length > 0 ? { desordenadas: outOfOrder } : {};

  if (huecos.length === 0 && bordes.length === 0 && sinDetalle.length === 0 && sinRevisar.length === 0) {
    return { completo: true, ...desordenadas, revisado };
  }

  const needsRecent = bordes.some(({ lado }) => lado !== 'inicio');

  return {
    bordes,
    completo: false,
    ...desordenadas,
    huecos,
    revisado,
    sinDetalle,
    sinRevisar,
    ...(needsRecent ? { ultimosDespuesDel: arcaDateToIsoDate(lastEmissionDay) } : {}),
  };
}

function seriesKey({ puntoVenta, tipo }: VoucherSeries): string {
  return `${puntoVenta}-${tipo}`;
}

/** El último día en que todavía se pudo emitir un comprobante con fecha del mes (yyyymmdd). */
function lastEmissionDayOf(periodo: VatBookPeriod): string {
  return addDaysToArcaDate(isoDateToArcaDate(periodo.hasta), LATE_EMISSION_DAYS);
}

/** Si ARCA dijo el último cuando ya no se podía fechar en el mes: el día en la Argentina, como fecha ARCA. */
function afterLastEmission(periodo: VatBookPeriod): (lastNumber: LastNumber) => boolean {
  const lastEmissionDay = lastEmissionDayOf(periodo);

  return (lastNumber) => formatDateAsArcaDate(new Date(lastNumber.consultadoEl)) > lastEmissionDay;
}

/**
 * Lo que hay que buscar guardado fuera del mes en la E: en una serie desordenada, los números que faltan en el mes, y
 * en todas, lo que sigue de la cadena de anteriores y siguientes (`vat-book.export-chain.ts`). Pura: quien la llama los
 * busca en la base y vuelve a llamarla con lo encontrado en `outOfPeriod` y lo buscado en `buscados`, hasta que no pide
 * nada. En WSFEv1 no pide nada: las fechas no bajan (error 10016), y una serie desordenada es una homologación
 * reiniciada en testing, donde un número viejo de otro mes no tapa un hueco del mes.
 */
export function exportLookups(
  input: VatBookCompletenessInput,
): ReadonlyArray<VoucherSeries & { readonly numeros: readonly number[] }> {
  const reach = exportReach(input.periodo);
  const isAfterLastEmission = afterLastEmission(input.periodo);

  return collectSeries(input)
    .filter((facts) => facts.isExport)
    .map((facts) => {
      const gaps = isOutOfOrder(facts)
        ? missingNumbers(facts.numbers, MAX_OUT_OF_ORDER_LOOKUPS)
            .filter((numero) => !facts.searched.has(numero))
            .slice(0, MAX_OUT_OF_ORDER_LOOKUPS)
        : [];
      const chains = exportChains(facts, reach);
      // Hacia adelante, no más allá del último de ARCA, si lo dijo cuando ya no se podía fechar en el mes: uno de antes
      // pudo quedar viejo.
      const latest =
        facts.lastNumber !== undefined && isAfterLastEmission(facts.lastNumber) ? facts.lastNumber.numero : undefined;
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

/**
 * Un par que muestra que la numeración no sigue las fechas; nada si la sigue. El de afuera con fecha antes del mes va
 * con el mayor del mes que no lo supera; con fecha después, con el menor que no queda debajo.
 */
function outOfOrderExample(facts: SeriesFacts, { hasta }: VatBookPeriod): OutOfOrderSeries[] {
  const crossing = crossingNeighbor(facts);

  if (!crossing) {
    return [];
  }

  const first = facts.numbers[0] ?? 0;
  const last = facts.numbers.at(-1) ?? 0;
  const filled = [...facts.outside.entries()]
    .filter(([numero]) => facts.fillers.has(numero) && numero > first && numero < last)
    .map(([numero, fecha]) => ({ fecha, numero }));
  const fuera = filled[0] ?? crossing;
  const near =
    fuera.fecha > hasta
      ? (facts.numbers.find((numero) => numero >= fuera.numero) ?? last)
      : (facts.numbers.findLast((numero) => numero <= fuera.numero) ?? first);

  return [
    {
      dentro: { fecha: facts.inMonth.get(near) ?? '', numero: near },
      fuera: { fecha: fuera.fecha, numero: fuera.numero },
      puntoVenta: facts.puntoVenta,
      tipo: facts.tipo,
    },
  ];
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
function crossingNeighbor({ boundary, numbers }: SeriesFacts): PeriodNeighbor | undefined {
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
function collectSeries({
  boundaries,
  lastNumbers,
  outOfPeriod = [],
  periodo,
  records,
  buscados = [],
}: VatBookCompletenessInput): SeriesFacts[] {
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

  return [...known.values()]
    .filter(({ tipo }) => isVatBookVoucherType(tipo))
    .toSorted(bySeries)
    .map((series) => ({
      ...series,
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
          ? chainCandidates(
              [...neighborsOf(series), ...outsideOf(series)],
              numbersOf(series),
              exportReach(periodo),
            ).map(({ fecha, numero }) => [numero, fecha] as const)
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

function isInPeriod(fecha: string, { desde, hasta }: VatBookPeriod): boolean {
  return fecha >= desde && fecha <= hasta;
}

/**
 * Los números que faltan entre el menor y el mayor del mes, en rangos de seguidos. Uno guardado fuera del mes no falta:
 * es de otro mes (numeración desordenada).
 */
function gapsOf(facts: SeriesFacts): VatBookGap[] {
  const gaps: VatBookGap[] = [];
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

/**
 * Los bordes del mes. En WSFEv1 la numeración de un tipo y punto de venta es correlativa y las fechas no bajan (error
 * 10016 del manual WSFEv1): el anterior al primero del mes guardado antes del mes (o el primero es el 1), y el
 * siguiente al último guardado después del mes, o ARCA diciendo que el último es ese cuando ya no se podía emitir con
 * fecha del mes. En la E las fechas pueden bajar: ver `exportEdgesOf`.
 */
function edgesOf(
  facts: SeriesFacts,
  reach: ExportReach,
  isAfterLastEmission: (lastNumber: LastNumber) => boolean,
): VatBookEdge[] {
  if (facts.isExport) {
    return exportEdgesOf(facts, reach, isAfterLastEmission);
  }

  const { boundary, lastNumber, numbers, puntoVenta, tipo } = facts;
  const series = { puntoVenta, tipo };
  const first = numbers[0];
  const last = numbers.at(-1);
  const lastConfirmed = (numero: number) =>
    boundary?.next?.numero === numero + 1 ||
    (lastNumber !== undefined && isAfterLastEmission(lastNumber) && lastNumber.numero === numero);

  if (first === undefined || last === undefined) {
    // Sin comprobantes en el mes: el último guardado antes del mes tiene que seguir siendo el último al fin del mes.
    return lastConfirmed(boundary?.previous?.numero ?? 0)
      ? []
      : [{ ...series, comando: recentCommand(series), lado: 'mes' }];
  }

  const edges: VatBookEdge[] = [];

  if (first !== 1 && boundary?.previous?.numero !== first - 1) {
    edges.push({ ...series, comando: consultCommand(tipo, first - 1, puntoVenta), lado: 'inicio' });
  }

  if (!lastConfirmed(last)) {
    edges.push({ ...series, comando: recentCommand(series), lado: 'fin' });
  }

  return edges;
}

/**
 * Los bordes de la E: cada cadena (`exportChains`) tiene que llegar a un comprobante guardado lejos del mes. Hacia
 * adelante también alcanza con que ARCA haya dicho el último (consultado cuando ya no se podía fechar en el mes) y que
 * hasta él estén todos guardados. Lo que falta se pide por número; sin un último de ARCA, con `arcli ultimos`. Sin
 * comprobantes en el mes, un problema en cualquiera de los dos lados es `mes`.
 */
function exportEdgesOf(
  facts: SeriesFacts,
  reach: ExportReach,
  isAfterLastEmission: (lastNumber: LastNumber) => boolean,
): VatBookEdge[] {
  const { lastNumber, numbers, puntoVenta, tipo } = facts;
  const series = { puntoVenta, tipo };
  const chains = exportChains(facts, reach);
  const hasMonth = numbers.length > 0;
  const latest = lastNumber !== undefined && isAfterLastEmission(lastNumber) ? lastNumber.numero : undefined;

  if (!chains) {
    // Solo un último de ARCA: confirma un mes sin comprobantes si dice que no hubo ninguno.
    return latest === 0 ? [] : [{ ...series, comando: recentCommand(series), lado: 'mes' }];
  }

  const edges: VatBookEdge[] = [];

  if (chains.back.kind === 'missing') {
    edges.push({
      ...series,
      comando: consultCommand(tipo, chains.back.numero, puntoVenta),
      lado: hasMonth ? 'inicio' : 'mes',
    });
  }

  const forward = chains.forward;
  const lado = hasMonth ? 'fin' : 'mes';

  // Lo guardado llega hasta forward.numero - 1: ARCA tiene que decir justo ese. Uno menor (una homologación reiniciada
  // en testing) no confirma nada, y sin uno, hay que preguntarlo.
  if (forward.kind === 'missing' && (latest === undefined || latest < forward.numero - 1)) {
    edges.push({ ...series, comando: recentCommand(series), lado });
  } else if (forward.kind === 'missing' && latest !== undefined && latest >= forward.numero) {
    // ARCA dijo un último más allá de lo guardado: hay que traer de ahí en adelante.
    const shortcut = vatBookShortcut(tipo);

    edges.push({
      ...series,
      comando: fetchRangeCommand({ from: forward.numero, latest, pointOfSale: puntoVenta, shortcut }),
      lado,
    });
  }

  return edges;
}

/** Uno solo se consulta; varios seguidos, con la misma regla que después de emitir un lote. */
function gapCommand(facts: SeriesFacts, desde: number, hasta: number): string {
  if (desde === hasta) {
    return consultCommand(facts.tipo, desde, facts.puntoVenta);
  }

  const latest = facts.lastNumber?.numero;

  return fetchRangeCommand({
    from: desde,
    // Un último anterior al hueco no sirve: `ultimos` lista desde el último de verdad, que es otro.
    ...(latest !== undefined && latest >= hasta ? { latest } : {}),
    pointOfSale: facts.puntoVenta,
    shortcut: vatBookShortcut(facts.tipo),
  });
}

function consultCommand(tipo: number, numero: number, puntoVenta: number): string {
  return `arcli consultar ${vatBookShortcut(tipo)} ${numero} --pv ${puntoVenta}`;
}

function recentCommand({ puntoVenta, tipo }: VoucherSeries): string {
  return `arcli ultimos ${vatBookShortcut(tipo)} --pv ${puntoVenta}`;
}

function bySeries(left: VoucherSeries, right: VoucherSeries): number {
  return left.puntoVenta - right.puntoVenta || left.tipo - right.tipo;
}

function byNumber(left: VoucherNumber, right: VoucherNumber): number {
  return bySeries(left, right) || left.numero - right.numero;
}
