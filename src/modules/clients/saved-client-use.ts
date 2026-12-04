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
