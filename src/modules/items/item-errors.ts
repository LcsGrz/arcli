import { AppError } from '../../lib/errors/app-error';
import {
  SAVED_ITEM,
  savedAliasTakenError,
  savedChangedError,
  savedDeleteConfirmationError,
  savedNotFoundError,
} from '../local-data/saved-record-errors';

/** Los errores de los ítems guardados: los que comparten con los clientes y los de cambiar varios precios. */

export const itemNotFoundError = (ref: string, suggestion?: string): AppError =>
  savedNotFoundError(SAVED_ITEM, ref, suggestion);

export const itemAliasTakenError = (): AppError => savedAliasTakenError(SAVED_ITEM);

export const itemChangedError = (): AppError => savedChangedError(SAVED_ITEM);

export const itemDeleteConfirmationError = (): AppError => savedDeleteConfirmationError(SAVED_ITEM);

/** Otro ARCLI cambió o eliminó uno de los ítems desde que se mostraron los precios: no se guardó ninguno. */
export function itemPricesChangedError(cause?: unknown): AppError {
  return new AppError('Otro ARCLI cambió los ítems mientras mirabas los precios: no se guardó ninguno.', {
    cause,
    code: 'ITEM_CHANGED',
    suggestion: 'Repetí el comando para ver los precios de ahora.',
  });
}

/** Aumentar o reducir sin confirmar: no se cambió ningún precio. */
export function itemPricesConfirmationError(): AppError {
  return new AppError('Cambiar los precios necesita confirmación: no se cambió ninguno.', {
    code: 'ITEM_PRICES_CONFIRMATION',
    suggestion: 'Para cambiarlos sin preguntar, sumá `--confirmar`.',
  });
}
