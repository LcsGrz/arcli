import { AppError } from '../../lib/errors/app-error';
import { toLocalDataAppError } from '../local-data/local-data-app-errors';

/**
 * Los avisos de `arcli clientes` que no cortan (CLIENTES-1 PR 2), en texto y sin `ui`: los usan los casos de uso
 * (`showClient`) para devolverlos en `warnings`.
 */

/**
 * La base de comprobantes no se pudo leer en `clientes ver`: la ficha sale igual, sin sus últimos comprobantes. Con
 * qué hacer, si el error lo trae (el `LOCAL_DATA_ERROR` que arma quien llama lleva el comando con la base).
 */
export function describeClientVouchersFailure(error: unknown): string {
  const known = toLocalDataAppError(error, 'read');
  // El mensaje ya dice qué base (`La base de comprobantes de testing está dañada.`), sin el error entre paréntesis.
  const message = known instanceof Error ? known.message.trim() : String(known);
  const reason = /[.!?]$/.test(message) ? message : `${message}.`;
  const suggestion = known instanceof AppError && known.suggestion ? ` ${known.suggestion}` : '';

  return `${reason} La ficha sale sin sus últimos comprobantes.${suggestion}`;
}
