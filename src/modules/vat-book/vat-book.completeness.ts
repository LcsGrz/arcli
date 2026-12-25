import { arcaDateToIsoDate } from '../../lib/dates/arca-date';
import type { ArcliEnvironment } from '../config/config.schemas';
import { endOf, type MissingVouchers, startOf } from '../period-vouchers/period-vouchers.missing';
import type { LastNumber, VoucherNumber } from '../vouchers/voucher-record-store';
import {
  afterLastEmission,
  byNumber,
  collectSeries,
  consultCommand,
  crossingNeighbor,
  exportEdgesOf,
  exportSeriesLookups,
  gapsOf,
  lastEmissionDayOf,
  longRangeFix,
  type PeriodVoucher,
  recentCommand,
  type SeriesEdge,
  type SeriesFacts,
  type SeriesGap,
  type VoucherDateRange,
  type VoucherSeries,
  type VoucherSeriesInput,
} from '../vouchers/voucher-series';
import { type ExportReach, exportReach } from '../vouchers/voucher-series.export-chain';

import { isVatBookVoucherType, lacksFullDetail, type VoucherDetail } from './vat-book.voucher-types';

/*
 * Qué falta para que el mes esté entero: ARCA pide "integridad, correlatividad y consecutividad" de las operaciones
 * (página de IVA Simple), y ARCLI no sabe todo lo emitido, pero sí qué no sabe. Pura: entra lo leído de la base y sale
 * cada problema con el comando que lo arregla. Los huecos y las cadenas de la E son los de `voucher-series.ts`; acá está
 * lo estricto del libro. Los comandos no llevan el entorno: lo agrega quien los muestra.
 */

/** Lo que se leyó del mes (`{ ...await store.readPeriod(desde, hasta), periodo: { desde, hasta } }`) y de afuera. */
export interface VatBookCompletenessInput extends VoucherSeriesInput {
  /** En testing no hay archivo de Mis Comprobantes para importar. */
  readonly environment: ArcliEnvironment;
  readonly records: ReadonlyArray<PeriodVoucher & VoucherDetail>;
  /**
   * En la E, las series en las que se dejó de buscar fuera del mes sin terminar la cadena (demasiados comprobantes cerca
   * del mes): no se pueden revisar, y no se pide un número que tal vez ya está guardado.
   */
  readonly sinTerminar?: readonly VoucherSeries[];
}

/** Un borde sin confirmar, con el comando que lo arregla (`arcli consultar fb 121 --pv 3`). */
interface VatBookEdge extends Omit<SeriesEdge, 'desde' | 'hasta'> {
  /** Si faltan varios seguidos y se traen con el archivo de Mis Comprobantes, cuáles. No sale en `detalles`. */
  readonly archivo?: NumberSpan;
}

/** Los dos incluidos. */
export type NumberSpan = Pick<SeriesGap, 'desde' | 'hasta'>;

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

/** Una serie importada sin nada que confirme su último número, con el último guardado hasta el fin del mes. */
export interface UnconfirmedSeries extends VoucherSeries {
  readonly hasta: number;
}

export type VatBookCompleteness =
  | (OutOfOrder & {
      readonly completo: true;
      readonly revisado: readonly VoucherSeries[];
      /** Avisa, no frena. Solo está si hay alguna. */
      readonly sinConfirmar?: readonly UnconfirmedSeries[];
    })
  | (OutOfOrder & {
      readonly bordes: readonly VatBookEdge[];
      readonly completo: false;
      readonly huecos: readonly SeriesGap[];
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

/**
 * Pura: qué falta para que el mes esté entero. `revisado`, los tipos y puntos de venta que miró: los que
 * aparecen en lo guardado o en los últimos números y entran en el libro (una C vieja de cuando era monotributista no
 * frena el libro de un inscripto).
 */
export function checkVatBookCompleteness(input: VatBookCompletenessInput): VatBookCompleteness {
  const unfinished = new Set((input.sinTerminar ?? []).map(seriesKey));
  const series = collectSeries(onlyInVatBook(input));
  const sinRevisar = series
    .filter((facts) => unfinished.has(seriesKey(facts)))
    .map(({ puntoVenta, tipo }) => ({ puntoVenta, tipo }));
  const lastEmissionDay = lastEmissionDayOf(input.periodo);
  const isAfterLastEmission = afterLastEmission(input.periodo);

  const huecos = series.flatMap(gapsOf).map((gap) => ({
    ...gap,
    comando: longRangeFix({ ...gap, facturaA: input.facturaA }, input.environment)?.comando ?? gap.comando,
  }));
  const reach = exportReach(input.periodo);
  // Una serie sin terminar de revisar no pide bordes: el número que pediría puede estar guardado.
  const edges = series
    .filter((facts) => !unfinished.has(seriesKey(facts)))
    .flatMap((facts) =>
      edgesOf(facts, reach, isAfterLastEmission, input.environment).map((edge) => ({
        edge,
        hasta: unconfirmedLast(input, facts, edge),
      })),
    );
  const bordes = edges.flatMap(({ edge, hasta }) => (hasta === undefined ? [edge] : []));
  const sinConfirmar = edges.flatMap(({ edge: { puntoVenta, tipo }, hasta }) =>
    hasta === undefined ? [] : [{ hasta, puntoVenta, tipo }],
  );
  const sinDetalle = input.records
    .filter((voucher) => isVatBookVoucherType(voucher.tipo) && lacksFullDetail(voucher))
    .toSorted(byNumber)
    .map(({ numero, puntoVenta, tipo }) => {
      const command = consultCommand({ facturaA: input.facturaA, puntoVenta, tipo }, numero);

      return { comando: `${command} --arca`, numero, puntoVenta, tipo };
    });
  const revisado = series.map(({ puntoVenta, tipo }) => ({ puntoVenta, tipo }));
  const outOfOrder = series.flatMap((facts) => outOfOrderExample(facts, input.periodo));
  const desordenadas = outOfOrder.length > 0 ? { desordenadas: outOfOrder } : {};

  if (huecos.length === 0 && bordes.length === 0 && sinDetalle.length === 0 && sinRevisar.length === 0) {
    return { completo: true, ...desordenadas, revisado, ...(sinConfirmar.length > 0 ? { sinConfirmar } : {}) };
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

/** Si todo lo leído de la serie (lo del mes y sus vecinos) salió de un archivo de ARCA: se hizo en la web. */
export function isImportedSeries(
  { boundaries, records }: Pick<VatBookCompletenessInput, 'boundaries' | 'records'>,
  series: VoucherSeries,
): boolean {
  const key = seriesKey(series);
  const { next, previous } = boundaries.find((boundary) => seriesKey(boundary) === key) ?? {};
  const vouchers = [
    ...records.filter((voucher) => seriesKey(voucher) === key),
    ...[previous, next].filter((neighbor) => neighbor !== undefined),
  ];

  return vouchers.length > 0 && vouchers.every(({ fuente }) => fuente === 'importado');
}

/**
 * Si lo que falta en un borde se trae importando otro archivo: la serie es toda importada, y por web service ARCA puede
 * no tenerla. Si ARCA ya informó su último número y no hay uno guardado después del mes, la conoce: alcanza con volver a
 * correr `arcli ultimos`.
 */
export function isFixedByImporting(
  input: Pick<VatBookCompletenessInput, 'boundaries' | 'lastNumbers' | 'records'>,
  edge: VatBookEdge,
): boolean {
  const key = seriesKey(edge);
  const isKnown = input.lastNumbers.some((last) => seriesKey(last) === key && last.numero > 0);
  const hasNext = input.boundaries.some((boundary) => seriesKey(boundary) === key && boundary.next);

  return isImportedSeries(input, edge) && !(edge.comando.startsWith('arcli ultimos ') && isKnown && !hasNext);
}

/**
 * El último guardado de una serie hecha en la web, si el borde es que ARCA nunca informó cuál es el último (o informó
 * 0): por web service puede no conocerla, así que `arcli ultimos` no lo arregla y el libro avisa en vez de frenar. Con
 * uno guardado después del mes, no: se sabe que hay más, y alguno de los que faltan puede ser del mes.
 */
function unconfirmedLast(
  input: VatBookCompletenessInput,
  facts: SeriesFacts,
  { comando }: VatBookEdge,
): number | undefined {
  return comando === recentCommand(facts) &&
    !facts.lastNumber?.numero &&
    !facts.boundary?.next &&
    isImportedSeries(input, facts)
    ? (facts.numbers.at(-1) ?? facts.boundary?.previous?.numero)
    : undefined;
}

/**
 * Lo que hay que buscar guardado fuera del mes para la E (`exportSeriesLookups`), solo de lo que entra en el libro. El
 * último de ARCA vale si lo dijo cuando ya no se podía fechar en el mes.
 */
export function exportLookups(input: VoucherSeriesInput) {
  return exportSeriesLookups(onlyInVatBook(input), afterLastEmission(input.periodo));
}

/** Lo leído, sin los tipos que no entran en el libro (la C). */
function onlyInVatBook<T extends VoucherSeriesInput>(input: T): T {
  const inBook = ({ tipo }: { readonly tipo: number }) => isVatBookVoucherType(tipo);

  return {
    ...input,
    boundaries: input.boundaries.filter(inBook),
    lastNumbers: input.lastNumbers.filter(inBook),
    records: input.records.filter(inBook),
  };
}

function seriesKey({ puntoVenta, tipo }: VoucherSeries): string {
  return `${puntoVenta}-${tipo}`;
}

/**
 * Un par que muestra que la numeración no sigue las fechas; nada si la sigue. El de afuera con fecha antes del mes va
 * con el mayor del mes que no lo supera; con fecha después, con el menor que no queda debajo.
 */
function outOfOrderExample(facts: SeriesFacts, { hasta }: VoucherDateRange): OutOfOrderSeries[] {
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
 * Los bordes del mes. En WSFEv1 la numeración de un tipo y punto de venta es correlativa y las fechas no bajan (error
 * 10016 del manual WSFEv1): el anterior al primero del mes guardado antes del mes (o el primero es el 1), y el
 * siguiente al último guardado después del mes, o ARCA diciendo que el último es ese cuando ya no se podía emitir con
 * fecha del mes. Si por lo guardado o lo que dijo ARCA se sabe que faltan varios seguidos, dice cuáles con la misma
 * regla que un hueco (`longRangeFix`). En la E las fechas pueden bajar: ver `exportEdgesOf`.
 */
function edgesOf(
  facts: SeriesFacts,
  reach: ExportReach,
  isAfterLastEmission: (lastNumber: LastNumber) => boolean,
  environment: ArcliEnvironment,
): VatBookEdge[] {
  if (facts.isExport) {
    return exportEdgesOf(facts, reach, { isTrusted: isAfterLastEmission }).map(
      ({ comando, lado, puntoVenta, tipo }) => ({ comando, lado, puntoVenta, tipo }),
    );
  }

  const { boundary, lastNumber, numbers, puntoVenta, tipo } = facts;
  const series = { puntoVenta, tipo };
  const first = numbers[0];
  const last = numbers.at(-1);
  /** `comando` no cambia: el archivo va en el texto. */
  const edge = (lado: VatBookEdge['lado'], comando: string, [missing]: readonly MissingVouchers[]): VatBookEdge => ({
    ...series,
    ...(missing && missing.hasta !== null && longRangeFix(missing, environment, lastNumber?.numero)?.detalle
      ? { archivo: { desde: missing.desde, hasta: missing.hasta } }
      : {}),
    comando,
    lado,
  });
  const after = () => endOf(facts, false, isAfterLastEmission);
  const lastConfirmed = (numero: number) =>
    boundary?.next?.numero === numero + 1 ||
    (lastNumber !== undefined && isAfterLastEmission(lastNumber) && lastNumber.numero === numero);

  if (first === undefined || last === undefined) {
    // Sin comprobantes en el mes: el último guardado antes del mes tiene que seguir siendo el último al fin del mes.
    return lastConfirmed(boundary?.previous?.numero ?? 0) ? [] : [edge('mes', recentCommand(facts), after())];
  }

  const edges: VatBookEdge[] = [];

  if (first !== 1 && boundary?.previous?.numero !== first - 1) {
    edges.push(edge('inicio', consultCommand(facts, first - 1), startOf(facts)));
  }

  if (!lastConfirmed(last)) {
    edges.push(edge('fin', recentCommand(facts), after()));
  }

  return edges;
}
