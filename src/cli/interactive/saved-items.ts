import type { ArcliConfig } from '../../modules/config/config.schemas';
import { addItem, type ItemInput } from '../../modules/items/item-actions';
import type { ItemStore, StoredItem } from '../../modules/items/item-store';
import type { VoucherItemInput } from '../../modules/vouchers/voucher-item';
import { type LocalSaved, openLocalItems } from '../local-clients';
import { writeLocalDataNotices } from '../local-records';

import { withReadableBase } from './saved-clients';

/*
 * Los ítems guardados al cargar un comprobante en el asistente: elegir uno y guardar uno escrito. La base se abre recién
 * al listar (sin base no se crea nada) y, si no se puede leer, se avisa una vez y los ítems se cargan a mano.
 */

export interface AssistantItems {
  /** Los vigentes, los más usados arriba; si la base no se puede leer, ninguno. */
  readonly list: () => Promise<readonly StoredItem[]>;
  /** Guarda uno, como `arcli items agregar`. */
  readonly add: (input: ItemInput) => Promise<StoredItem>;
}

/** Los de un flujo: uno por flujo, así la lista se lee una vez. Sin CUIT en la config no hay base: `undefined`. */
export function assistantItems(config: Pick<ArcliConfig, 'copias' | 'cuit'>): AssistantItems | undefined {
  if (!config.cuit) {
    return undefined;
  }

  let opened: LocalSaved<ItemStore> | undefined;
  let listed: Promise<readonly StoredItem[]> | undefined;
  const open = () => (opened ??= openLocalItems(config));

  return {
    add: async (input) => {
      const item = await addItem(open().store, input);

      listed = undefined;
      writeLocalDataNotices((opened?.takeBackupWarnings() ?? []).map((text) => ({ text })));

      return item;
    },
    list: () =>
      (listed ??= withReadableBase(() => open().store.list(), {
        base: 'clientes e ítems',
        otherwise: [],
        then: 'los ítems se cargan a mano',
      })),
  };
}

/** La base donde anotar el último uso después del CAE, solo si el comprobante lleva algún ítem guardado. */
export function itemsUseStore(
  config: Pick<ArcliConfig, 'copias' | 'cuit'>,
  items: ReadonlyArray<Pick<VoucherItemInput, 'savedItem'>> | undefined,
): LocalSaved<ItemStore> | undefined {
  return items?.some(({ savedItem }) => savedItem) ? openLocalItems(config) : undefined;
}
