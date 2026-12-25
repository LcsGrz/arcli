import { AppError } from '../../lib/errors/app-error';
import { isConnectionError } from '../../lib/errors/connection-error';
import { ArcaDeadlineError } from '../../lib/errors/deadline-error';
import { errorText } from '../../lib/files/file-error';

/** Lo que devolvio una tabla de WSFEX o, si la consulta fallo, por que. */
export type ExportTable<T> =
  | { readonly error: unknown; readonly ok: false; readonly rows: readonly T[] }
  | { readonly ok: true; readonly rows: readonly T[] };

/** El error de WSFEX por un token que no vale. */
const TOKEN_ERROR = /ValidacionDeToken|usuario no autorizado/i;

/**
 * WSFEX contestó con un error, pero por el token (`ValidacionDeToken`, usuario no autorizado): es del acceso a ARCA y
 * no del comprobante. También lo usa `--revisar` (`isEnvironmentError`).
 */
export function isExportTokenError(error: unknown): boolean {
  return error instanceof AppError && error.code === 'ARCA_EXPORT_ERROR' && TOKEN_ERROR.test(error.message);
}

/**
 * Los errores que se toleran en una tabla: que WSFEX conteste con un error, o uno claro de red. Los demas (WSAA, tickets,
 * certificado, programacion o desconocidos) cortan: con ellos no se sabe si se puede emitir.
 */
export function isTolerableTableError(error: unknown): boolean {
  if (error instanceof AppError) {
    return error.code === 'ARCA_EXPORT_ERROR' && !isExportTokenError(error);
  }

  return isConnectionError(error);
}

/**
 * Si una tabla obligatoria que corto la vista previa del asistente con este error se puede volver a consultar: un plazo
 * vencido de ARCA (ahi no cuenta para la regla de los dos errores de conexion, `countsDeadlines: false`) o un error de
 * WSFEX que se tolera. Uno de red de verdad no, porque puede ser el que corta para no emitir a ciegas; uno de token o de
 * WSAA tampoco (`isTolerableTableError`).
 */
export function isRetryableTableError(error: unknown): boolean {
  if (error instanceof ArcaDeadlineError) {
    return error.service === 'ARCA';
  }

  return isTolerableTableError(error) && !isConnectionError(error);
}

/** Lee las tablas de una resolucion de la E. Se crea una por resolucion. */
export interface ExportTableReader {
  /** Otra lectura que tolera sus errores (los permisos): cuenta para `assertConnected`. */
  readonly observe: <T>(read: () => Promise<T>) => Promise<T>;
  /** Corta si lo observado fallo por conexion y antes ya habia fallado una tabla. */
  readonly assertConnected: () => void;
  readonly read: <T>(
    read: () => Promise<readonly T[]>,
    options?: { readonly required?: boolean },
  ) => Promise<ExportTable<T>>;
}

/**
 * Una tabla auxiliar de WSFEX: si no responde, la vista previa sigue sin ella y avisa (EXPO-13). Nunca se emite un dato
 * distinto del que saldria con la tabla: si de ella sale algo que se emite, es `required` y corta con su error, antes de
 * pedir los numeros. Se usa despues de los paises, que son obligatorios: el acceso ya anduvo al leerlos, recien o, si
 * salieron de la memoria (`cacheExportTables`), antes en el mismo comprobante. Con dos errores de conexion ya no es una
 * tabla, es la red: corta con el primero, para no emitir a ciegas. Las tablas pueden haber arrancado juntas
 * (`startExportTables`): el primero es el de la que se lee antes, no el que llego antes.
 *
 * Con `countsDeadlines: false` (el asistente) un plazo vencido de ARCA, de ahora o de la memoria del comprobante, no
 * cuenta para esa regla: se tolera y avisa, y el asistente ofrece seguir o volver a consultar. Los errores de red de
 * verdad (`ECONNREFUSED`, `socket hang up`) siguen contando. El comando cuenta los dos.
 */
export function createExportTableReader(options: { readonly countsDeadlines?: boolean } = {}): ExportTableReader {
  const { countsDeadlines = true } = options;
  const counts = (error: unknown) =>
    isConnectionError(error) && (countsDeadlines || !(error instanceof ArcaDeadlineError));
  let firstConnectionError: unknown;
  let disconnected = false;

  return {
    assertConnected: () => {
      if (disconnected) {
        throw firstConnectionError;
      }
    },
    observe: async (read) => {
      try {
        return await read();
      } catch (error) {
        disconnected ||= firstConnectionError !== undefined && counts(error);

        throw error;
      }
    },
    read: async (read, readOptions = {}) => {
      try {
        return { ok: true, rows: await read() };
      } catch (error) {
        if (counts(error)) {
          if (firstConnectionError !== undefined) {
            // eslint-disable-next-line @typescript-eslint/only-throw-error -- es el primer error de red, como llegó
            throw firstConnectionError;
          }

          firstConnectionError = error;
        }

        if (readOptions.required || !isTolerableTableError(error)) {
          throw error;
        }

        return { error, ok: false, rows: [] };
      }
    },
  };
}

/** El motivo de una consulta que fallo, para un aviso. */
export function queryFailureReason(error: unknown): string {
  return error instanceof Error && error.message.trim()
    ? errorText(error).trim().replace(/\.$/, '')
    : 'error desconocido';
}

/**
 * El aviso de una tabla que no respondio. `unchecked` es lo que se escribio y va sin validar (`el idioma 2`, `las
 * unidades 1, 2`): si esta mal, lo rechaza ARCA al emitir. Sin el, solo faltan los nombres.
 */
export function unreadExportTableWarnings(
  table: ExportTable<unknown>,
  name: 'CUIT de países' | 'actividades' | 'idiomas' | 'incoterms' | 'monedas' | 'unidades de medida',
  unchecked?: string,
): string[] {
  if (table.ok) {
    return [];
  }

  const failure = `No se pudo consultar la tabla de ${name} de WSFEX (${queryFailureReason(table.error)})`;

  // ARCA no siempre controla que el CUIT sea del pais de destino: no se promete el rechazo.
  if (unchecked && name === 'CUIT de países') {
    return [`${failure}: ${unchecked} no se pudo comparar con el país. Revisalo antes de emitir.`];
  }

  const plural = unchecked?.startsWith('las ');
  const effect = unchecked
    ? `${unchecked} ${plural ? 'van' : 'va'} sin validar. Si hay un error, ARCA rechaza el comprobante al emitir.`
    : 'los nombres no se muestran.';

  return [`${failure}: ${effect}`];
}
