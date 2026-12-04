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
  const text = known instanceof Error ? known.message.replace(/\.$/, '') : String(known);
  // Dentro del paréntesis, en minúscula, como `localDataProblemText`.
  const reason = `${text.charAt(0).toLowerCase()}${text.slice(1)}`;
  const suggestion = known instanceof AppError && known.suggestion ? ` ${known.suggestion}` : '';

  return `No se pudieron leer los comprobantes de esta computadora (${reason}): la ficha sale sin sus últimos comprobantes.${suggestion}`;
}
