import { formatCuit } from '../../lib/identity/format-cuit';
import { withPlainSigns } from '../../lib/text/plain-signs';
import { normalizeSearchText } from '../../lib/text/search';
import type { ExportCountry } from '../catalog/export-country';

import { type ClientCountries, resolveClientCountry } from './client-input';
import type { ClientChanges, ClientData } from './client-store';
import { isForeignClient } from './saved-client';

/**
 * El nombre del país de un cliente del exterior (tanda de UI de la 2.7, decidido el 4/12). La columna `pais` guarda
 * solo el código de ARCA; el nombre, cuando se conoce (al agregar o editar con `--pais-destino` por nombre, que
 * consulta la tabla de ARCA), va en `extras` con el código al que corresponde. Cargado por código, sin red, no hay
 * nombre: se ve el código.
 */

/** La clave de `extras`: `{ "arcli.pais": { "codigo": 212, "nombre": "ESTADOS UNIDOS" } }`. */
const COUNTRY_EXTRA = 'arcli.pais';

/** Un país de la tabla de ARCA: el código y el nombre como lo informa ARCA. */
export interface NamedClientCountry {
  readonly code: number;
  readonly name?: string;
}

/**
 * El código de un país escrito por nombre (`resolveClientCountry`, con sus reglas) y su nombre en la tabla de ARCA,
 * que se pide una sola vez.
 */
export async function resolveNamedClientCountry(
  name: string,
  countries?: ClientCountries,
): Promise<NamedClientCountry> {
  let table: readonly ExportCountry[] = [];
  const remembered: ClientCountries | undefined =
    countries &&
    (async () => {
      table = await countries();

      return table;
    });
  const code = await resolveClientCountry(name, remembered);
  const found = table.find((country) => country.code === code)?.name.trim();

  return found ? { code, name: found } : { code };
}

/** Los `extras` con el nombre del país, sin tocar las otras claves. Sin nombre, como estaban. */
export function extrasWithCountry(
  extras: ClientData['extras'],
  country: NamedClientCountry,
): ClientData['extras'] | undefined {
  if (country.name === undefined) {
    return extras;
  }

  return { ...extras, [COUNTRY_EXTRA]: { codigo: country.code, nombre: country.name } };
}

/**
 * El nombre del país del cliente, como lo informa ARCA (`ESTADOS UNIDOS`), si se guardó para su código actual: si
 * después se cambió el país por código, el nombre viejo no vale.
 */
export function clientCountryName(client: Pick<ClientData, 'extras' | 'pais'>): string | undefined {
  const stored = client.extras?.[COUNTRY_EXTRA];

  if (client.pais === undefined || typeof stored !== 'object' || stored === null) {
    return undefined;
  }

  const { codigo, nombre } = stored as { readonly codigo?: unknown; readonly nombre?: unknown };

  return codigo === client.pais && typeof nombre === 'string' && nombre.trim() !== '' ? nombre.trim() : undefined;
}

/**
 * Lo que identifica a un receptor del exterior. El país va por código (`pais`) o, antes de resolverlo con la tabla de
 * ARCA, por el nombre escrito (`paisNombre`): sin ninguno de los dos, no se sabe qué país es.
 */
export type ForeignReceiver = Pick<ClientData, 'cuitPais' | 'domicilio' | 'idImpositivo' | 'nombre' | 'pais'> & {
  readonly paisNombre?: string;
};

/** Un ID impositivo como se compara: sin espacios ni guiones (tampoco los tipográficos) y en mayúsculas. */
export const taxIdKey = (value: string) => withPlainSigns(value).replace(/[\s-]/g, '').toUpperCase();

/** Un texto como se compara: sin tildes ni mayúsculas, sin espacios de más y con los signos como van a ARCA en la E. */
const textKey = (value: string) => normalizeSearchText(withPlainSigns(value)).trim().replace(/\s+/g, ' ');

/**
 * Si el cliente es del país del receptor: por código o, con el país escrito por nombre, por el nombre que ARCA dio a su
 * país (`clientCountryName`, en `extras`). Sin país del receptor, o un cliente sin nombre de país guardado frente a uno
 * escrito por nombre, no se sabe: no es el mismo país.
 */
function sameCountry(client: ClientData, receiver: ForeignReceiver): boolean {
  if (receiver.pais !== undefined) {
    return client.pais === receiver.pais;
  }

  const written = receiver.paisNombre?.trim();
  const saved = clientCountryName(client);

  return written !== undefined && written !== '' && saved !== undefined && textKey(saved) === textKey(written);
}

/** Un dato que tiene uno solo de los dos, o ninguno, no los distingue; si los dos lo tienen, tiene que coincidir. */
function bothOrEither(
  saved: string | undefined,
  given: string | undefined,
  same: (saved: string, given: string) => boolean,
): boolean {
  return saved === undefined || given === undefined || same(saved, given);
}

/**
 * El cliente del exterior ya guardado que es este receptor (CLIENTES-1 PR 5, decidido el 5/12; uno local se reconoce
 * por su documento). Uno del exterior (`isForeignClient`) del mismo país (`sameCountry`) es el mismo:
 *
 * - con el mismo ID impositivo, sin espacios ni guiones y en mayúsculas (con ID impositivo en los dos, manda: otro ID
 *   es otro cliente, aunque tenga el mismo nombre);
 * - si no lo tienen los dos, con el mismo nombre (sin tildes ni mayúsculas), y el mismo CUIT del país y el mismo
 *   domicilio si los dos tienen (otro CUIT del país u otro domicilio puede ser otra empresa con el mismo nombre).
 *
 * Da lo mismo en los dos sentidos: el guardado sin CUIT del país (o sin ID impositivo) es el mismo que el receptor con
 * él, y al revés (decidido el 17/12 para el CUIT del país y el 20/12 para el ID impositivo; antes guardar con
 * `--cuit-pais` o `--id-impositivo` duplicaba al guardado sin él). Si varios sirven, el que coincide en más datos.
 * Regla propia de ARCLI.
 */
export function findSameForeignClient<C extends ClientData>(
  clients: readonly C[],
  receiver: ForeignReceiver,
): C | undefined {
  const candidates = clients.filter((client) => isForeignClient(client) && sameCountry(client, receiver));
  const taxId = receiver.idImpositivo?.trim() || undefined;
  const byTaxId =
    taxId === undefined
      ? undefined
      : candidates.find(
          (client) => client.idImpositivo !== undefined && taxIdKey(client.idImpositivo) === taxIdKey(taxId),
        );

  if (byTaxId) {
    return byTaxId;
  }

  const name = receiver.nombre === undefined ? '' : textKey(receiver.nombre);

  if (name === '') {
    return undefined;
  }

  const sameCuit = (saved: string, given: string) => saved === given;
  const sameAddress = (saved: string, given: string) => textKey(saved) === textKey(given);
  const matches = candidates.filter(
    (client) =>
      // Con ID impositivo en los dos, ya decidió arriba: acá, solo si lo tiene uno solo o ninguno.
      (taxId === undefined || !client.idImpositivo?.trim()) &&
      client.nombre !== undefined &&
      textKey(client.nombre) === name &&
      bothOrEither(client.cuitPais, receiver.cuitPais, sameCuit) &&
      bothOrEither(client.domicilio, receiver.domicilio, sameAddress),
  );
  // Con el duplicado que dejaba la regla vieja (uno sin CUIT del país y otro con él), gana el que coincide en lo que
  // tiene: primero el mismo CUIT del país, después el mismo domicilio; entre iguales, el orden recibido (último uso).
  const score = (client: C) =>
    (bothHave(client.cuitPais, receiver.cuitPais) ? 2 : 0) + (bothHave(client.domicilio, receiver.domicilio) ? 1 : 0);

  return matches.reduce<C | undefined>(
    (best, client) => (best && score(best) >= score(client) ? best : client),
    undefined,
  );
}

/** Si los dos tienen el dato (entre los que ya coinciden, es que es el mismo). */
function bothHave(saved: string | undefined, given: string | undefined): boolean {
  return saved !== undefined && given !== undefined;
}

/**
 * Al cambiar el país de un cliente del exterior sin pasar el CUIT del país nuevo, se borra el del anterior (decidido el
 * 17/12): el CUIT del país es de cada país (la tabla de ARCA, `FEXGetPARAM_DST_CUIT`), así que el viejo con el país
 * nuevo estaría mal en la próxima E. Lo mismo hace la E con `--pais-destino` frente al archivo o al cliente guardado
 * (`discardExportOverridden`, `resolveExportReceiver`). El ID impositivo es del cliente: no cambia. Con el aviso
 * de lo que se borró; sin cambio de país, los cambios como estaban.
 */
export function dropOldCountryCuit(
  client: Pick<ClientData, 'cuitPais' | 'pais'>,
  changes: ClientChanges,
): { readonly changes: ClientChanges; readonly warning?: string } {
  if (
    changes.pais === undefined ||
    changes.pais === client.pais ||
    client.cuitPais === undefined ||
    changes.cuitPais !== undefined
  ) {
    return { changes };
  }

  return {
    changes: { ...changes, cuitPais: null },
    warning: `Se borró el CUIT del país ${formatCuit(client.cuitPais)}: era del país anterior.`,
  };
}
