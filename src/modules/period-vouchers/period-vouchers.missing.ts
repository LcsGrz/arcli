import { formatDateAsArcaDate, isoDateToArcaDate } from '../../lib/dates/arca-date';
import type { LastNumber } from '../vouchers/voucher-record-store';
import {
  bySeries,
  collectSeries,
  consultCommand,
  exportEdgesOf,
  exportSeriesLookups,
  gapCommand,
  gapsOf,
  rangeCommand,
  recentCommand,
  type SeriesFacts,
  type VoucherDateRange,
  type VoucherSeries,
  type VoucherSeriesInput,
} from '../vouchers/voucher-series';
import { exportReach } from '../vouchers/voucher-series.export-chain';

/*
 * Qué números pueden faltar de un período en lo guardado, para avisar. No es el control del Libro IVA
 * (`vat-book.completeness.ts`), que frena y por eso pide confirmar el final cuando ya no se puede fechar en el mes: acá
 * alcanza con lo que dijo ARCA después del último día, y un período que no terminó no pide confirmar el final.
 */

/** Números que no están en ARCLI y pueden ser del período, con el comando que los trae. */
export interface MissingVouchers extends VoucherSeries {
  readonly comando: string;
  readonly desde: number;
  /** `null`: no se sabe si hay más ni hasta cuál. */
  readonly hasta: number | null;
}

/** Si el período sigue abierto el día `today` (fecha ARCA). */
function isOpen({ hasta }: VoucherDateRange, today: string): boolean {
  return isoDateToArcaDate(hasta) >= today;
}

/** Si el último número que dijo ARCA vale para cerrar el período: lo dijo después del último día, o sigue abierto. */
function trustedLast(periodo: VoucherDateRange, today: string): (lastNumber: LastNumber) => boolean {
  const lastDay = isoDateToArcaDate(periodo.hasta);

  return ({ consultadoEl }) => isOpen(periodo, today) || formatDateAsArcaDate(new Date(consultadoEl)) > lastDay;
}

/** Lo que hay que buscar fuera del período para revisar la E (`exportSeriesLookups`). */
export function missingVouchersLookups(input: VoucherSeriesInput, today: string) {
  return exportSeriesLookups(input, trustedLast(input.periodo, today));
}

/** Los números que pueden faltar, por punto de venta, tipo y número. `today`: hoy en la Argentina, como fecha ARCA. */
export function findMissingVouchers(input: VoucherSeriesInput, today: string): MissingVouchers[] {
  const open = isOpen(input.periodo, today);
  const isTrusted = trustedLast(input.periodo, today);
  const reach = exportReach(input.periodo);

  return collectSeries(input)
    .flatMap((facts) => [
      ...gapsOf(facts),
      ...(facts.isExport
        ? exportEdgesOf(facts, reach, { asksForLast: !open, isTrusted })
        : [...startOf(facts), ...endOf(facts, open, isTrusted)]),
    ])
    .map(({ comando, desde, hasta, puntoVenta, tipo }) => ({ comando, desde, hasta, puntoVenta, tipo }))
    .toSorted((left, right) => bySeries(left, right) || left.desde - right.desde);
}

/** WSFEv1: el anterior al primero del período tiene que estar guardado, o el primero es el 1. */
function startOf({ boundary, numbers, puntoVenta, tipo }: SeriesFacts): MissingVouchers[] {
  const first = numbers[0];

  return first === undefined || first === 1 || boundary?.previous?.numero === first - 1
    ? []
    : [oneMissing({ puntoVenta, tipo }, first - 1)];
}

/**
 * WSFEv1: después del último guardado del período (o, sin ninguno, del último de antes) tiene que estar el siguiente,
 * que las fechas no bajan (error 10016 del manual WSFEv1). Si ARCA ya dijo un número mayor, faltan hasta ese; si no dijo
 * nada, se le pregunta, salvo que el período siga abierto.
 */
function endOf(facts: SeriesFacts, open: boolean, isTrusted: (lastNumber: LastNumber) => boolean): MissingVouchers[] {
  const { boundary, lastNumber, numbers, puntoVenta, tipo } = facts;
  const series = { puntoVenta, tipo };
  const known = numbers.at(-1) ?? boundary?.previous?.numero ?? 0;
  const next = boundary?.next?.numero;

  if (next !== undefined && next > known) {
    if (next === known + 1) {
      return [];
    }

    // Sin nada guardado hasta el período, el más cercano: el anterior al primero de después.
    return known === 0
      ? [oneMissing(series, next - 1)]
      : [{ ...series, comando: gapCommand(facts, known + 1, next - 1), desde: known + 1, hasta: next - 1 }];
  }

  if (lastNumber !== undefined && lastNumber.numero > known) {
    const { numero } = lastNumber;

    return [{ ...series, comando: rangeCommand(series, known + 1, numero), desde: known + 1, hasta: numero }];
  }

  return open || (lastNumber !== undefined && isTrusted(lastNumber))
    ? []
    : [{ ...series, comando: recentCommand(series), desde: known + 1, hasta: null }];
}

function oneMissing({ puntoVenta, tipo }: VoucherSeries, numero: number): MissingVouchers {
  return { comando: consultCommand(tipo, numero, puntoVenta), desde: numero, hasta: numero, puntoVenta, tipo };
}
