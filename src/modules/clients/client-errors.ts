import { AppError } from '../../lib/errors/app-error';
import {
  SAVED_CLIENT,
  savedAliasTakenError,
  savedChangedError,
  savedDeleteConfirmationError,
  savedNotFoundError,
} from '../local-data/saved-record-errors';

/**
 * Los errores de los clientes guardados (CLIENTES-1). Sus códigos son contrato (`ERROR_CODES` y la tabla de
 * docs/input-output.md); los muestran los comandos `arcli clientes`.
 */

/** Un cliente parecido al buscado: cómo se llama y, si tiene, con qué encontrarlo (su alias o su documento). */
export interface SimilarClient {
  readonly handle?: string;
  readonly name: string;
}

/**
 * Los parecidos, cada uno con lo que se escribe para encontrarlo entre paréntesis: `Juan Pérez (12.345.678)`. Si
 * ninguno tiene alias ni documento, nada: el error dice cómo ver la lista.
 */
function similarSuggestion(similar: readonly SimilarClient[]): string | undefined {
  if (!similar.some((client) => client.handle !== undefined)) {
    return undefined;
  }

  const names = similar.map(({ handle, name }) => (handle === undefined ? name : `${name} (${handle})`));

  return `Parecidos: ${names.join(', ')}. Usá lo que va entre paréntesis.`;
}

/**
 * Ninguno vigente con ese id, alias o documento (uno eliminado tampoco). `similar`: los parecidos por nombre
 * (`findClient`, hasta 3), para la sugerencia; sin ninguno, cómo ver la lista.
 */
export function clientNotFoundError(ref: string, similar: readonly SimilarClient[] = []): AppError {
  return savedNotFoundError(SAVED_CLIENT, ref, similarSuggestion(similar));
}

/** Qué dato ya tiene otro cliente vigente: va en `details.campo`. */
export type ClientUniqueField = 'alias' | 'documento';

export function clientAlreadyExistsError(campo: ClientUniqueField): AppError {
  return campo === 'alias'
    ? savedAliasTakenError(SAVED_CLIENT)
    : new AppError('Ya hay un cliente guardado con ese documento.', {
        code: 'CLIENT_ALREADY_EXISTS',
        details: { campo },
        suggestion: 'Editá el cliente que ya está con `arcli clientes editar`.',
      });
}

/**
 * Uno del exterior que ya está guardado (`findSameForeignClient`: el mismo país y el mismo ID impositivo o, si no lo
 * tienen los dos, el mismo nombre). `byTaxId`: se encontró por el ID impositivo (lo tienen los dos). No tiene documento, pero es el mismo caso que uno con el documento de otro: `campo` es `documento`
 * para no sumar un valor al contrato de `detalles.campo`.
 */
export function foreignClientAlreadyExistsError(
  byTaxId: boolean,
  /** Cómo nombrarlo en `arcli clientes editar` (`clientCommandRef`): sin alias, su id, que la lista no muestra. */
  ref: string,
): AppError {
  return new AppError(
    byTaxId
      ? 'Ya hay un cliente del exterior guardado con ese país y ese ID impositivo.'
      : 'Ya hay un cliente del exterior guardado con ese país y ese nombre.',
    {
      code: 'CLIENT_ALREADY_EXISTS',
      details: { campo: 'documento' satisfies ClientUniqueField },
      suggestion: `Editá el cliente que ya está con \`arcli clientes editar ${ref}\`.`,
    },
  );
}

/**
 * Otro ARCLI guardó un cambio del cliente entre que se leyó y se quiso guardar: no se pisa lo suyo. `agregar`: al
 * actualizar uno que ya estaba (`updateExistingClient`), después de compararlo.
 */
export function clientChangedError(when: 'agregar' | 'editar' = 'editar'): AppError {
  return when === 'agregar'
    ? new AppError('Otro ARCLI cambió este cliente mientras lo comparabas: no se actualizó.', {
        code: 'CLIENT_CHANGED',
        suggestion: 'Volvé a agregarlo para compararlo con lo que guardó el otro.',
      })
    : savedChangedError(SAVED_CLIENT);
}

/** Eliminar un cliente sin confirmar: no se tocó nada. */
export const clientDeleteConfirmationError = (): AppError => savedDeleteConfirmationError(SAVED_CLIENT);
