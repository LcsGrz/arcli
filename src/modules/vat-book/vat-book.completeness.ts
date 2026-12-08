import {
  addDaysToArcaDate,
  arcaDateToIsoDate,
  formatDateAsArcaDate,
  isoDateToArcaDate,
} from '../../lib/dates/arca-date';
import { LONGEST_BILLING_DAYS_BEFORE } from '../billing/billing.rules';
import { EXPORT_DATE_WINDOW_DAYS } from '../export/export.dates';
import { fetchRangeCommand } from '../vouchers/voucher-fetch-command';
import type { VoucherNumber } from '../vouchers/voucher-record-store';

import { isVatBookVoucherType, lacksFullDetail, vatBookShortcut } from './vat-book.voucher-types';

/*
 * Qué falta para que el mes esté entero: ARCA pide "integridad, correlatividad y
 * consecutividad" de las operaciones (página de IVA Simple) y ARCLI no sabe todo lo emitido, pero sí qué no sabe. Pura: entra lo leído de la base y sale cada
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
      /**
       * Con un borde `fin` o `mes`: el último día en que todavía se pudo emitir un comprobante con fecha del mes
       * (`YYYY-MM-DD`). Un `arcli ultimos` lo confirma si se corre desde el día siguiente; antes, no alcanza.
       */
      readonly ultimosDespuesDel?: string;
    };

/** Lo que se sabe de un tipo y punto de venta. */
interface SeriesFacts extends VoucherSeries {
  readonly boundary?: PeriodBoundary;
  readonly lastNumber?: LastNumber;
  readonly numbers: readonly number[];
}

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
  const series = collectSeries(input);
  const lastEmissionDay = addDaysToArcaDate(isoDateToArcaDate(input.periodo.hasta), LATE_EMISSION_DAYS);
  // El día en la Argentina en que se consultó: ARCA fecha con el día argentino.
  const isAfterLastEmission = (lastNumber: LastNumber) =>
    formatDateAsArcaDate(new Date(lastNumber.consultadoEl)) > lastEmissionDay;

  const huecos = series.flatMap(gapsOf);
  const bordes = series.flatMap((facts) => edgesOf(facts, isAfterLastEmission));
  const sinDetalle = input.comprobantes
    .filter((voucher) => isVatBookVoucherType(voucher.tipo) && lacksFullDetail(voucher))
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

  const needsRecent = bordes.some(({ lado }) => lado !== 'inicio');

  return {
    bordes,
    completo: false,
    huecos,
    revisado,
    sinDetalle,
    ...(needsRecent ? { ultimosDespuesDel: arcaDateToIsoDate(lastEmissionDay) } : {}),
  };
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
 * Los bordes del mes. La numeración de un tipo y punto de venta es correlativa y las fechas no bajan [S: error
 * 10016 del manual WSFEv1, "la fecha … no puede ser anterior a la del último comprobante"; falta confirmarlo en WSFEX].
 * Entonces: el anterior al primero del mes guardado antes del mes (o el primero es el 1), y el siguiente al último
 * guardado después del mes, o ARCA diciendo que el último es ese cuando ya no se podía emitir con fecha del mes.
 */
function edgesOf(facts: SeriesFacts, isAfterLastEmission: (lastNumber: LastNumber) => boolean): VatBookEdge[] {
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
