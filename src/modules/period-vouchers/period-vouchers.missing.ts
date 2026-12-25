import { formatDateAsArcaDate, isoDateToArcaDate } from '../../lib/dates/arca-date';
import type { LastNumber } from '../vouchers/voucher-record-store';
import {
  afterLastEmission,
  bySeries,
  collectSeries,
  consultCommand,
  exportEdgesOf,
  exportSeriesLookups,
  gapCommand,
  gapsOf,
  lastEmissionDayOf,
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
 * (`vat-book.completeness.ts`), que frena: un período que no terminó no pide confirmar el final, y mientras se pueda
 * fechar en él alcanza, para no avisar, con lo que dijo ARCA después del último día. Vencido ese plazo, el final se
 * confirma con la misma regla del Libro IVA.
 */

/** Números que no están en ARCLI y pueden ser del período, con el comando que los trae. */
export interface MissingVouchers extends VoucherSeries {
  readonly comando: string;
  readonly desde: number;
  /** Lo que hay que saber para correr `comando` (`longRangeFix`). No sale en `--json`: los números son `desde` y `hasta`. */
  readonly detalle?: string;
  /** `null`: no se sabe si hay más ni hasta cuál. */
  readonly hasta: number | null;
  /**
   * Es el principio del período: se pide desde `hasta` hacia atrás hasta salir del período, sin bajar de este número.
   * No sale en `--json`.
   */
  readonly haciaAtras?: number;
}

export interface PeriodNumbering {
  /**
   * Que en los tipos y puntos de venta guardados no falta ninguno y ya no puede aparecer otro: venció el plazo para
   * fechar en el período. Sin ninguno guardado no se sabe.
   */
  readonly completo: boolean;
  /** Por punto de venta, tipo y número. */
  readonly faltantes: readonly MissingVouchers[];
}

/** Si el período sigue abierto el día `today` (fecha ARCA). */
function isOpen({ hasta }: VoucherDateRange, today: string): boolean {
  return isoDateToArcaDate(hasta) >= today;
}

/** Si venció el plazo para emitir con fecha del período: hasta ahí puede aparecer otro. */
function isDeadlineOver(periodo: VoucherDateRange, today: string): boolean {
  return today > lastEmissionDayOf(periodo);
}

/**
 * Si el último número que dijo ARCA alcanza para no avisar: vencido el plazo para fechar en el período, solo si lo dijo
 * después; antes, si lo dijo después del último día o el período sigue abierto.
 */
function trustedLast(periodo: VoucherDateRange, today: string): (lastNumber: LastNumber) => boolean {
  if (isDeadlineOver(periodo, today)) {
    return afterLastEmission(periodo);
  }

  const lastDay = isoDateToArcaDate(periodo.hasta);

  return ({ consultadoEl }) => isOpen(periodo, today) || formatDateAsArcaDate(new Date(consultadoEl)) > lastDay;
}

/** Lo que hay que buscar fuera del período para revisar la E (`exportSeriesLookups`). */
export function missingVouchersLookups(input: VoucherSeriesInput, today: string) {
  return exportSeriesLookups(input, trustedLast(input.periodo, today));
}

/** Los números que pueden faltar, y si está todo. `today`: hoy en la Argentina, como fecha ARCA. */
export function checkPeriodNumbering(input: VoucherSeriesInput, today: string): PeriodNumbering {
  const open = isOpen(input.periodo, today);
  const isTrusted = trustedLast(input.periodo, today);
  const reach = exportReach(input.periodo);
  const series = collectSeries(input);
  const faltantes = series
    .flatMap((facts): MissingVouchers[] => [
      ...gapsOf(facts),
      ...(facts.isExport
        ? exportEdgesOf(facts, reach, { asksForLast: !open, isTrusted }).map((edge) => withRangeCommand(facts, edge))
        : [...startOf(facts), ...endOf(facts, open, isTrusted)]),
    ])
    .map(({ comando, desde, haciaAtras, hasta, puntoVenta, tipo }) => ({
      comando,
      desde,
      hasta,
      puntoVenta,
      tipo,
      ...(haciaAtras ? { haciaAtras } : {}),
    }))
    .toSorted((left, right) => bySeries(left, right) || left.desde - right.desde);

  return { completo: series.length > 0 && faltantes.length === 0 && isDeadlineOver(input.periodo, today), faltantes };
}

/** El principio de la E pide el más cercano (`exportEdgesOf`): si faltan varios seguidos, el comando que los trae. */
function withRangeCommand(facts: SeriesFacts, edge: MissingVouchers): MissingVouchers {
  const { desde, hasta } = edge;

  return hasta === null || desde === hasta ? edge : { ...edge, comando: gapCommand(facts, desde, hasta) };
}

/**
 * WSFEv1: el anterior al primero del período tiene que estar guardado, o el primero es el 1. Si hay uno guardado más
 * atrás, faltan todos los del medio; sin ninguno, solo se sabe del anterior.
 */
export function startOf(facts: SeriesFacts): MissingVouchers[] {
  const { boundary, numbers, puntoVenta, tipo } = facts;
  const first = numbers[0];
  const previous = boundary?.previous?.numero;

  if (first === undefined || first === 1 || previous === first - 1) {
    return [];
  }

  // Uno mayor es de una numeración que volvió a empezar (una homologación reiniciada).
  const known = previous !== undefined && previous < first;
  const desde = known ? previous + 1 : first - 1;
  const hasta = first - 1;
  const comando = gapCommand(facts, desde, hasta);

  return [{ comando, desde, haciaAtras: known ? desde : 1, hasta, puntoVenta, tipo }];
}

/**
 * WSFEv1: después del último guardado del período (o, sin ninguno, del último de antes) tiene que estar el siguiente,
 * que las fechas no bajan (error 10016 del manual WSFEv1). Si ARCA ya dijo un número mayor, faltan hasta ese; si no dijo
 * nada o dijo uno menor, que quedó viejo, se le pregunta, salvo que el período siga abierto.
 */
export function endOf(
  facts: SeriesFacts,
  open: boolean,
  isTrusted: (lastNumber: LastNumber) => boolean,
): MissingVouchers[] {
  const { boundary, lastNumber, numbers, puntoVenta, tipo } = facts;
  const series = { puntoVenta, tipo };
  const known = numbers.at(-1) ?? boundary?.previous?.numero ?? 0;
  const next = boundary?.next?.numero;
  // Sin nada guardado hasta el período no se sabe dónde empieza: se busca hacia atrás desde el final.
  const backwards = known === 0 ? { haciaAtras: 1 } : {};

  if (next !== undefined && next > known) {
    if (next === known + 1) {
      return [];
    }

    // Sin nada guardado hasta el período, el más cercano: el anterior al primero de después.
    return known === 0
      ? [{ ...oneMissing(facts, next - 1), ...backwards }]
      : [{ ...series, comando: gapCommand(facts, known + 1, next - 1), desde: known + 1, hasta: next - 1 }];
  }

  if (lastNumber !== undefined && lastNumber.numero > known) {
    const { numero } = lastNumber;

    const comando = rangeCommand(facts, known + 1, numero);

    return [{ ...series, ...backwards, comando, desde: known + 1, hasta: numero }];
  }

  return open || (lastNumber?.numero === known && isTrusted(lastNumber))
    ? []
    : [{ ...series, ...backwards, comando: recentCommand(facts), desde: known + 1, hasta: null }];
}

function oneMissing(facts: SeriesFacts, numero: number): MissingVouchers {
  const { puntoVenta, tipo } = facts;

  return { comando: consultCommand(facts, numero), desde: numero, hasta: numero, puntoVenta, tipo };
}
