import { setTimeout as pause } from 'node:timers/promises';

import { fieldsOf } from '../../lib/objects/fields-of';
import type { ArcliEnvironment } from '../../modules/config/config.schemas';

import { fetchWsfeServerStatus } from './wsfe-status';

/** Al despertar la computadora, la red puede tardar en volver. */
const ATTEMPTS = 8;
const PAUSE_MS = 15_000;
/** Por intento: una red a medias puede no contestar nunca. */
const ATTEMPT_MS = 10_000;

/** Si ARCA contesta algo, aunque sea un error. El `Dummy` no autentica y va por la misma salida a la red que una emisión. */
async function isReachable(environment: ArcliEnvironment): Promise<boolean> {
  try {
    await fetchWsfeServerStatus(environment, AbortSignal.timeout(ATTEMPT_MS));

    return true;
  } catch (error) {
    // node-soap deja la respuesta en el error: sin ella no se llegó (la red, el plazo, el certificado de otro).
    return fieldsOf(error).response !== undefined;
  }
}

/** Espera a que se pueda llegar a ARCA, unos minutos a lo sumo. `false` si no se pudo. */
export async function waitForConnection(
  environment: ArcliEnvironment,
  wait: (ms: number) => Promise<unknown> = pause,
): Promise<boolean> {
  for (let attempt = 1; ; attempt += 1) {
    if (await isReachable(environment)) {
      return true;
    }

    if (attempt === ATTEMPTS) {
      return false;
    }

    await wait(PAUSE_MS);
  }
}
