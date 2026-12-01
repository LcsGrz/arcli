import { LocalDataError, type LocalDataErrorReason } from '../local-data/local-data-error';

import type { SaveOutcome, VoucherRecord, VoucherRecordStore } from './voucher-record-store';

/*
 * LIBRO-1 (diseño 2.1 y 2.3): guardar en esta computadora lo que se acaba de emitir. Nunca lanza: lo que pasó vuelve
 * como dato (`LocalSaveReport`) y quien emite lo entrega junto con la emisión, que no cambia por un guardado que falla.
 */

/**
 * Por qué no se guardó: las de la base (`LocalDataError`), `interrupted` (se dejó de esperar el guardado, con la
 * segunda Ctrl+C: la emisión ya estaba entregada) o `unexpected` (un error que no es de la base).
 */
export type LocalSaveFailureReason = LocalDataErrorReason | 'interrupted' | 'unexpected';

/**
 * Qué pasó al guardar un comprobante emitido:
 *
 * - lo que contestó la base (`SaveOutcome`: `saved`, `already-saved`, `replaced`, `cae-on-other-number`, con
 *   `recovered` y `backupFailed` si pasaron);
 * - `failed`: se intentó y no se pudo;
 * - `skipped`: no se intentó, porque en esta misma corrida la base ya falló por una razón que no se arregla sola
 *   (diseño 2.1.4).
 */
export type LocalSaveReport =
  | SaveOutcome
  | { readonly kind: 'failed'; readonly reason: LocalSaveFailureReason }
  | { readonly kind: 'skipped'; readonly reason: LocalDataErrorReason };

/**
 * Las razones que cortan los guardados que siguen en la misma corrida: un lote de 50 con la base tomada no espera 50
 * veces. `damaged` no corta: el próximo guardado aparta la base y la repone.
 */
const LASTING_REASONS: ReadonlySet<LocalDataErrorReason> = new Set<LocalDataErrorReason>([
  'disk-full',
  'locked',
  'mismatch',
  'newer-version',
  'path-too-long',
  'read-only',
  'unavailable',
]);

export interface LocalRecorder {
  /**
   * Guarda lo que arma `build` (un mapeo de `voucher-record.mapping.ts`, que se corre adentro: si lanza, es
   * `unexpected`). `undefined` es "no se guarda" (sin CAE, vista previa): no hace nada y devuelve `undefined`.
   */
  readonly save: (build: () => VoucherRecord | undefined) => Promise<LocalSaveReport | undefined>;
}

export interface LocalRecorderOptions {
  /**
   * Si se resuelve, se deja de esperar el guardado en curso (y los que sigan): quedan `failed` con `interrupted`. Es el
   * `abandoned` de la emisión (ARQ-11).
   */
  readonly abandoned?: Promise<unknown>;
}

/**
 * Los guardados de una corrida (un comprobante o un lote), en orden. Sin base, no guarda nada. Después de una falla
 * que no se arregla en la misma corrida, el resto queda `skipped` con esa razón.
 */
export function createLocalRecorder(
  records: VoucherRecordStore | undefined,
  options: LocalRecorderOptions = {},
): LocalRecorder {
  let lasting: LocalDataErrorReason | undefined;
  let interrupted = false;
  const abandoned = options.abandoned?.then(() => {
    interrupted = true;

    return { kind: 'failed', reason: 'interrupted' } as const;
  });

  return {
    async save(build) {
      if (!records) {
        return undefined;
      }

      let built: VoucherRecord | undefined;

      try {
        built = build();
      } catch {
        return { kind: 'failed', reason: 'unexpected' };
      }

      if (!built) {
        return undefined;
      }

      const record = built;

      if (lasting) {
        return { kind: 'skipped', reason: lasting };
      }

      if (interrupted) {
        return { kind: 'failed', reason: 'interrupted' };
      }

      // Si se abandona, el guardado sigue solo y lo que conteste se descarta, también un error.
      const attempt = Promise.resolve()
        .then(() => records.save(record))
        .then(
          (outcome): LocalSaveReport => outcome,
          (error: unknown): LocalSaveReport => {
            if (!(error instanceof LocalDataError)) {
              return { kind: 'failed', reason: 'unexpected' };
            }

            if (LASTING_REASONS.has(error.reason)) {
              lasting = error.reason;
            }

            return { kind: 'failed', reason: error.reason };
          },
        );

      return abandoned ? Promise.race([attempt, abandoned]) : attempt;
    },
  };
}

/** Los resultados con lo que pasó al guardar cada uno (`localRecord`), en el mismo orden. */
export function withLocalRecords<R extends object>(
  results: readonly R[],
  reports: ReadonlyMap<R, LocalSaveReport>,
): R[] {
  return results.map((result) => {
    const localRecord = reports.get(result);

    return localRecord ? { ...result, localRecord } : result;
  });
}
