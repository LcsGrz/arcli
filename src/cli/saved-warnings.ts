import { findSavedWarnings, type SavedWarnings } from '../modules/saved-warnings/saved-warnings';
import { systemClock } from '../services/time/system-clock';

import type { CliArcaRuntime } from './arca-runtime';
import { openLocalPendings, openLocalVoucherRecords } from './local-records';
import { openMonotributoStore } from './monotributo-report';

/**
 * Los avisos de lo guardado para las vistas previas (`findSavedWarnings`). Con la base tomada por otro ARCLI no se
 * espera: quedan sin aviso.
 */
export function savedWarningsFor(runtime: Pick<CliArcaRuntime, 'config' | 'cuit' | 'environment'>): SavedWarnings {
  return (vouchers) =>
    findSavedWarnings({
      config: runtime.config,
      cuit: runtime.cuit,
      environment: runtime.environment,
      now: systemClock.now(),
      openCategories: openMonotributoStore,
      pendings: openLocalPendings(runtime, { singleAttempt: true }).store,
      records: openLocalVoucherRecords(runtime, { responsive: true, singleAttempt: true }),
      vouchers,
    });
}
