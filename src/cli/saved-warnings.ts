import type { BatchRows } from '../lib/text/batch-place';
import { findSavedWarnings, type SavedWarnings } from '../modules/saved-warnings/saved-warnings';
import { systemClock } from '../services/time/system-clock';

import type { CliArcaRuntime } from './arca-runtime';
import { openLocalPendings, openLocalVoucherRecords } from './local-records';
import { openMonotributoStore } from './monotributo-report';

/**
 * Los avisos de lo guardado para las vistas previas (`findSavedWarnings`). Con la base tomada por otro ARCLI no se
 * espera: quedan sin aviso. `rows`, la fila de cada uno si vinieron de una planilla.
 */
export function savedWarningsFor(
  runtime: Pick<CliArcaRuntime, 'config' | 'cuit' | 'environment'>,
  rows?: BatchRows,
  /** El id del programado que se está editando: no se avisa de sí mismo. */
  editing?: string,
): SavedWarnings {
  return (vouchers) => {
    const { store } = openLocalPendings(runtime, { singleAttempt: true });

    return findSavedWarnings({
      config: runtime.config,
      cuit: runtime.cuit,
      environment: runtime.environment,
      now: systemClock.now(),
      openCategories: openMonotributoStore,
      pendings: {
        findAlike: async (keys) => (await store.findAlike(keys)).filter(({ id }) => id !== editing),
      },
      records: openLocalVoucherRecords(runtime, { responsive: true, singleAttempt: true }),
      rows,
      vouchers,
    });
  };
}
