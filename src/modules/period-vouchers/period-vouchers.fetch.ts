import type { ArcliEnvironment } from '../config/config.schemas';
import { type LocalLookupReport, lookupVoucherPage, type VoucherLookupOptions } from '../vouchers/voucher-lookup';
import type { VoucherSource } from '../vouchers/voucher-query';
import { failureOf, isLasting } from '../vouchers/voucher-record-saving';
import type { VoucherRecordStore } from '../vouchers/voucher-record-store';
import type { VoucherSeries } from '../vouchers/voucher-series';

import type { MissingVouchers } from './period-vouchers.missing';

/*
 * Traer de ARCA los números que faltan de un período, para el asistente. Usa el mismo camino que `ultimos`
 * (`lookupVoucherPage`), de a pocos y guardando cada tanda antes de pedir la siguiente: cortar no pierde lo guardado.
 */

/** Cuántos se piden juntos: los que `fetchVoucherNumbers` consulta a la vez. */
const CHUNK = 4;

/** Números seguidos para pedir, con su último conocido. */
export interface NumberRange extends VoucherSeries {
  readonly desde: number;
  readonly hasta: number;
}

/** Lo que pasó con la base al traer una serie. */
export interface FetchReport extends VoucherSeries {
  readonly local: LocalLookupReport;
}

export interface FetchedMissing {
  /** Los que ARCA dijo que no existen. */
  readonly notFound: readonly NumberRange[];
  /** Los que existen y no se pudieron leer. */
  readonly unreadable: readonly NumberRange[];
  readonly reports: readonly FetchReport[];
}

export const countNumbers = (ranges: readonly NumberRange[]): number =>
  ranges.reduce((total, { desde, hasta }) => total + hasta - desde + 1, 0);

/**
 * Los rangos a pedir. De lo que no se sabe hasta cuál falta, le pregunta a ARCA el último (`askLast`) y lo anota, como
 * `ultimos`: con eso se sabe si falta algo. Si no se puede anotar, se pide igual y el reporte lo dice.
 */
export async function resolveMissingRanges(
  faltantes: readonly MissingVouchers[],
  askLast: (series: VoucherSeries) => Promise<number>,
  store: Pick<VoucherRecordStore, 'recordLastNumber'>,
): Promise<{ readonly ranges: readonly NumberRange[]; readonly reports: readonly FetchReport[] }> {
  const ranges: NumberRange[] = [];
  const reports: FetchReport[] = [];

  for (const { desde, hasta, puntoVenta, tipo } of faltantes) {
    let last = hasta;

    if (last === null) {
      last = await askLast({ puntoVenta, tipo });

      try {
        await store.recordLastNumber(tipo, puntoVenta, last);
      } catch (error) {
        reports.push({ local: { saveFailed: failureOf(error).reason }, puntoVenta, tipo });
      }
    }

    if (last >= desde) {
      ranges.push({ desde, hasta: last, puntoVenta, tipo });
    }
  }

  return { ranges, reports };
}

export interface FetchMissingInput {
  readonly environment: ArcliEnvironment;
  readonly lookup: VoucherLookupOptions;
  readonly onProgress: (done: number) => void;
  readonly ranges: readonly NumberRange[];
  /** Cortado, no se pide la tanda siguiente. */
  readonly signal: AbortSignal;
  readonly sourceOf: (tipo: number) => VoucherSource;
}

/** Uno que ARCA no tiene no frena a los demás; un error de ARCA, sí, igual que una base que no deja guardar. */
export async function fetchMissingVouchers({
  environment,
  lookup,
  onProgress,
  ranges,
  signal,
  sourceOf,
}: FetchMissingInput): Promise<FetchedMissing> {
  const notFound: NumberRange[] = [];
  const unreadable: NumberRange[] = [];
  const reports: FetchReport[] = [];
  let done = 0;

  for (const { desde, hasta, puntoVenta, tipo } of ranges) {
    const source = sourceOf(tipo);

    for (let start = desde; start <= hasta; start += CHUNK) {
      if (signal.aborted) {
        return { notFound, reports, unreadable };
      }

      const end = Math.min(start + CHUNK - 1, hasta);
      const page = await lookupVoucherPage(
        source,
        { environment, fromNumber: end, limit: end - start + 1, pointOfSale: puntoVenta },
        lookup,
      );
      const saved = await page.save();
      const listed = new Map(page.vouchers.map((voucher) => [voucher.number, voucher]));

      for (let number = start; number <= end; number += 1) {
        const voucher = listed.get(number);
        const one = { desde: number, hasta: number, puntoVenta, tipo };

        if (!voucher) {
          notFound.push(one);
        } else if (voucher.unreadable) {
          unreadable.push(one);
        }
      }

      reports.push({ local: { ...page.local, ...saved.local }, puntoVenta, tipo });
      done += end - start + 1;
      onProgress(done);

      if (saved.local.saveFailed && isLasting(saved.local.saveFailed)) {
        return { notFound, reports, unreadable };
      }
    }
  }

  return { notFound, reports, unreadable };
}
