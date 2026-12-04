import type { ExportCountry } from '../export/export.types';

import { type ClientCountries, resolveClientCountry } from './client-input';
import type { ClientData } from './client-store';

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
