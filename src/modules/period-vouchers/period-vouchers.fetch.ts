import { isoDateToArcaDate } from '../../lib/dates/arca-date';
import { AppError } from '../../lib/errors/app-error';
import { isUnreachableError } from '../../lib/errors/connection-error';
import { isExportVoucherType } from '../catalog/voucher-types';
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
import { bySeries, type VoucherDateRange, type VoucherSeries } from '../vouchers/voucher-series';
import { exportReach } from '../vouchers/voucher-series.export-chain';

import type { MissingVouchers } from './period-vouchers.missing';

/*
 * Traer de ARCA los números que faltan de un período, para el asistente. Usa el mismo camino que `ultimos`
 * (`lookupVoucherPage`), de a pocos y guardando cada tanda antes de pedir la siguiente: cortar no pierde lo guardado.
 */

/** Cuántos se piden juntos: los que `fetchVoucherNumbers` consulta a la vez. */
const CHUNK = 4;

/** Hacia atrás, sin saber dónde está el principio, cada cuántos pedidos (entre todas las series) se frena a preguntar. */
const BACKWARD_LIMIT = 50;

/** Números seguidos para pedir, con su último conocido. */
export interface NumberRange extends VoucherSeries {
  readonly desde: number;
  readonly hasta: number;
  /** Se pide desde `hasta` hacia atrás, sin bajar de este número (`MissingVouchers.haciaAtras`). */
  readonly haciaAtras?: number;
}

/** Lo que pasó con la base al traer una serie. */
export interface FetchReport extends VoucherSeries {
  readonly local: LocalLookupReport;
}

/** Un error de ARCA: con `series`, solo esa quedó afuera; sin ella, no se le pide nada más al servicio. */
export interface FetchFailure {
  readonly error: unknown;
  readonly series?: VoucherSeries;
  readonly service: VoucherSource['service'];
}

export interface FetchedMissing {
  /** Cuántos se pidieron hacia atrás. */
  readonly askedBackward: number;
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
  /** Las series que no se pidieron enteras porque su servicio dejó de contestar. */
  readonly skipped: readonly VoucherSeries[];
  /** La base no deja guardar: no se pidió nada más. */
  readonly stopped: boolean;
  /** Los que existen y no se pudieron leer. */
  readonly unreadable: readonly NumberRange[];
}

/** Cuántos se pueden llegar a pedir: hacia atrás, hasta su piso. */
export const countNumbers = (ranges: readonly NumberRange[]): number =>
  ranges.reduce((total, { desde, haciaAtras, hasta }) => total + hasta - (haciaAtras ?? desde) + 1, 0);

/** Lo que vale para todo el servicio: no se llegó a ARCA o el certificado no está autorizado. */
export const cutsService = (error: unknown): boolean =>
  isUnreachableError(error) || (error instanceof AppError && error.code.endsWith('_SERVICE_NOT_AUTHORIZED'));

function failureFor(error: unknown, { service }: VoucherSource, { puntoVenta, tipo }: VoucherSeries): FetchFailure {
  return cutsService(error) ? { error, service } : { error, series: { puntoVenta, tipo }, service };
}

/** Si el servicio entero quedó afuera. */
const isServiceDown = (failures: readonly FetchFailure[], { service }: VoucherSource): boolean =>
  failures.some((failure) => failure.service === service && !failure.series);

/** Si no hay que pedirle nada más a esa serie. */
const isBlocked = (failures: readonly FetchFailure[], source: VoucherSource, series: VoucherSeries): boolean =>
  isServiceDown(failures, source) ||
  failures.some((failure) => failure.series && bySeries(failure.series, series) === 0);

/** Cada serie una vez. */
const uniqueSeries = (series: readonly VoucherSeries[]): VoucherSeries[] =>
  [...new Map(series.map(({ puntoVenta, tipo }) => [`${puntoVenta} ${tipo}`, { puntoVenta, tipo }])).values()].toSorted(
    bySeries,
  );

/**
 * Los rangos a pedir. De lo que no se sabe hasta cuál falta, le pregunta a ARCA el último y lo anota, como `ultimos`:
 * con eso se sabe si falta algo. Si no se puede anotar por algo que dura, no pregunta más (`stopped`). Un error saltea
 * esa serie, o el servicio entero si no se llegó a ARCA o no está autorizado (`skipped`).
 */
export async function resolveMissingRanges(
  faltantes: readonly MissingVouchers[],
  sourceOf: (tipo: number) => VoucherSource,
  store: Pick<VoucherRecordStore, 'recordLastNumber'>,
): Promise<{
  readonly failures: readonly FetchFailure[];
  readonly ranges: readonly NumberRange[];
  readonly reports: readonly FetchReport[];
  readonly skipped: readonly VoucherSeries[];
  readonly stopped: boolean;
}> {
  const failures: FetchFailure[] = [];
  const ranges: NumberRange[] = [];
  const reports: FetchReport[] = [];
  let stopped = false;

  for (const { desde, haciaAtras, hasta, puntoVenta, tipo } of faltantes) {
    const source = sourceOf(tipo);
    let last = hasta;

    if (stopped || isBlocked(failures, source, { puntoVenta, tipo })) {
      continue;
    }

    if (last === null) {
      try {
        last =
          source.service === 'wsfex'
            ? await source.gateway.getLastVoucherNumber(tipo, puntoVenta)
            : await source.gateway.getLastNumber(puntoVenta, tipo);
      } catch (error) {
        failures.push(failureFor(error, source, { puntoVenta, tipo }));
        continue;
      }

      try {
        await store.recordLastNumber(tipo, puntoVenta, last);
      } catch (error) {
        const { reason } = failureOf(error);

        reports.push({ local: { saveFailed: reason }, puntoVenta, tipo });
        stopped = isLasting(reason);
      }
    }

    if (last >= desde) {
      ranges.push({ desde, hasta: last, puntoVenta, tipo, ...(haciaAtras ? { haciaAtras } : {}) });
    }
  }

  return {
    failures,
    ranges: stopped ? [] : ranges.filter((range) => !isBlocked(failures, sourceOf(range.tipo), range)),
    reports,
    skipped: uniqueSeries(faltantes.filter(({ tipo }) => isServiceDown(failures, sourceOf(tipo)))),
    stopped,
  };
}

export interface FetchMissingInput {
  readonly environment: ArcliEnvironment;
  /** Lo que ya falló (`resolveMissingRanges` y las vueltas anteriores): no se le vuelve a pedir. */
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
 * todo; un error de ARCA, esa serie; no llegar a ARCA o no estar autorizado, lo de ese servicio. Hacia adelante un rango
 * termina en el primero de una fecha posterior al período: fuera de la E las fechas no bajan con el número (error 10016
 * del manual WSFEv1). Hacia atrás se sigue hasta uno anterior al período, el piso o uno que ARCA no tiene. En la E el
 * período es, de los dos lados, lo que WSFEX todavía deja cruzar (`exportReach`).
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
  const skipped: VoucherSeries[] = [];
  let askedBackward = 0;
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
        failures.push(failureFor(error, source, series));

        if (isServiceDown(failures, source)) {
          skipped.push(series);
        }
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
    const last = isoDateToArcaDate(isExportVoucherType(range.tipo) ? exportReach(periodo).hasta : periodo.hasta);

    for (let start = range.desde; start <= range.hasta && !signal.aborted; start += CHUNK) {
      const chunk = await fetchChunk(source, range, start, Math.min(start + CHUNK - 1, range.hasta));

      if (!chunk || chunk.dates.some((date) => date > last)) {
        return;
      }
    }
  }

  async function fetchBackward(source: VoucherSource, range: NumberRange): Promise<void> {
    const first = isoDateToArcaDate(isExportVoucherType(range.tipo) ? exportReach(periodo).desde : periodo.desde);
    const floor = range.haciaAtras ?? 1;

    for (let end = range.hasta; end >= floor && !signal.aborted;) {
      if (askedBackward >= BACKWARD_LIMIT) {
        pending.push({ ...range, desde: end, hasta: end });

        return;
      }

      const size = Math.min(CHUNK, BACKWARD_LIMIT - askedBackward, end - floor + 1);

      askedBackward += size;

      const chunk = await fetchChunk(source, range, end - size + 1, end);

      if (!chunk || !chunk.isComplete || chunk.dates.some((date) => date < first)) {
        return;
      }

      end -= size;
    }
  }

  for (const range of ranges) {
    const source = sourceOf(range.tipo);

    if (stopped || signal.aborted) {
      break;
    }

    if (isServiceDown(failures, source)) {
      skipped.push(range);
    } else if (!isBlocked(failures, source, range)) {
      await (range.haciaAtras ? fetchBackward : fetchForward)(source, range);
    }
  }

  // Lo que quedó para después de un servicio que ya no contesta no se ofrece seguir: se dice que no se pidió.
  const cut = pending.filter((range) => isServiceDown(failures, sourceOf(range.tipo)));

  return {
    askedBackward,
    failures,
    notFound,
    notStored,
    pending: pending.filter((range) => !cut.includes(range)),
    reports,
    saved,
    skipped: uniqueSeries([...skipped, ...cut]),
    stopped,
    unreadable,
  };
}
