import { clientCountryName, extrasWithCountry, type NamedClientCountry } from './client-country';
import type { ClientStore } from './client-store';
import type { SavedClientLink } from './saved-client';

/**
 * Anotar el último uso de un cliente guardado al facturarle (CLIENTES-1 PR 3): después del CAE, aunque no se haya
 * podido guardar el comprobante; no si ARCA lo rechazó (sin CAE). Nunca tira: devuelve el error para que quien emite lo
 * avise sin cambiar la emisión. Sin base, sin cliente o sin CAE, no hace nada.
 */
export async function markSavedClientUse(
  clients: Pick<ClientStore, 'touch'> | undefined,
  link: SavedClientLink | undefined,
  cae: string | null | undefined,
): Promise<unknown> {
  if (!clients || !link || !cae) {
    return undefined;
  }

  try {
    await clients.touch(link.id);

    return undefined;
  } catch (error) {
    return error ?? new Error('No se pudo anotar el último uso.');
  }
}

/**
 * Al emitir una E a un cliente guardado del exterior, el nombre de su país como lo trajo la tabla de ARCA (la E siempre
 * la consulta), para que la ficha diga "Estados Unidos (212)" aunque se haya cargado por código (en `extras`, como
 * `clientes agregar` por nombre). Solo con CAE, si el destino es el país del cliente y el nombre todavía no estaba.
 * Como `markSavedClientUse`: nunca tira, devuelve el error para avisarlo sin cambiar la emisión.
 */
export async function rememberSavedClientCountry(
  clients: Partial<Pick<ClientStore, 'findById' | 'update'>> | undefined,
  link: SavedClientLink | undefined,
  cae: string | null | undefined,
  country: NamedClientCountry,
): Promise<unknown> {
  const name = country.name?.trim();

  if (!clients?.findById || !clients.update || !link || !cae || !name) {
    return undefined;
  }

  try {
    const client = await clients.findById(link.id);

    if (!client || client.pais !== country.code || clientCountryName(client) === name) {
      return undefined;
    }

    await clients.update(
      client.id,
      { extras: extrasWithCountry(client.extras, { code: country.code, name }) },
      { expectedUpdatedAt: client.updatedAt },
    );

    return undefined;
  } catch (error) {
    return error ?? new Error('No se pudo guardar el nombre del país.');
  }
}
