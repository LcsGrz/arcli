import type { VoucherNumber, VoucherRecord } from './voucher-record-store';

/*
 * Qué se hace con cada comprobante de un archivo según lo guardado. Un archivo suma y completa: nunca cambia un dato ni
 * reemplaza un CAE. Lo usan igual la vista previa y el guardado, que lo vuelve a decidir adentro de su transacción.
 */

/**
 * - `nuevo`: no estaba.
 * - `completado`: estaba con ese CAE y le faltaba algo que el archivo trae.
 * - `igual`: estaba, o ya vino más arriba en el archivo. `differs`: el archivo dice otro total u otra fecha, así que nada
 *   de esa fila se usa y queda como estaba.
 * - `no-importable`: el número tiene otro CAE, el CAE guardado es de otro número, el archivo lo trae en varios o está en
 *   moneda extranjera y no estaba.
 */
export type ImportOutcome =
  | { readonly differs: boolean; readonly kind: 'igual' }
  | { readonly kind: 'completado' | 'nuevo' }
  | {
      readonly kind: 'no-importable';
      readonly motivo: 'cae-en-otro-numero' | 'codigo-repetido' | 'moneda-extranjera' | 'otro-cae';
    };

/**
 * Uno en moneda extranjera: sin importes, porque el archivo los trae en pesos. No se escribe nada de él; solo se mira si
 * ya está guardado.
 */
export type ForeignVoucher = Pick<VoucherRecord, 'cae' | 'fecha'> & VoucherNumber;

/** Lo que se compara con lo guardado. */
export type ImportCandidate = ForeignVoucher | VoucherRecord;

/** Si se puede guardar: los de moneda extranjera, no. */
export const isImportRecord = (candidate: ImportCandidate): candidate is VoucherRecord => 'totalCentavos' in candidate;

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

/** Los códigos que el archivo trae en más de un número, como un CAEA: con uno así no se sabe cuál es cada comprobante. */
export function repeatedCodes(
  vouchers: ReadonlyArray<Pick<VoucherRecord, 'cae'> & VoucherNumber>,
): ReadonlySet<string> {
  const numbers = new Map<string, string>();

  return new Set(
    vouchers.flatMap((voucher) => {
      const key = numberKey(voucher);
      const first = numbers.get(voucher.cae) ?? key;

      numbers.set(voucher.cae, first);

      return first === key ? [] : [voucher.cae];
    }),
  );
}

/**
 * Un resultado por comprobante, en el mismo orden. Si el archivo trae dos CAE para un número, vale el primero. `repeated`,
 * los de `repeatedCodes`.
 */
export function planImport(
  candidates: readonly ImportCandidate[],
  repeated: ReadonlySet<string>,
  saved: SavedVouchers,
): readonly ImportOutcome[] {
  const caes = new Set<string>();
  const numbers = new Set<string>();

  return candidates.map((record): ImportOutcome => {
    const { cae } = record;
    const key = numberKey(record);
    const existing = saved.byCae(cae);
    const seen = caes.has(cae);

    if (existing) {
      if (numberKey(existing) !== key) {
        return { kind: 'no-importable', motivo: 'cae-en-otro-numero' };
      }

      if (existing.replaced) {
        return { kind: 'no-importable', motivo: 'otro-cae' };
      }

      if (!isImportRecord(record)) {
        return { differs: false, kind: 'igual' };
      }

      if (existing.fecha !== record.fecha || existing.totalCentavos !== record.totalCentavos) {
        return { differs: true, kind: 'igual' };
      }

      caes.add(cae);

      // Lo que falta ya lo completó la primera.
      return !seen && existing.lacks(record) ? { kind: 'completado' } : { differs: false, kind: 'igual' };
    }

    if (!isImportRecord(record)) {
      return { kind: 'no-importable', motivo: 'moneda-extranjera' };
    }

    if (repeated.has(cae)) {
      return { kind: 'no-importable', motivo: 'codigo-repetido' };
    }

    if (seen) {
      return { differs: false, kind: 'igual' };
    }

    if (numbers.has(key) || saved.currentCae(record) !== undefined) {
      return { kind: 'no-importable', motivo: 'otro-cae' };
    }

    caes.add(cae);
    numbers.add(key);

    return { kind: 'nuevo' };
  });
}
