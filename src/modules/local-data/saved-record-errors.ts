import { AppError } from '../../lib/errors/app-error';

/**
 * Los errores que comparten los clientes y los ítems guardados: el que no está, el alias repetido, el que cambió otro
 * ARCLI y eliminar sin confirmar. Los códigos son contrato (`ERROR_CODES` y la tabla de docs/input-output.md).
 */
export const SAVED_CLIENT = {
  codes: {
    alreadyExists: 'CLIENT_ALREADY_EXISTS',
    changed: 'CLIENT_CHANGED',
    deleteConfirmation: 'CLIENT_DELETE_CONFIRMATION',
    notFound: 'CLIENT_NOT_FOUND',
  },
  command: 'clientes',
  noun: 'cliente',
} as const;

export const SAVED_ITEM = {
  codes: {
    alreadyExists: 'ITEM_ALREADY_EXISTS',
    changed: 'ITEM_CHANGED',
    deleteConfirmation: 'ITEM_DELETE_CONFIRMATION',
    notFound: 'ITEM_NOT_FOUND',
  },
  command: 'items',
  noun: 'ítem',
} as const;

type SavedRecordKind = typeof SAVED_CLIENT | typeof SAVED_ITEM;

/** Ninguno vigente con esa referencia (uno eliminado tampoco). `suggestion`: los parecidos; sin ellos, la lista. */
export function savedNotFoundError(
  { codes, command, noun }: SavedRecordKind,
  ref: string,
  suggestion?: string,
): AppError {
  return new AppError(`No hay un ${noun} guardado con "${ref}".`, {
    code: codes.notFound,
    suggestion: suggestion ?? `Mirá los guardados con \`arcli ${command}\`.`,
  });
}

/** El alias ya lo tiene otro vigente: `details.campo` es `alias`. */
export function savedAliasTakenError({ codes, command, noun }: SavedRecordKind): AppError {
  return new AppError(`Ya hay un ${noun} guardado con ese alias.`, {
    code: codes.alreadyExists,
    details: { campo: 'alias' },
    suggestion: `Usá otro alias, o editá el ${noun} que ya está con \`arcli ${command} editar\`.`,
  });
}

/** Otro ARCLI guardó un cambio entre que se leyó y se quiso guardar: no se pisa lo suyo. */
export function savedChangedError({ codes, noun }: SavedRecordKind): AppError {
  return new AppError(`Otro ARCLI cambió este ${noun} mientras lo editabas: volvé a abrirlo.`, {
    code: codes.changed,
    suggestion: 'Repetí el cambio sobre lo que guardó el otro.',
  });
}

/**
 * Eliminar necesita confirmación: sin terminal o con `--json` no se puede preguntar, o quien usa el CLI dijo que no. No
 * se tocó nada.
 */
export function savedDeleteConfirmationError({ codes, noun }: SavedRecordKind): AppError {
  return new AppError(`Eliminar un ${noun} necesita confirmación: no se eliminó.`, {
    code: codes.deleteConfirmation,
    suggestion: 'Para eliminarlo sin preguntar, sumá `--confirmar`.',
  });
}
