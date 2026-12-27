import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { csvAmount, type CsvColumn, csvText, type ExportContent, toCsv } from '../export-file/export-file';
import { toCents } from '../vouchers/voucher-record.values';

import type { StoredItem } from './item-store';
import { serializeItemList } from './items.presenter';

/* El archivo de `arcli items --exportar`. */

const COLUMNS: ReadonlyArray<CsvColumn<StoredItem>> = [
  ['Descripción', ({ descripcion }) => csvText(descripcion)],
  ['Precio', ({ precio }) => csvAmount(toCents(precio))],
  ['Moneda', ({ moneda }) => moneda],
  ['Unidad', ({ unidad }) => csvText(unidad)],
  ['Alias', ({ alias }) => csvText(alias)],
  ['Código', ({ codigo }) => csvText(codigo)],
  ['Último uso', ({ lastUsedAt }) => (lastUsedAt === undefined ? '' : formatArgentineDate(lastUsedAt))],
];

export const itemsFile = (items: readonly StoredItem[]): ExportContent => ({
  csv: () => toCsv(COLUMNS, items),
  json: () => serializeItemList(items),
});
