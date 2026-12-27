import { documentTypeLabel, ivaConditionLabel } from '../catalog/arca-codes';
import {
  dateCell,
  documentCell,
  documentNumber,
  type ExportColumn,
  type ExportContent,
  listFile,
  textCell,
} from '../export-file/export-file';

import type { StoredClient } from './client-store';
import { formatClientCountry, habitualTexts, serializeClientList } from './clients.presenter';

/* El archivo de `arcli clientes --exportar`. */

const COLUMNS: ReadonlyArray<ExportColumn<StoredClient>> = [
  ['Razón social', ({ nombre }) => textCell(nombre)],
  ['Nombre de fantasía', ({ nombreFantasia }) => textCell(nombreFantasia)],
  ['Alias', ({ alias }) => textCell(alias)],
  [
    'Tipo de documento',
    ({ tipoDocumento }) => textCell(tipoDocumento === undefined ? undefined : documentTypeLabel(tipoDocumento)),
  ],
  ['Documento', ({ numeroDocumento }) => documentCell(documentNumber(numeroDocumento))],
  [
    'Condición de IVA',
    ({ condicionIva }) => textCell(condicionIva === undefined ? undefined : ivaConditionLabel(condicionIva)),
  ],
  ['Domicilio', ({ domicilio }) => textCell(domicilio)],
  ['Emails', ({ emails }) => textCell(emails?.join(', '))],
  ['Teléfono', ({ telefono }) => textCell(telefono)],
  ['Contacto', ({ contacto }) => textCell(contacto)],
  ['Notas', ({ notas }) => textCell(notas)],
  ['País', (client) => textCell(formatClientCountry(client, String))],
  ['CUIT del país', ({ cuitPais }) => documentCell(cuitPais)],
  ['ID impositivo', ({ idImpositivo }) => documentCell(idImpositivo)],
  ['Valores habituales', (client) => textCell(habitualTexts(client).join(', '))],
  ['Último uso', ({ lastUsedAt }) => dateCell(lastUsedAt)],
];

export const clientsFile = (clients: readonly StoredClient[]): ExportContent =>
  listFile(
    'Clientes',
    COLUMNS,
    () => clients,
    () => serializeClientList(clients),
  );
