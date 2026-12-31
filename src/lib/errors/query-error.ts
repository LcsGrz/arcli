import { AppError } from './app-error';

const queryErrors = new WeakSet<object>();

/**
 * Lo que falla en una consulta queda marcado, sin cambiarlo: con `ultimos` y `consultar` se verifica una emision, y un
 * error pasajero no puede mandar a emitir de nuevo (ERR-20).
 */
export async function asQuery<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw markQueryError(error);
  }
}

/** Para un error que se atrapó adentro de la consulta y se muestra después: lo devuelve ya marcado. */
export function markQueryError(error: unknown): unknown {
  if (typeof error === 'object' && error !== null) {
    queryErrors.add(error);
  }

  return error;
}

export function isQueryError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && queryErrors.has(error);
}

/** Con que cierra la sugerencia de una consulta que fallo. */
export const VERIFY_BEFORE_RETRY =
  'Si estabas verificando una emisión, no la reintentes hasta saber si el comprobante existe.';

/** Que hacer si ARCA contesta una consulta con un error. */
export const ARCA_QUERY_ERROR_SUGGESTION = `Revisá el mensaje de ARCA: si es pasajero, volvé a consultar en unos minutos; si no, corregí lo que dice. Si se repite, no insistas. ${VERIFY_BEFORE_RETRY}`;

/**
 * WSFEv1 11002: el punto de venta no esta habilitado para el web service.
 * 10005 es el mismo problema cuando ARCA lo informa al emitir.
 */
export const POINT_OF_SALE_ERROR_CODES: ReadonlySet<unknown> = new Set([10005, 11002]);

/** Si ARCA contesto solo que ese punto de venta no es de web service, por los codigos de `detalles.errores`. */
export function isPointOfSaleError(error: unknown): boolean {
  const errores = error instanceof AppError ? error.details?.errores : undefined;

  return (
    Array.isArray(errores) &&
    errores.length > 0 &&
    errores.every(({ codigo }: { readonly codigo?: unknown }) => POINT_OF_SALE_ERROR_CODES.has(codigo))
  );
}

/** Para que se pide el ultimo numero: al consultar se puede estar verificando una emision. */
export type LastNumberPurpose = 'consultar' | 'emitir';

/** Que hacer si ARCA contesta con un error al pedir el ultimo numero, en wsfe y en wsfex. */
export function lastNumberErrorSuggestion(purpose: LastNumberPurpose): string {
  return purpose === 'consultar'
    ? ARCA_QUERY_ERROR_SUGGESTION
    : 'No se emitió nada. Revisá el mensaje de ARCA y reintentá.';
}

/**
 * Que hacer si ARCA contesta sin errores pero sin el ultimo numero (ARQ-24): no hay un mensaje de ARCA para revisar.
 * Al consultar se puede estar verificando una emision, y eso no se reintenta.
 */
export function missingLastNumberSuggestion(purpose: LastNumberPurpose, missing: string): string {
  return purpose === 'consultar'
    ? `ARCA no informó ${missing}: puede ser un problema pasajero de ARCA; volvé a consultar en unos minutos. Si se repite, no insistas. ${VERIFY_BEFORE_RETRY}`
    : `No se emitió nada. ARCA no informó ${missing}: puede ser un problema pasajero de ARCA; reintentá en unos minutos.`;
}
