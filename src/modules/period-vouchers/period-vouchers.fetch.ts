import { isoDateToArcaDate } from '../../lib/dates/arca-date';
import type { ArcliEnvironment } from '../config/config.schemas';
import type { ListedVoucher } from '../vouchers/voucher-history';
import {
  type LocalLookupReport,
  type LookedUpVoucherPage,
  lookupVoucherPage,
  type VoucherLookupOptions,
} from '../vouchers/voucher-lookup';
import type { VoucherSource } from '../vouchers/voucher-query';
import { recordFromExportIssuedVoucher, recordFromIssuedVoucher } from '../vouchers/voucher-record.mapping';
import { failureOf, isLasting } from '../vouchers/voucher-record-saving';
import type { VoucherRecordStore } from '../vouchers/voucher-record-store';
import type { VoucherDateRange, VoucherSeries } from '../vouchers/voucher-series';
import { exportReach } from '../vouchers/voucher-series.export-chain';
import { isExportVoucherType } from '../vouchers/voucher-types';

import type { MissingVouchers } from './period-vouchers.missing';

/*
 * Traer de ARCA los números que faltan de un período, para el asistente. Usa el mismo camino que `ultimos`
 * (`lookupVoucherPage`), de a pocos y guardando cada tanda antes de pedir la siguiente: cortar no pierde lo guardado.
 */

/** Cuántos se piden juntos: los que `fetchVoucherNumbers` consulta a la vez. */
const CHUNK = 4;

/** Hacia atrás, sin saber dónde está el principio, cada cuántos pedidos se frena para preguntar. */
export const BACKWARD_LIMIT = 50;

/** Números seguidos para pedir, con su último conocido. */
export interface NumberRange extends VoucherSeries {
  readonly desde: number;
  readonly hasta: number;
  /** Desde `hasta` hacia atrás, sin saber cuántos son (`MissingVouchers.haciaAtras`). */
  readonly haciaAtras?: true;
}

/** Lo que pasó con la base al traer una serie. */
export interface FetchReport extends VoucherSeries {
  readonly local: LocalLookupReport;
}

/** ARCA no contestó: el servicio, que no se vuelve a pedir, y el error. */
export interface FetchFailure {
  readonly error: unknown;
  readonly service: VoucherSource['service'];
}

export interface FetchedMissing {
  readonly failures: readonly FetchFailure[];
  /** Los que ARCA dijo que no existen. */
  readonly notFound: readonly NumberRange[];
  /** Los que ARCA tiene y ARCLI no guarda: sin CAE (CAEA) o sin tipo de emisión. */
  readonly notStored: readonly NumberRange[];
  /** Los que se frenaron a los `BACKWARD_LIMIT` pedidos hacia atrás, para seguir desde ahí. */
  readonly pending: readonly NumberRange[];
  readonly reports: readonly FetchReport[];
  /** Cuántos entraron nuevos a la base. */
  readonly saved: number;
  /** La base no deja guardar: no se pidió nada más. */
  readonly stopped: boolean;
  /** Los que existen y no se pudieron leer. */
  readonly unreadable: readonly NumberRange[];
}

export const countNumbers = (ranges: readonly NumberRange[]): number =>
  ranges.reduce((total, { desde, hasta }) => total + hasta - desde + 1, 0);

/**
 * Los rangos a pedir. De lo que no se sabe hasta cuál falta, le pregunta a ARCA el último y lo anota, como `ultimos`:
 * con eso se sabe si falta algo. Si no se puede anotar, se pide igual y el reporte lo dice. Si un servicio no contesta,
 * sus series quedan afuera y las del otro siguen.
 */
export async function resolveMissingRanges(
  faltantes: readonly MissingVouchers[],
  sourceOf: (tipo: number) => VoucherSource,
  store: Pick<VoucherRecordStore, 'recordLastNumber'>,
): Promise<{
  readonly failures: readonly FetchFailure[];
  readonly ranges: readonly NumberRange[];
  readonly reports: readonly FetchReport[];
}> {
  const failures: FetchFailure[] = [];
  const ranges: NumberRange[] = [];
  const reports: FetchReport[] = [];

  for (const { desde, haciaAtras, hasta, puntoVenta, tipo } of faltantes) {
    const source = sourceOf(tipo);
    let last = hasta;

    if (failures.some((failure) => failure.service === source.service)) {
      continue;
    }

    if (last === null) {
      try {
        last =
          source.service === 'wsfex'
            ? await source.gateway.getLastVoucherNumber(tipo, puntoVenta)
            : await source.gateway.getLastNumber(puntoVenta, tipo);
      } catch (error) {
        failures.push({ error, service: source.service });
        continue;
      }

      try {
        await store.recordLastNumber(tipo, puntoVenta, last);
      } catch (error) {
        reports.push({ local: { saveFailed: failureOf(error).reason }, puntoVenta, tipo });
      }
    }

    if (last >= desde) {
      ranges.push({ desde, hasta: last, puntoVenta, tipo, ...(haciaAtras ? { haciaAtras } : {}) });
    }
  }

  return { failures, ranges, reports };
}

export interface FetchMissingInput {
  readonly environment: ArcliEnvironment;
  /** Los servicios que ya no contestaron (`resolveMissingRanges`): no se les pide nada. */
  readonly failures?: readonly FetchFailure[];
  readonly lookup: VoucherLookupOptions;
  /** Cuántos van pedidos. */
  readonly onProgress: (done: number) => void;
  readonly periodo: VoucherDateRange;
  readonly ranges: readonly NumberRange[];
  /** Cortado, no se pide la tanda siguiente. */
  readonly signal: AbortSignal;
  readonly sourceOf: (tipo: number) => VoucherSource;
}

/** ARCLI guarda solo lo que tiene CAE (`recordFromIssuedVoucher`); uno que no se puede pasar a la base lo dice su reporte. */
function isNotStored(
  voucher: Exclude<LookedUpVoucherPage['vouchers'][number], { readonly unreadable: true }>,
  { puntoVenta, tipo }: VoucherSeries,
): boolean {
  try {
    const scope = { puntoVenta, tipo };

    return (
      ('currencyCode' in voucher
        ? recordFromExportIssuedVoucher(voucher, scope)
        : recordFromIssuedVoucher(voucher, scope)) === undefined
    );
  } catch {
    return false;
  }
}

/** La fecha de un comprobante de la lista; uno que no se pudo leer no tiene. */
const dateOf = (voucher: ListedVoucher<{ readonly date: string; readonly unreadable?: undefined }>) =>
  voucher.unreadable ? undefined : voucher.date;

/**
 * Cada rango, de a tandas y en orden. Uno que ARCA no tiene no frena a los demás. Frenan: una base que no deja guardar,
 * todo; ARCA que no contesta, lo de ese servicio. Fuera de la E las fechas no bajan con el número (error 10016 del
 * manual WSFEv1): un rango termina en el primero de una fecha posterior al período. Hacia atrás se sigue hasta uno
 * anterior al período (en la E, a lo que WSFEX ya no deja cruzar), el 1 o uno que ARCA no tiene.
 */
export async function fetchMissingVouchers({
  environment,
  failures: previous = [],
  lookup,
  onProgress,
  periodo,
  ranges,
  signal,
  sourceOf,
}: FetchMissingInput): Promise<FetchedMissing> {
  const failures: FetchFailure[] = [...previous];
  const notFound: NumberRange[] = [];
  const notStored: NumberRange[] = [];
  const pending: NumberRange[] = [];
  const reports: FetchReport[] = [];
  const unreadable: NumberRange[] = [];
  let requested = 0;
  let saved = 0;
  let stopped = false;

  /** Pide y guarda de `start` a `end`. `undefined`: no hay que seguir con la serie. */
  async function fetchChunk(source: VoucherSource, series: VoucherSeries, start: number, end: number) {
    let page: LookedUpVoucherPage;

    try {
      page = await lookupVoucherPage(
        source,
        { environment, fromNumber: end, limit: end - start + 1, pointOfSale: series.puntoVenta },
        lookup,
      );
    } catch (error) {
      if (!signal.aborted) {
        failures.push({ error, service: source.service });
      }

      return undefined;
    }

    const result = await page.save();
    const listed = new Map(page.vouchers.map((voucher) => [voucher.number, voucher]));

    for (let number = start; number <= end; number += 1) {
      const voucher = listed.get(number);
      const one = { desde: number, hasta: number, puntoVenta: series.puntoVenta, tipo: series.tipo };

      if (!voucher) {
        notFound.push(one);
      } else if (voucher.unreadable) {
        unreadable.push(one);
      } else if (isNotStored(voucher, series)) {
        notStored.push(one);
      }
    }

    reports.push({ local: { ...page.local, ...result.local }, puntoVenta: series.puntoVenta, tipo: series.tipo });
    saved += result.savedFromArca;
    requested += end - start + 1;
    onProgress(requested);

    const broken = result.local.saveFailed ?? page.local.readFailed;

    if (broken && isLasting(broken)) {
      stopped = true;

      return undefined;
    }

    return {
      dates: [...listed.values()].flatMap((voucher) => dateOf(voucher) ?? []),
      isComplete: listed.size === end - start + 1,
    };
  }

  async function fetchForward(source: VoucherSource, range: NumberRange): Promise<void> {
    const last = isExportVoucherType(range.tipo) ? undefined : isoDateToArcaDate(periodo.hasta);

    for (let start = range.desde; start <= range.hasta && !signal.aborted; start += CHUNK) {
      const chunk = await fetchChunk(source, range, start, Math.min(start + CHUNK - 1, range.hasta));

      if (!chunk || (last !== undefined && chunk.dates.some((date) => date > last))) {
        return;
      }
    }
  }

  async function fetchBackward(source: VoucherSource, range: NumberRange): Promise<void> {
    const first = isoDateToArcaDate(isExportVoucherType(range.tipo) ? exportReach(periodo).desde : periodo.desde);
    let asked = 0;

    for (let end = range.hasta; end >= 1 && !signal.aborted;) {
      const size = Math.min(CHUNK, BACKWARD_LIMIT - asked, end);
      const chunk = await fetchChunk(source, range, end - size + 1, end);

      if (!chunk || !chunk.isComplete || chunk.dates.some((date) => date < first)) {
        return;
      }

      asked += size;
      end -= size;

      if (asked >= BACKWARD_LIMIT && end >= 1) {
        pending.push({ ...range, desde: end, hasta: end });

        return;
      }
    }
  }

  for (const range of ranges) {
    const source = sourceOf(range.tipo);

    if (stopped || signal.aborted) {
      break;
    }

    if (!failures.some((failure) => failure.service === source.service)) {
      await (range.haciaAtras ? fetchBackward : fetchForward)(source, range);
    }
  }

  return { failures, notFound, notStored, pending, reports, saved, stopped, unreadable };
}
