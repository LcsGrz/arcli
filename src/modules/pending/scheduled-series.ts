import { createHash, randomUUID } from 'node:crypto';

import { addMonthsToArcaDate, arcaDateToIsoDate, isoDateToArcaDate } from '../../lib/dates/arca-date';
import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { addMonthsToArcaPeriod } from '../../lib/dates/periods';
import { defined } from '../../lib/objects/defined';
import { isoDate } from '../vouchers/voucher-record.values';

import type { SaleRequest } from './pending-request';
import type { PendingStore, ScheduledData, ScheduledDates, ScheduledSeries, StoredPending } from './pending-store';

/*
 * Los programados que se repiten todos los meses. Cada mes es una fila de la cola, y hay una sola a futuro por serie: la
 * del mes que viene nace en el mismo cambio en que la actual deja de estar programada (`nextInSeries`), que pasa una sola
 * vez por fila. Así un corte no puede dejar dos, ni ninguna.
 */

/** Cada cuánto se repite, como se escribe: por ahora, lo único que hay. */
export const MONTHLY = 'mensual';

/** Las fechas con que va esa solicitud. */
export const datesOf = (request: SaleRequest): ScheduledDates =>
  'CbteTipo' in request
    ? defined({
        fecha: arcaDateToIsoDate(request.CbteFch),
        servicioDesde: isoDate(request.FchServDesde),
        servicioHasta: isoDate(request.FchServHasta),
        vencimientoPago: isoDate(request.FchVtoPago),
      })
    : defined({ fecha: arcaDateToIsoDate(request.Fecha_cbte), vencimientoPago: isoDate(request.Fecha_pago) });

/** Una serie nueva, desde lo que se mostró para el primer mes. */
export const newSeries = (request: SaleRequest): ScheduledSeries => ({
  id: randomUUID(),
  mes: 0,
  primero: datesOf(request),
});

/** Las fechas del mes `mes` de la serie, cada una contada desde la escrita y no desde la anterior: 31/1, 28/2, 31/3. */
export function datesInSeries({ contadas = {}, primero }: ScheduledSeries, mes: number): ScheduledDates {
  const { servicioDesde, servicioHasta } = primero;
  const monthsFrom = (key: keyof ScheduledDates) => mes - (contadas[key] ?? 0);
  const shift = (key: keyof ScheduledDates) =>
    primero[key] && arcaDateToIsoDate(addMonthsToArcaDate(isoDateToArcaDate(primero[key]), monthsFrom(key)));
  // Un período de un mes entero lo sigue siendo.
  const period =
    servicioDesde && servicioHasta
      ? addMonthsToArcaPeriod(
          { from: isoDateToArcaDate(servicioDesde), to: isoDateToArcaDate(servicioHasta) },
          monthsFrom('servicioHasta'),
        )
      : undefined;

  return defined({
    fecha: shift('fecha') ?? primero.fecha,
    servicioDesde: shift('servicioDesde'),
    servicioHasta: isoDate(period?.to),
    vencimientoPago: shift('vencimientoPago'),
  });
}

/** Las claves de `ScheduledDates`. */
const DATE_KEYS = ['fecha', 'servicioDesde', 'servicioHasta', 'vencimientoPago'] as const;

/**
 * La serie de uno que se editó y ahora lleva `dates`. Las que no cambiaron se siguen contando desde donde se contaban (en
 * febrero, una del 31 sigue siendo del 31), y las que cambiaron, desde la nueva.
 */
export function editedSeries(serie: ScheduledSeries, dates: ScheduledDates): ScheduledSeries {
  const current = datesInSeries(serie, serie.mes);
  const countedFromHere = (isCounted: (key: keyof ScheduledDates) => boolean): ScheduledSeries => {
    const keys = DATE_KEYS.filter((key) => isCounted(key));

    return {
      ...serie,
      contadas: { ...serie.contadas, ...Object.fromEntries(keys.map((key) => [key, serie.mes])) },
      primero: DATE_KEYS.reduce<ScheduledDates>(
        (primero, key) =>
          defined({ ...primero, [key]: keys.includes(key) || !dates[key] ? dates[key] : serie.primero[key] }),
        dates,
      ),
    };
  };
  const isChanged = (key: keyof ScheduledDates) => dates[key] !== current[key];
  const edited = countedFromHere(isChanged);

  // Con otro desde, el período puede dejar de ser de un mes entero (o pasar a serlo) y mover el hasta: se cuenta desde acá.
  return datesInSeries(edited, serie.mes).servicioHasta === dates.servicioHasta
    ? edited
    : countedFromHere((key) => key === 'servicioHasta' || isChanged(key));
}

const DATES_SHOWN = 3;

/** Las fechas de los que siguen a uno programado, si se repite. */
export const upcomingDates = ({ serie }: ScheduledData): readonly ScheduledDates[] =>
  serie ? Array.from({ length: DATES_SHOWN }, (_, index) => datesInSeries(serie, serie.mes + index + 1)) : [];

/** Dos meses de la misma serie: nunca son la misma venta. */
export const isSameSeries = (a: Pick<StoredPending, 'contexto'>, b: Pick<StoredPending, 'contexto'>): boolean => {
  const serie = a.contexto?.programada?.serie;

  return serie !== undefined && serie.id === b.contexto?.programada?.serie?.id;
};

/** El que sigue programado en la serie de `pending`, si se repite y no se canceló. Si no se puede leer, no se dice. */
export async function followingOf(
  pending: StoredPending,
  store: Pick<PendingStore, 'listScheduled'>,
): Promise<StoredPending | undefined> {
  if (!pending.contexto?.programada?.serie) {
    return undefined;
  }

  const scheduled = await store.listScheduled().catch(() => []);

  return scheduled.find(
    (other) => other.estado === 'programado' && other.id !== pending.id && isSameSeries(other, pending),
  );
}

/** La entrada con esas fechas escritas, con las claves de `--cargar` de su servicio. */
export function withDates<T extends NonNullable<StoredPending['entrada']>>(
  entrada: T,
  servicio: StoredPending['servicio'],
  { fecha, servicioDesde, servicioHasta, vencimientoPago }: ScheduledDates,
): T {
  const label = (date: string | undefined) => date && formatArgentineDate(date);
  const fechaComprobante = label(fecha);

  return defined({
    ...entrada,
    ...(servicio === 'wsfe'
      ? {
          fechaComprobante,
          servicioDesde: label(servicioDesde),
          servicioHasta: label(servicioHasta),
          vencimientoPago: label(vencimientoPago),
        }
      : { fechaComprobante, fechaPago: label(vencimientoPago) }),
  });
}

/**
 * El id de la fila de ese mes, siempre el mismo: la clave primaria no deja que haya dos, tampoco cuando la que salió ya
 * se vació.
 */
function idInSeries({ id }: ScheduledSeries, mes: number): string {
  const hash = createHash('sha256').update(`${id}/${mes}`).digest('hex');

  // Con la forma de un UUID v8, el de los que se calculan.
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    `8${hash.slice(13, 16)}`,
    `8${hash.slice(17, 20)}`,
    hash.slice(20, 32),
  ].join('-');
}

/**
 * El del mes que viene, si `stored` se repite y con este cambio deja de estar programado: haya salido o no. Cancelarlo no
 * deja ninguno. `PendingStore` lo guarda en la misma transacción, salvo que ya esté. Sale de lo aprobado y no de cómo
 * quedó este, que puede tener los precios de hoy.
 */
export function nextInSeries(stored: StoredPending, changed: StoredPending, now: Date): StoredPending | undefined {
  const { contexto, entrada, servicio } = stored;
  const programada = contexto?.programada;
  const serie = programada?.serie;

  if (!serie || !entrada || stored.estado !== 'programado' || changed.estado !== 'sin-enviar') {
    return undefined;
  }

  const mes = serie.mes + 1;
  const dates = datesInSeries(serie, mes);

  return {
    ...stored,
    contexto: { ...contexto, programada: { ...programada, para: dates.fecha, serie: { ...serie, mes } } },
    creadoEl: now.toISOString(),
    entrada: withDates(entrada, servicio, dates),
    fecha: dates.fecha,
    id: idInSeries(serie, mes),
  };
}
