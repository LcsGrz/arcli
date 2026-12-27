import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { upperFirst } from '../../lib/text/title-case';
import type { ArcliEnvironment } from '../config/config.schemas';
import { csvAmount, type CsvColumn, csvText, type ExportContent, toCsv } from '../export-file/export-file';

import type { StoredPending } from './pending-store';
import { receiverLabel, serializePendings, shortLabel, statusText } from './pendings.presenter';

/* El archivo de `arcli pendientes --exportar`. */

/** `Sin enviar: ARCA no contestó…`, en dos columnas: el estado y por qué. */
function statusParts(pending: StoredPending): { readonly reason: string; readonly state: string } {
  const [state = '', ...reason] = statusText(pending).split(': ');

  return { reason: upperFirst(reason.join(': ')), state };
}

const COLUMNS: ReadonlyArray<CsvColumn<StoredPending>> = [
  ['Estado', (pending) => statusParts(pending).state],
  ['Comprobante', shortLabel],
  ['Receptor', (pending) => csvText(receiverLabel(pending))],
  ['Moneda', ({ moneda }) => moneda ?? ''],
  ['Total', ({ totalCentavos }) => csvAmount(totalCentavos)],
  ['Fecha', ({ fecha }) => (fecha === undefined ? '' : formatArgentineDate(fecha))],
  ['Por qué no salió', (pending) => csvText(statusParts(pending).reason)],
];

export const pendingsFile = (
  pendings: readonly StoredPending[],
  environment: ArcliEnvironment,
  notices: readonly string[],
): ExportContent => ({
  csv: () => toCsv(COLUMNS, pendings),
  json: () => serializePendings(pendings, environment, notices),
});
