import { AppError } from '../../lib/errors/app-error';

/**
 * Los errores de los clientes guardados (CLIENTES-1). Sus códigos son contrato (`ERROR_CODES` y la tabla de
 * docs/input-output.md); los muestran los comandos `arcli clientes`.
 */

/**
 * Ninguno vigente con ese id, alias o documento (uno eliminado tampoco). `similar`: cómo se ven los parecidos por
 * nombre (`findClient`, hasta 3), para la sugerencia; sin ninguno, cómo ver la lista.
 */
export function clientNotFoundError(ref: string, similar: readonly string[] = []): AppError {
  return new AppError(`No hay un cliente guardado con "${ref}".`, {
    code: 'CLIENT_NOT_FOUND',
    suggestion:
      similar.length > 0
        ? `Parecidos: ${similar.join(', ')}. Usá su alias o su documento.`
        : 'Mirá los guardados con `arcli clientes`.',
  });
}

/** Qué dato ya tiene otro cliente vigente: va en `details.campo`. */
export type ClientUniqueField = 'alias' | 'documento';

export function clientAlreadyExistsError(campo: ClientUniqueField): AppError {
  return new AppError(
    campo === 'alias' ? 'Ya hay un cliente guardado con ese alias.' : 'Ya hay un cliente guardado con ese documento.',
    {
      code: 'CLIENT_ALREADY_EXISTS',
      details: { campo },
      suggestion:
        campo === 'alias'
          ? 'Usá otro alias, o editá el cliente que ya está con `arcli clientes editar`.'
          : 'Editá el cliente que ya está con `arcli clientes editar`.',
    },
  );
}

/** Otro ARCLI guardó un cambio del cliente entre que se leyó y se quiso guardar: no se pisa lo suyo. */
export function clientChangedError(): AppError {
  return new AppError('Otro ARCLI cambió este cliente mientras lo editabas: volvé a abrirlo.', {
    code: 'CLIENT_CHANGED',
    suggestion: 'Repetí el cambio sobre lo que guardó el otro.',
  });
}

/**
 * Eliminar un cliente necesita confirmación: sin terminal o con `--json` no se puede preguntar, o quien usa el CLI dijo
 * que no. No se tocó nada.
 */
export function clientDeleteConfirmationError(): AppError {
  return new AppError('Eliminar un cliente necesita confirmación: no se eliminó.', {
    code: 'CLIENT_DELETE_CONFIRMATION',
    suggestion: 'Para eliminarlo sin preguntar, sumá `--confirmar`.',
  });
}
