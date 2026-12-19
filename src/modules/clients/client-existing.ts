import { isDeepStrictEqual } from 'node:util';

import type { ClientEditInput, ClientInput } from './client-input';
import type { ClientData } from './client-store';

/**
 * Agregar un cliente que ya está guardado (decidido el 19/12): en vez de cortar, se compara el guardado con lo nuevo y
 * se elige qué pasa. Acá, lo puro: qué datos se comparan, cuáles son distintos y lo que recibe `editClient` con los
 * elegidos. Buscar el guardado y actualizarlo es de `findExistingClient` y `updateExistingClient` (client-actions.ts).
 * Reglas propias de ARCLI.
 */

/**
 * Los datos que se comparan, en el orden en que se muestran. El documento no: es por donde se encontró (un CUIT y un
 * CUIL con el mismo número son la misma persona, y no se ofrece cambiar uno por el otro). El país tampoco cambia en
 * uno del exterior (es por donde se encontró), pero en uno con documento puede venir.
 */
const COMPARABLE_CLIENT_FIELDS = [
  'nombre',
  'nombreFantasia',
  'alias',
  'condicionIva',
  'domicilio',
  'telefono',
  'emails',
  'contacto',
  'pais',
  'cuitPais',
  'idImpositivo',
  'notas',
  'valoresPorDefecto',
] as const satisfies ReadonlyArray<keyof ClientData>;

export type ComparableClientField = (typeof COMPARABLE_CLIENT_FIELDS)[number];

/**
 * Un dato que el nuevo trae distinto del guardado: `guardado` no está si el guardado no lo tenía. Los valores, como se
 * guardan (`condicionIva` y `pais` son códigos de ARCA; `emails`, la lista como queda: los guardados y después los
 * nuevos; `valoresPorDefecto`, los guardados con los nuevos encima).
 */
export type ClientDifference = {
  readonly [K in ComparableClientField]: {
    readonly campo: K;
    readonly guardado?: NonNullable<ClientData[K]>;
    readonly nuevo: NonNullable<ClientData[K]>;
  };
}[ComparableClientField];

/** Un ID impositivo como se compara (`findSameForeignClient`): sin espacios ni guiones y en mayúsculas. */
const taxIdKey = (value: string) => value.replace(/[\s-]/g, '').toUpperCase();

function sameValue(field: ComparableClientField, saved: unknown, given: unknown): boolean {
  if (field === 'idImpositivo' && typeof saved === 'string' && typeof given === 'string') {
    return taxIdKey(saved) === taxIdKey(given);
  }

  return isDeepStrictEqual(saved, given);
}

/**
 * Lo que `nuevo` trae distinto de `saved`, en el orden de `COMPARABLE_CLIENT_FIELDS`. Lo que `nuevo` no trae no es una
 * diferencia: agregar no borra datos. El mismo ID impositivo escrito con espacios o en minúsculas no es distinto.
 */
export function clientDifferences(saved: ClientData, nuevo: ClientData): readonly ClientDifference[] {
  return COMPARABLE_CLIENT_FIELDS.flatMap((campo) => {
    const given = nuevo[campo];
    const current = saved[campo];

    if (given === undefined || sameValue(campo, current, given)) {
      return [];
    }

    return [{ campo, ...(current === undefined ? {} : { guardado: current }), nuevo: given } as ClientDifference];
  });
}

/**
 * Los emails como quedan al sumar los nuevos: los guardados y después los que no estaban (sin distinguir mayúsculas,
 * como la base). Sin emails nuevos, `undefined`: no hay nada que sumar.
 */
export function mergeClientEmails(
  saved: readonly string[] | undefined,
  given: readonly string[] | undefined,
): readonly string[] | undefined {
  if (given === undefined) {
    return undefined;
  }

  const merged = [...(saved ?? [])];

  for (const email of given) {
    if (!merged.some((current) => current.toLowerCase() === email.toLowerCase())) {
      merged.push(email);
    }
  }

  return merged;
}

/**
 * Lo que recibe `editClient` para pasar al guardado los datos elegidos: lo escrito de cada uno (`input`), salvo los
 * emails, que van como quedan (`mergeClientEmails`, para no borrar los guardados), y los valores habituales, que
 * `editClient` suma a los guardados.
 */
export function existingClientEditInput(input: ClientInput, chosen: readonly ClientDifference[]): ClientEditInput {
  const edit: Partial<Record<keyof ClientEditInput, unknown>> = {};

  for (const difference of chosen) {
    if (difference.campo === 'emails') {
      edit.emails = difference.nuevo;
    } else if (difference.campo === 'pais') {
      edit.paisDestino = input.paisDestino;
    } else if (difference.campo === 'valoresPorDefecto') {
      edit.habitual = input.habitual;
    } else {
      edit[difference.campo] = input[difference.campo];
    }
  }

  return edit as ClientEditInput;
}
