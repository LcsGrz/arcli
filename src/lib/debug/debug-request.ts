import { errorFields } from './debug-error';
import { type DebugFields, debugLog, elapsedMs, isDebugging } from './debug-log';

/**
 * Con `--debug`, anota un pedido a ARCA cuando termina: cuánto tardó y cómo salió, sin nada de lo que lleva ni trae.
 * `read` saca de la respuesta lo que se puede contar. La respuesta ya está cuando se anota: lo que falle ahí no la toca.
 */
export async function withDebugRequest<T>(
  { operacion, servicio }: { readonly operacion: string; readonly servicio: string },
  request: () => Promise<T>,
  read: (answer: T) => DebugFields,
): Promise<T> {
  if (!isDebugging()) {
    return request();
  }

  const start = performance.now();
  const done = (fields: () => DebugFields) =>
    debugLog('pedido', () => ({ servicio, operacion, ms: elapsedMs(start), ...fields() }));
  let answer: T;

  try {
    answer = await request();
  } catch (error) {
    done(() => ({ resultado: 'error', ...errorFields(error) }));
    throw error;
  }

  done(() => ({ resultado: 'ok', ...read(answer) }));

  return answer;
}
