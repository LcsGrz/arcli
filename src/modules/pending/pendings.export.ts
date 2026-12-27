import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { upperFirst } from '../../lib/text/title-case';
import type { ArcliEnvironment } from '../config/config.schemas';
import type { ExportJsonInput } from '../export/export.json-input';
import { csvAmount, type CsvColumn, csvDocument, csvText, type ExportContent, toCsv } from '../export-file/export-file';
import { documentOf } from '../period-vouchers/period-vouchers.export';

import type { StoredPending } from './pending-store';
import { serializePendings, shortLabel, statusOf } from './pendings.presenter';

/* El archivo de `arcli pendientes --exportar`. */

/** El documento del receptor, como en `arcli comprobantes`: de lo que se mandó o, sin enviar, de lo que se cargó. */
function receiverDocument({
  entrada,
  receptor,
  servicio,
  solicitud,
  tipo,
}: StoredPending): number | string | undefined {
  if (servicio === 'wsfe') {
    return documentOf({ receptorNumeroDocumento: receptor, tipo });
  }

  const sent = solicitud && !('CbteTipo' in solicitud) ? solicitud : undefined;
  const { cuitPais, idImpositivo } = (entrada ?? {}) as ExportJsonInput;
  const countryCuit = sent?.Cuit_pais_cliente ?? cuitPais;

  return documentOf({
    receptorCuitPais: countryCuit === undefined ? undefined : String(countryCuit),
    receptorIdImpositivo: (sent?.Id_impositivo ?? idImpositivo) || undefined,
    tipo,
  });
}

/** El nombre: en A, B y C, el que se cargó, porque a ARCA solo va el documento; en la E, el que se manda. */
const receiverName = ({ contexto, receptor, servicio }: StoredPending) =>
  contexto?.receptorNombre ?? (servicio === 'wsfex' ? receptor : undefined);

const COLUMNS: ReadonlyArray<CsvColumn<StoredPending>> = [
  ['Estado', (pending) => statusOf(pending).estado],
  ['Comprobante', shortLabel],
  ['Documento', (pending) => csvDocument(receiverDocument(pending))],
  ['Receptor', (pending) => csvText(receiverName(pending))],
  ['Moneda', ({ moneda }) => moneda ?? ''],
  ['Total', ({ totalCentavos }) => csvAmount(totalCentavos)],
  ['Fecha', ({ fecha }) => (fecha === undefined ? '' : formatArgentineDate(fecha))],
  ['Por qué no salió', (pending) => csvText(upperFirst(statusOf(pending).motivo))],
];

export const pendingsFile = (
  pendings: readonly StoredPending[],
  environment: ArcliEnvironment,
  notices: readonly string[],
): ExportContent => ({
  csv: () => toCsv(COLUMNS, pendings),
  json: () => serializePendings(pendings, environment, notices),
});
