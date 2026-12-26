import type { StoredItem } from '../../modules/items/item-store';
import { formatItemPrice } from '../../modules/items/items.presenter';
import { padEndVisible, truncateVisible, uiSymbol, visibleWidth } from '../../ui';

import type { FilterListRow } from './filter-list';
/*
 * Las filas de los ítems guardados en las listas del asistente: `remera  Remera lisa · $ 15.000`. Se busca como
 * `arcli items <texto>`: descripción, alias y código, sin tildes.
 */

/** Lo que ocupan el puntero de la lista y la casilla de la selección múltiple. */
const ROW_MARGIN = 6;
/** Sin ancho conocido (un pipe, los tests). */
const DEFAULT_COLUMNS = 80;
/** Debajo de este ancho la descripción no se recorta más. */
const MIN_NAME_WIDTH = 16;

/** Las filas, en el orden recibido (los más usados arriba), con el alias en su columna y la descripción recortada. */
export function savedItemRows(items: readonly StoredItem[]): Array<FilterListRow<StoredItem>> {
  const aliasWidth = Math.max(0, ...items.map((item) => visibleWidth(item.alias ?? '')));
  const separator = ` ${uiSymbol('separator')} `;

  return items.map((item) => {
    const alias = aliasWidth === 0 ? '' : `${padEndVisible(item.alias ?? '', aliasWidth)}  `;
    const price = formatItemPrice(item);
    const room =
      (process.stdout.columns || DEFAULT_COLUMNS) - ROW_MARGIN - visibleWidth(`${alias}${separator}${price}`);
    const name = truncateVisible(item.descripcion, Math.max(MIN_NAME_WIDTH, room), uiSymbol('ellipsis'));

    return {
      // La descripción entera, por si se recortó; el alias, para que escribirlo entero sea esa fila.
      keywords: [item.alias, item.codigo, item.descripcion].filter((word) => word !== undefined).join(' '),
      label: `${alias}${name}${separator}${price}`,
      short: item.descripcion,
      value: item,
    };
  });
}

/** Debajo de la lista de ítems. */
export const SAVED_ITEMS_HELP = 'Escribí parte de la descripción, el alias o el código.';
