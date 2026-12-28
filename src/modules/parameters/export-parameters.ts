import { exportDestinationCountryChoices } from '../catalog/export-country';
import type { ExportParameterTable } from '../catalog/export-tables';
import type { ExportGateway } from '../export/export.gateway';
import { acceptedExportUnits } from '../export/export.items';
import type { ExportTypeEntry } from '../export/export.types';

import { filterCurrentEntries, type ParameterEntry } from './parameters';

/** Las tablas de WSFEX que muestra `arcli parametros`: las que ya leen la vista previa y el asistente, y los tipos. */
export interface ExportTablesGateway extends Pick<
  ExportGateway,
  'getActivities' | 'getDestinationCountries' | 'getIncoterms' | 'getLanguages' | 'getUnits'
> {
  getExportTypes(): Promise<readonly ExportTypeEntry[]>;
}

/** Una fila de WSFEX: el codigo sale en `code` o en `id`, segun la tabla. */
type ExportTableRow = { readonly name: string; readonly validTo?: string } & (
  { readonly code: number | string } | { readonly id: number }
);

function toEntry(row: ExportTableRow): ParameterEntry {
  return { description: row.name, id: String('code' in row ? row.code : row.id), validTo: row.validTo };
}

/** Una tabla de WSFEX, lo vigente a `today` (yyyymmdd). Los paises y las unidades, sin los que ARCLI no acepta. */
export async function readExportParameterTable(
  table: ExportParameterTable,
  gateway: ExportTablesGateway,
  today: string,
): Promise<ParameterEntry[]> {
  const sources: Record<ExportParameterTable, () => Promise<readonly ExportTableRow[]>> = {
    actividades: () => gateway.getActivities(),
    idiomas: () => gateway.getLanguages(),
    incoterms: () => gateway.getIncoterms(),
    paises: async () => exportDestinationCountryChoices(await gateway.getDestinationCountries()),
    'tipos-exportacion': () => gateway.getExportTypes(),
    unidades: async () => acceptedExportUnits(await gateway.getUnits()),
  };

  return filterCurrentEntries((await sources[table]()).map(toEntry), today);
}
