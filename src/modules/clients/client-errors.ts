import { AppError } from '../../lib/errors/app-error';

/**
 * Los errores de los clientes guardados (CLIENTES-1). Sus códigos son contrato (`ERROR_CODES` y la tabla de
 * docs/input-output.md) aunque todavía ningún comando los muestre: los conecta CLIENTES-1 PR 2.
 */

/** Ninguno vigente con ese id, alias o documento (uno eliminado tampoco). */
export function clientNotFoundError(ref: string): AppError {
  return new AppError(`No hay un cliente guardado con "${ref}".`, { code: 'CLIENT_NOT_FOUND' });
}

/** Qué dato ya tiene otro cliente vigente: va en `details.campo`. */
export type ClientUniqueField = 'alias' | 'documento';

export function clientAlreadyExistsError(campo: ClientUniqueField): AppError {
  return new AppError(
    campo === 'alias' ? 'Ya hay un cliente guardado con ese alias.' : 'Ya hay un cliente guardado con ese documento.',
    { code: 'CLIENT_ALREADY_EXISTS', details: { campo } },
  );
}

/** Otro ARCLI guardó un cambio del cliente entre que se leyó y se quiso guardar: no se pisa lo suyo. */
export function clientChangedError(): AppError {
  return new AppError('Otro ARCLI cambió este cliente mientras lo editabas: volvé a abrirlo.', {
    code: 'CLIENT_CHANGED',
  });
}
