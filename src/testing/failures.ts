import { serializeError } from '../lib/errors/serialize-error';

const DID_NOT_FAIL = 'No falló.';

/** El error de `run` como sale en el `--json`. Si `run` no falla, falla el test. */
export async function failureOf(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    return serializeError(error);
  }

  throw new Error(DID_NOT_FAIL);
}

/** Lo mismo que `failureOf`, para lo que falla sin promesa. */
export function failureOfSync(run: () => unknown) {
  try {
    run();
  } catch (error) {
    return serializeError(error);
  }

  throw new Error(DID_NOT_FAIL);
}
