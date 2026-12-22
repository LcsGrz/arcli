import { MAX_SENDING_DELAY_MS, MINUTE, SENDING_EXPIRES_MS } from '../../lib/time/times';

/**
 * Cuántas veces se manda uno en un reintento, cada una con un número nuevo porque otro programa tomó el anterior. Después
 * queda pendiente.
 */
export const MAX_RETRY_SENDS = 4;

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
