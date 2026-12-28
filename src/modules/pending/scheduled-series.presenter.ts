import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { formatCurrencyLabel } from '../catalog/labels';

import { cancelScheduledCommand, shortId } from './pending-commands';
import type { StoredPending } from './pending-store';
import { type RatedPending, takesOfficialRate } from './scheduled-rate';

/**
 * Lo que se dice de un mes que falló, o que se descarta, si su serie sigue: sin esto, quien lo carga de nuevo termina con
 * dos. `following`: el que sigue programado (`followingOf`).
 */
export const seriesGoesOnText = (following: StoredPending | undefined): string[] =>
  following?.contexto?.programada
    ? [
        `Se sigue repitiendo todos los meses: el próximo es del ${formatArgentineDate(following.contexto.programada.para)}. Para que no salga ninguno más, ${cancelScheduledCommand(shortId(following))}.`,
      ]
    : [];

/** Si va la cotización oficial de cuando sale, lo aprobado es el total en esa moneda: nunca se dice uno en pesos. */
export function officialRateLines(pending: Pick<StoredPending, 'contexto'> & RatedPending): string[] {
  const currency = takesOfficialRate(pending) ? formatCurrencyLabel(pending.moneda) : undefined;

  return currency
    ? [
        `El total es en ${currency.charAt(0).toLowerCase()}${currency.slice(1)}: ${pending.contexto?.programada?.serie ? 'cada mes va la cotización oficial de ARCA de ese momento' : 'ese día va la cotización oficial de ARCA'}.`,
      ]
    : [];
}
