import { asQuery } from '../../lib/errors/query-error';
import type { ArcliEnvironment } from '../config/config.schemas';
import type { ListedVoucher, UnreadableVoucher } from '../vouchers/voucher-history';
import {
  type LocalLookupReport,
  type LookedUpVoucherPage,
  lookupVoucherList,
  lookupVoucherPage,
  type VoucherLookupOptions,
  type VoucherOrigin,
} from '../vouchers/voucher-lookup';
import type { VoucherList, VoucherSource } from '../vouchers/voucher-query';
import type { VoucherRecordStore } from '../vouchers/voucher-record-store';

/** Una tanda que llegó: los que se pueden elegir, los que no y lo que pasó con la base. */
export interface VoucherBatch<T> {
  readonly vouchers: T[];
  /** Existen y no se pudieron leer: no se pueden elegir. */
  readonly skipped: readonly UnreadableVoucher[];
  readonly local: LocalLookupReport;
}

interface VoucherBatchesSetup<T> {
  readonly source: {
    /** El tipo con su gateway, para `voucher-lookup`. */
    readonly lookup: VoucherSource;
    /** Los de la lista, con su tipo. */
    vouchersOf(list: VoucherList): ReadonlyArray<ListedVoucher<T>>;
  };
  readonly environment: ArcliEnvironment;
  readonly pointOfSale: number;
  /** El último número del punto de venta, que quien llama ya le pidió a ARCA. */
  readonly lastNumber: number;
  /** Comprobantes por tanda. */
  readonly pageSize: number;
  readonly options: VoucherLookupOptions;
  /** Lo de las tandas que siguen a la primera se guarda después de mostrarlo: con qué base leerlas y dónde dejarlas. */
  readonly saves: { readonly records: VoucherRecordStore; later(page: LookedUpVoucherPage): void };
  /** Ata las consultas a ARCA de una tanda en segundo plano a la señal que `close` aborta. */
  readonly cancellable: <R>(signal: AbortSignal, run: () => Promise<R>) => Promise<R>;
}

/** Lo que no salió de la base. */
const ARCA_ORIGIN: VoucherOrigin = { kind: 'arca' };

/**
 * Los últimos comprobantes de un punto de venta, por tandas, del más nuevo al más viejo: lo cargado, lo que falta y la
 * tanda en camino. Sin pantalla: quien lo usa muestra cada tanda, sus avisos y sus errores.
 */
export function voucherBatches<T extends { readonly number: number; readonly unreadable?: undefined }>(
  setup: VoucherBatchesSetup<T>,
) {
  const { cancellable, environment, lastNumber, options, pageSize, pointOfSale, saves, source } = setup;
  const pageOptions: VoucherLookupOptions = { ...options, records: saves.records };
  const vouchers: T[] = [];
  const originOf = new WeakMap<T, VoucherOrigin>();
  const background = new AbortController();
  // Próximo número a consultar.
  let nextNumber = lastNumber;
  // La primera tanda todavía no llegó (o falló): no se sabe si hay comprobantes.
  let firstBatchPending = true;
  let loading: Promise<VoucherBatch<T>> | undefined;
  // Cuántos trajo de ARCA y guardó, sumando cada tanda que llega. También una que después se descarta: igual quedó
  // guardada, y al volver a pedirla sale de la base y no sumaría.
  let savedFromArca = 0;
  let skippedAny = false;

  /** La tanda que sigue, sin sumarla a la lista (`add`). Si falla, se puede volver a pedir. */
  const load = async (): Promise<VoucherBatch<T>> => {
    const fromNumber = nextNumber;
    const request = { environment, limit: pageSize, pointOfSale };
    const list = await asQuery(async () => {
      // Desde el último número (la primera tanda, también al reintentarla) registra el último; las demás son páginas.
      if (fromNumber === lastNumber) {
        return lookupVoucherList(source.lookup, { ...request, lastNumber }, options);
      }

      // También si la tanda se descarta porque se eligió otra cosa: igual se guarda.
      const page = await lookupVoucherPage(source.lookup, { ...request, fromNumber }, pageOptions);

      saves.later(page);

      return page;
    });
    const listed = source.vouchersOf(list);
    const batch: T[] = [];

    listed.forEach((voucher, index) => {
      if (!voucher.unreadable) {
        batch.push(voucher);
        originOf.set(voucher, list.origins[index] ?? ARCA_ORIGIN);
      }
    });
    savedFromArca += list.savedFromArca;

    return {
      vouchers: batch,
      skipped: listed.filter((voucher): voucher is UnreadableVoucher => voucher.unreadable === true),
      local: list.local,
    };
  };

  return {
    vouchers: vouchers as readonly T[],
    get firstBatchPending() {
      return firstBatchPending;
    },
    get hasMore() {
      return nextNumber > 0;
    },
    /** La tanda pedida en segundo plano que todavía no se sumó ni se descartó. */
    get loading() {
      return loading;
    },
    get savedFromArca() {
      return savedFromArca;
    },
    /** Alguna de las sumadas salteó un comprobante que no se pudo leer. */
    get skippedAny() {
      return skippedAny;
    },
    load,
    loadInBackground(): void {
      loading = cancellable(background.signal, load);
    },
    /** Suma a la lista la tanda que llegó y pasa a la siguiente. */
    add(batch: VoucherBatch<T>): void {
      loading = undefined;
      firstBatchPending = false;
      nextNumber -= pageSize;
      skippedAny ||= batch.skipped.length > 0;
      vouchers.push(...batch.vouchers);
    },
    /** La tanda en segundo plano no se va a sumar (falló o se eligió otra cosa): la próxima vez se pide de nuevo. */
    discard(): void {
      loading = undefined;
    },
    /** Los guardados después de mostrar una tanda, que se avisan aparte. */
    countSaved(count: number): void {
      savedFromArca += count;
    },
    originOf: (voucher: T): VoucherOrigin => originOf.get(voucher) ?? ARCA_ORIGIN,
    /** Corta las consultas a ARCA de la tanda en segundo plano: nadie la espera. */
    close(): void {
      background.abort();
    },
  };
}
