/*
 * Los tiempos y topes de la cola de pendientes; los tiempos, en ms. Van todos acá: el que necesite uno lo importa, no repite el número.
 *
 * De los dos primeros depende no facturar dos veces: `MAX_SENDING_DELAY_MS` más lo máximo que se espera a ARCA al emitir
 * (`SOAP_OPERATIONS`, en services/arca/soap-deadline.ts) tiene que ser menor que `SENDING_EXPIRES_MS`. Si no, otro ARCLI
 * daría por cortado un envío que todavía está en curso. Lo comprueba pending-times.test.ts.
 */

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;

/**
 * Lo máximo entre guardar un comprobante y mandarlo a ARCA. Pasado eso no se manda: el proceso estuvo suspendido, y otro
 * ARCLI pudo ver su número libre y haberlo descartado.
 */
export const MAX_SENDING_DELAY_MS = MINUTE;

/** Desde cuándo un `enviando` sin respuesta se da por cortado y se lee `sin-confirmar`: quien lo mandó pudo haber muerto. */
export const SENDING_EXPIRES_MS = 5 * MINUTE;

/**
 * Lo máximo que se consulta el número de uno que se mandó sin respuesta clara, con el login y lo que se anota en la cola.
 * Mientras tanto ya está `sin-confirmar`; si no se pudo anotar sigue `enviando`, así que también entra en
 * `SENDING_EXPIRES_MS`.
 */
export const VERIFY_LIMIT_MS = 30 * SECOND;

/** Cuánto se espera para volver a mirar un número que ARCA dice que está libre. */
export const VERIFY_RECHECK_MS = 3 * SECOND;

/** Cuánto se espera la base tomada por otro ARCLI. Al emitir es la espera total: el número ya está pedido. */
export const PENDING_BUSY_TIMEOUT_MS = 5 * SECOND;

/**
 * Cuántas veces se manda uno en un reintento, cada una con un número nuevo porque otro programa tomó el anterior. Después
 * queda pendiente.
 *
 * @internal Lo usa el reintento de la cola, que todavía no tiene comando.
 */
export const MAX_RETRY_SENDS = 4;

/** Cuándo se vacían los datos de un pendiente cerrado, desde que se cerró. */
export const EMPTY_AFTER_MS = 30 * DAY;

/**
 * Cuánto falta para dar por muerto un envío, en ms: antes, la solicitud todavía puede llegar a ARCA. `undefined` si ya
 * pasó. El mismo límite con que se lee `sin-confirmar` uno `enviando`.
 */
export function sendingTimeLeft(sentAt: string, now: Date): number | undefined {
  const left = SENDING_EXPIRES_MS - (now.getTime() - Date.parse(sentAt));

  return left >= 0 ? left : undefined;
}

/** "2 minutos", para arriba: nunca menos de lo que falta. */
export const waitText = (ms: number): string => minutesText(Math.max(1, Math.ceil(ms / MINUTE)));

const minutesText = (minutes: number) => `${minutes} ${minutes === 1 ? 'minuto' : 'minutos'}`;

/** `MAX_SENDING_DELAY_MS` para un texto: "1 minuto". */
export function maxSendingDelayText(): string {
  return minutesText(MAX_SENDING_DELAY_MS / MINUTE);
}
