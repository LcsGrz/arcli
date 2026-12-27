import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { formatCuit } from '../../lib/identity/format-cuit';
import { documentTypeLabel, ivaConditionLabel } from '../catalog/arca-codes';
import { formatDocumentNumber } from '../catalog/labels';
import { type CsvColumn, csvText, type ExportContent, toCsv } from '../export-file/export-file';

import type { StoredClient } from './client-store';
import { formatClientCountry, habitualTexts, serializeClientList } from './clients.presenter';

/* El archivo de `arcli clientes --exportar`. */

const COLUMNS: ReadonlyArray<CsvColumn<StoredClient>> = [
  ['Razón social', ({ nombre }) => csvText(nombre)],
  ['Nombre de fantasía', ({ nombreFantasia }) => csvText(nombreFantasia)],
  ['Alias', ({ alias }) => csvText(alias)],
  ['Tipo de documento', ({ tipoDocumento }) => (tipoDocumento === undefined ? '' : documentTypeLabel(tipoDocumento))],
  ['Documento', ({ numeroDocumento, tipoDocumento }) => formatDocumentNumber(tipoDocumento, numeroDocumento) ?? ''],
  ['Condición de IVA', ({ condicionIva }) => (condicionIva === undefined ? '' : ivaConditionLabel(condicionIva))],
  ['Domicilio', ({ domicilio }) => csvText(domicilio)],
  ['Emails', ({ emails }) => csvText(emails?.join(', '))],
  ['Teléfono', ({ telefono }) => csvText(telefono)],
  ['Contacto', ({ contacto }) => csvText(contacto)],
  ['Notas', ({ notas }) => csvText(notas)],
  ['País', (client) => csvText(formatClientCountry(client, String))],
  ['CUIT del país', ({ cuitPais }) => (cuitPais === undefined ? '' : formatCuit(cuitPais))],
  ['ID impositivo', ({ idImpositivo }) => csvText(idImpositivo)],
  ['Valores habituales', (client) => csvText(habitualTexts(client).join(', '))],
  ['Último uso', ({ lastUsedAt }) => (lastUsedAt === undefined ? '' : formatArgentineDate(lastUsedAt))],
];

export const clientsFile = (clients: readonly StoredClient[]): ExportContent => ({
  csv: () => toCsv(COLUMNS, clients),
  json: () => serializeClientList(clients),
});
