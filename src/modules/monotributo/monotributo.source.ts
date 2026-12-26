import { debugError } from '../../lib/debug/debug-error';
import { withDebugRequest } from '../../lib/debug/debug-request';
import { MONOTRIBUTO_FETCH_TIMEOUT_MS } from '../../lib/time/times';

import { MONOTRIBUTO_CATEGORIES_URL } from './monotributo';

export type MonotributoPageFetch =
  | { readonly html: string; readonly ok: true }
  | { readonly ok: false; readonly reason: 'sin-conexion' | 'sin-respuesta' }
  | { readonly ok: false; readonly reason: 'error-http'; readonly status: number };

export type FetchMonotributoPage = () => Promise<MonotributoPageFetch>;

/**
 * Baja la pagina de categorias de ARCA. Es publica: no usa certificado. Solo lanza si se corta con `signal` (quien la
 * pidio dejo de esperarla): con la razon de la señal, porque no es una pagina que no contesto.
 */
export async function fetchMonotributoPage(
  fetchImpl: typeof fetch = fetch,
  timeoutMs = MONOTRIBUTO_FETCH_TIMEOUT_MS,
  signal?: AbortSignal,
): Promise<MonotributoPageFetch> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  async function request(): Promise<MonotributoPageFetch> {
    const response = await fetchImpl(MONOTRIBUTO_CATEGORIES_URL, {
      signal: signal ? AbortSignal.any([controller.signal, signal]) : controller.signal,
    });

    return response.ok
      ? { html: await response.text(), ok: true }
      : { ok: false, reason: 'error-http', status: response.status };
  }

  try {
    return await withDebugRequest({ operacion: 'categorias', servicio: 'monotributo' }, request, (page) =>
      'status' in page ? { http: page.status, resultado: 'error' } : {},
    );
  } catch (error) {
    if (signal?.aborted) {
      throw signal.reason ?? error;
    }

    // Acá termina: a quien la pidió solo le llega el motivo.
    debugError(error);

    return { ok: false, reason: controller.signal.aborted ? 'sin-respuesta' : 'sin-conexion' };
  } finally {
    clearTimeout(timeout);
  }
}
