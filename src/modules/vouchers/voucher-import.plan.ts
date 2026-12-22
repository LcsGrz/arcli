import type { VoucherNumber, VoucherRecord } from './voucher-record-store';

/*
 * Qué se hace con cada comprobante de un archivo según lo guardado. Un archivo suma y completa: nunca cambia un dato ni
 * reemplaza un CAE. Lo usan igual la vista previa y el guardado, que lo vuelve a decidir adentro de su transacción.
 */

/**
 * - `nuevo`: no estaba.
 * - `completado`: estaba con ese CAE y le faltaba algo que el archivo trae.
 * - `igual`: estaba, o ya vino más arriba en el archivo.
 * - `no-importable`: el número tiene otro CAE, o el CAE otro número.
 *
 * `differs`: el archivo dice otro total u otra fecha que lo guardado, que queda como estaba.
 */
export type ImportOutcome =
  | { readonly differs: boolean; readonly kind: 'completado' | 'igual' }
  | { readonly kind: 'no-importable'; readonly motivo: 'cae-en-otro-numero' | 'otro-cae' }
  | { readonly kind: 'nuevo' };

/** Lo guardado con un CAE. */
interface SavedVoucher extends Pick<VoucherRecord, 'fecha' | 'totalCentavos'>, VoucherNumber {
  /** Si `record` trae algo que acá falta. */
  readonly lacks: (record: VoucherRecord) => boolean;
  /** Otro CAE quedó en su número. */
  readonly replaced: boolean;
}

export interface SavedVouchers {
  readonly byCae: (cae: string) => SavedVoucher | undefined;
  /** El CAE vigente de un número. */
  readonly currentCae: (number: VoucherNumber) => string | undefined;
}

const numberKey = ({ numero, puntoVenta, tipo }: VoucherNumber) => `${tipo}-${puntoVenta}-${numero}`;

/** Un resultado por comprobante, en el mismo orden. Si el archivo repite un CAE o un número, vale el primero. */
export function planImport(records: readonly VoucherRecord[], saved: SavedVouchers): readonly ImportOutcome[] {
  const caes = new Map<string, string>();
  const numbers = new Set<string>();

  return records.map((record): ImportOutcome => {
    const { cae } = record;
    const key = numberKey(record);
    const existing = saved.byCae(cae);
    const earlier = caes.get(cae);
    const owner = existing ? numberKey(existing) : earlier;

    if (owner !== undefined && owner !== key) {
      return { kind: 'no-importable', motivo: 'cae-en-otro-numero' };
    }

    if (existing) {
      if (existing.replaced) {
        return { kind: 'no-importable', motivo: 'otro-cae' };
      }

      caes.set(cae, key);

      return {
        differs: existing.fecha !== record.fecha || existing.totalCentavos !== record.totalCentavos,
        // Lo que falta ya lo completó la primera.
        kind: earlier === undefined && existing.lacks(record) ? 'completado' : 'igual',
      };
    }

    if (earlier !== undefined) {
      return { differs: false, kind: 'igual' };
    }

    if (numbers.has(key) || saved.currentCae(record) !== undefined) {
      return { kind: 'no-importable', motivo: 'otro-cae' };
    }

    caes.set(cae, key);
    numbers.add(key);

    return { kind: 'nuevo' };
  });
}
