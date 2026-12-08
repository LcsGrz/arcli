import { formatDateAsArcaDate, isoDateToArcaDate } from '../../lib/dates/arca-date';
import { MAX_RECENT_VOUCHERS } from '../vouchers/voucher-history';
import type { VoucherNumber } from '../vouchers/voucher-record-store';

import { isVatBookVoucherType, voucherShortcut } from './vat-book.voucher-types';

/*
 * Qué falta para que el mes esté entero (diseño del Libro IVA Digital, 4): ARCA pide "integridad, correlatividad y
 * consecutividad" y ARCLI no sabe todo lo emitido, pero sí qué no sabe. Pura: entra lo leído de la base y sale cada
 * problema con el comando que lo arregla. Los comandos no llevan el entorno (`--testing`): lo agrega quien los muestra.
 */

/*
 * `PeriodBoundary` y `LastNumber` son, campo por campo, los del puerto `VoucherRecordStore` (`findPeriodBoundaries` y
 * `lastNumbers`), que todavía no está en esta rama: cuando esté, se importan de ahí y se borran estos.
 */

/** Un vecino del período: un comprobante guardado fuera del mes. */
interface PeriodNeighbor {
  readonly fecha: string;
  readonly numero: number;
}

/**
 * Un tipo y punto de venta con algún comprobante vigente guardado, y sus vecinos fuera de un período. Cada vecino está
 * solo si lo hay.
 */
export interface PeriodBoundary {
  readonly puntoVenta: number;
  readonly tipo: number;
  /** El vigente de número más alto con fecha anterior al período. */
  readonly previous?: PeriodNeighbor;
  /** El vigente de número más bajo con fecha posterior al período. */
  readonly next?: PeriodNeighbor;
}

/** Una fila de `ultimos_numeros`: el último número que informó ARCA y cuándo se le preguntó (ISO UTC). */
export interface LastNumber {
  readonly consultadoEl: string;
  /** 0 es "todavía ninguno". */
  readonly numero: number;
  readonly puntoVenta: number;
  readonly tipo: number;
}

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

/** Un comprobante vigente del mes (lo que hace falta de `findByPeriod`). */
export interface PeriodVoucher extends VoucherNumber {
  readonly detalleCompleto?: boolean;
  readonly fecha: string;
}

export interface VatBookCompletenessInput {
  readonly bordes: readonly PeriodBoundary[];
  readonly comprobantes: readonly PeriodVoucher[];
  readonly periodo: VatBookPeriod;
  readonly ultimosNumeros: readonly LastNumber[];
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

export type VatBookCompleteness =
  | { readonly completo: true; readonly revisado: readonly VoucherSeries[] }
  | {
      readonly bordes: readonly VatBookEdge[];
      readonly completo: false;
      readonly huecos: readonly VatBookGap[];
      readonly revisado: readonly VoucherSeries[];
      readonly sinDetalle: readonly VatBookMissingDetail[];
    };

/** Lo que se sabe de un tipo y punto de venta. */
interface SeriesFacts extends VoucherSeries {
  readonly boundary?: PeriodBoundary;
  readonly lastNumber?: LastNumber;
  readonly numbers: readonly number[];
}

/**
 * Pura: qué falta para que el mes esté entero (diseño §4). `revisado`, los tipos y puntos de venta que miró: los que
 * aparecen en lo guardado o en los últimos números y entran en el libro (una C vieja de cuando era monotributista no
 * frena el libro de un inscripto).
 */
export function checkVatBookCompleteness(input: VatBookCompletenessInput): VatBookCompleteness {
  const series = collectSeries(input);
  const monthEnd = isoDateToArcaDate(input.periodo.hasta);
  const isAfterMonth = (lastNumber: LastNumber) => formatDateAsArcaDate(new Date(lastNumber.consultadoEl)) > monthEnd;

  const huecos = series.flatMap(gapsOf);
  const bordes = series.flatMap((facts) => edgesOf(facts, isAfterMonth));
  const sinDetalle = input.comprobantes
    .filter((voucher) => isVatBookVoucherType(voucher.tipo) && voucher.detalleCompleto !== true)
    .toSorted(byNumber)
    .map(({ numero, puntoVenta, tipo }) => ({
      comando: `${consultCommand(tipo, numero, puntoVenta)} --arca`,
      numero,
      puntoVenta,
      tipo,
    }));
  const revisado = series.map(({ puntoVenta, tipo }) => ({ puntoVenta, tipo }));

  if (huecos.length === 0 && bordes.length === 0 && sinDetalle.length === 0) {
    return { completo: true, revisado };
  }

  return { bordes, completo: false, huecos, revisado, sinDetalle };
}

/** Cada tipo y punto de venta conocido, por punto de venta y tipo, con sus números del mes ordenados y sin repetir. */
function collectSeries({ bordes, comprobantes, ultimosNumeros }: VatBookCompletenessInput): SeriesFacts[] {
  const key = ({ puntoVenta, tipo }: VoucherSeries) => `${puntoVenta}-${tipo}`;
  const known = new Map(
    [...comprobantes, ...bordes, ...ultimosNumeros].map(({ puntoVenta, tipo }) => [
      key({ puntoVenta, tipo }),
      { puntoVenta, tipo },
    ]),
  );

  return [...known.values()]
    .filter(({ tipo }) => isVatBookVoucherType(tipo))
    .toSorted(bySeries)
    .map((series) => ({
      ...series,
      boundary: bordes.find((boundary) => key(boundary) === key(series)),
      lastNumber: ultimosNumeros.find((lastNumber) => key(lastNumber) === key(series)),
      numbers: [
        ...new Set(comprobantes.filter((voucher) => key(voucher) === key(series)).map(({ numero }) => numero)),
      ].toSorted((left, right) => left - right),
    }));
}

/** Los números que faltan entre el menor y el mayor del mes, en rangos de seguidos. */
function gapsOf(facts: SeriesFacts): VatBookGap[] {
  const gaps: VatBookGap[] = [];

  facts.numbers.forEach((numero, index) => {
    const previous = facts.numbers[index - 1];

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
 * Los bordes del mes (§4.2). La numeración de un tipo y punto de venta es correlativa y las fechas no bajan [S: error
 * 10016 del manual WSFEv1, "la fecha … no puede ser anterior a la del último comprobante"; falta confirmarlo en WSFEX].
 * Entonces: el anterior al primero del mes guardado antes del mes (o el primero es el 1), y el siguiente al último
 * guardado después del mes o ARCA, consultada después del fin del mes, diciendo que el último es ese.
 */
function edgesOf(facts: SeriesFacts, isAfterMonth: (lastNumber: LastNumber) => boolean): VatBookEdge[] {
  const { boundary, lastNumber, numbers, puntoVenta, tipo } = facts;
  const series = { puntoVenta, tipo };
  const first = numbers[0];
  const last = numbers.at(-1);
  const lastConfirmed = (numero: number) =>
    boundary?.next?.numero === numero + 1 ||
    (lastNumber !== undefined && isAfterMonth(lastNumber) && lastNumber.numero === numero);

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
 * Uno solo se consulta; varios seguidos, con `ultimos` si ARCA dijo un último que los alcanza dentro del máximo de
 * `--cantidad` (uno más, por si se emitió otro después), y si no, de a uno.
 */
function gapCommand(facts: SeriesFacts, desde: number, hasta: number): string {
  if (desde === hasta) {
    return consultCommand(facts.tipo, desde, facts.puntoVenta);
  }

  const last = facts.lastNumber?.numero;
  const quantity = last !== undefined && last >= hasta ? last - desde + 2 : undefined;

  return quantity !== undefined && quantity <= MAX_RECENT_VOUCHERS
    ? `${recentCommand(facts)} --cantidad ${quantity}`
    : `arcli consultar ${voucherShortcut(facts.tipo)} <número> --pv ${facts.puntoVenta}`;
}

function consultCommand(tipo: number, numero: number, puntoVenta: number): string {
  return `arcli consultar ${voucherShortcut(tipo)} ${numero} --pv ${puntoVenta}`;
}

function recentCommand({ puntoVenta, tipo }: VoucherSeries): string {
  return `arcli ultimos ${voucherShortcut(tipo)} --pv ${puntoVenta}`;
}

function bySeries(left: VoucherSeries, right: VoucherSeries): number {
  return left.puntoVenta - right.puntoVenta || left.tipo - right.tipo;
}

function byNumber(left: VoucherNumber, right: VoucherNumber): number {
  return bySeries(left, right) || left.numero - right.numero;
}
