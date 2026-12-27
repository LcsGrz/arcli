import {
  amountCell,
  dateCell,
  type ExportColumn,
  type ExportContent,
  listFile,
  textCell,
} from '../export-file/export-file';
import { toCents } from '../vouchers/voucher-record.values';

import type { StoredItem } from './item-store';
import { serializeItemList } from './items.presenter';

/* El archivo de `arcli items --exportar`. */

const COLUMNS: ReadonlyArray<ExportColumn<StoredItem>> = [
  ['Descripción', ({ descripcion }) => textCell(descripcion)],
  ['Precio', ({ precio }) => amountCell(toCents(precio))],
  ['Moneda', ({ moneda }) => textCell(moneda)],
  ['Unidad', ({ unidad }) => textCell(unidad)],
  ['Alias', ({ alias }) => textCell(alias)],
  ['Código', ({ codigo }) => textCell(codigo)],
  ['Último uso', ({ lastUsedAt }) => dateCell(lastUsedAt)],
];

export const itemsFile = (items: readonly StoredItem[]): ExportContent =>
  listFile(
    'Ítems',
    COLUMNS,
    () => items,
    () => serializeItemList(items),
  );
