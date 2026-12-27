import { formatArgentineDate } from '../../lib/dates/argentine-date-time';

import { cancelScheduledCommand, shortId } from './pending-commands';
import type { StoredPending } from './pending-store';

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
