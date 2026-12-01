import { LocalDataError, type LocalDataErrorReason } from '../modules/local-data/local-data-error';
import type { SaveOutcome, VoucherRecord, VoucherRecordStore } from '../modules/vouchers/voucher-record-store';

/**
 * Bases de comprobantes falsas para los tests de LIBRO-1 (guardar al emitir): anotan lo que se guarda y contestan lo que
 * el test pide, sin SQLite. Las lecturas no se usan al emitir: si alguien las llama, el test falla.
 */

export interface FakeVoucherRecordStore extends VoucherRecordStore {
  /** Lo que recibió `save`, en orden, aunque haya fallado. */
  readonly saved: VoucherRecord[];
}

const notWhileEmitting = async (): Promise<never> => {
  throw new Error('Al emitir no se lee la base: este test no lo espera.');
};

/** Una base en memoria. `save` contesta `saved`, salvo que el test pase otra respuesta (por posición, desde 0). */
export function fakeVoucherRecordStore(
  answer: (record: VoucherRecord, position: number) => Promise<SaveOutcome> | SaveOutcome = () => ({ kind: 'saved' }),
): FakeVoucherRecordStore {
  const saved: VoucherRecord[] = [];

  return {
    findByCae: notWhileEmitting,
    findByNumber: notWhileEmitting,
    findByNumbers: notWhileEmitting,
    recordLastNumber: notWhileEmitting,
    async save(record) {
      saved.push(record);

      return answer(record, saved.length - 1);
    },
    saveAll: notWhileEmitting,
    saved,
  };
}

/** Una base que no se puede usar: cada `save` falla con esa razón, como el adaptador. */
export function failingVoucherRecordStore(reason: LocalDataErrorReason): FakeVoucherRecordStore {
  return fakeVoucherRecordStore(() => {
    throw new LocalDataError(reason, `base falsa: ${reason}`);
  });
}

/** Todas las razones de `LocalDataError`, en el orden del tipo. */
export const LOCAL_DATA_REASONS: readonly LocalDataErrorReason[] = [
  'damaged',
  'disk-full',
  'locked',
  'mismatch',
  'newer-version',
  'path-too-long',
  'read-only',
  'unavailable',
];

/** Las que no se arreglan en la misma corrida: después de la primera, el lote no vuelve a intentar (diseño 2.1.4). */
export const LASTING_REASONS: readonly LocalDataErrorReason[] = LOCAL_DATA_REASONS.filter(
  (reason) => reason !== 'damaged',
);

/** El `motivo` de `guardadoLocal` en el `--json` de la emisión (decisión P1). */
export const JSON_REASONS: Readonly<Record<LocalDataErrorReason, string>> = {
  damaged: 'danada',
  'disk-full': 'disco-lleno',
  locked: 'base-tomada',
  mismatch: 'otra-base',
  'newer-version': 'version-nueva',
  'path-too-long': 'ruta-larga',
  'read-only': 'solo-lectura',
  unavailable: 'no-disponible',
};
