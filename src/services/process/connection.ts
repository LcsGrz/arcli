import { lookup } from 'node:dns';
import { setTimeout as pause } from 'node:timers/promises';

/** Donde se pide el permiso para emitir: sin llegar ahí no hay nada que hacer. */
const ARCA_HOST = 'wsaa.afip.gov.ar';
/** Al despertar la computadora, la red puede tardar en volver. */
const ATTEMPTS = 8;
const PAUSE_MS = 15_000;

const isReachable = () => new Promise<boolean>((resolve) => lookup(ARCA_HOST, (error) => resolve(!error)));

/** Espera a que haya internet, hasta unos 2 minutos. `false` si no hubo. */
export async function waitForConnection(wait: (ms: number) => Promise<unknown> = pause): Promise<boolean> {
  for (let attempt = 1; ; attempt += 1) {
    if (await isReachable()) {
      return true;
    }

    if (attempt === ATTEMPTS) {
      return false;
    }

    await wait(PAUSE_MS);
  }
}
