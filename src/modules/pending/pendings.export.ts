import { upperFirst } from '../../lib/text/title-case';
import type { ArcliEnvironment } from '../config/config.schemas';
import type { ExportJsonInput } from '../export/export.json-input';
import {
  amountCell,
  dateCell,
  documentCell,
  type ExportColumn,
  type ExportContent,
  listFile,
  textCell,
} from '../export-file/export-file';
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

const COLUMNS: ReadonlyArray<ExportColumn<StoredPending>> = [
  ['Estado', (pending) => textCell(statusOf(pending).estado)],
  ['Comprobante', (pending) => textCell(shortLabel(pending))],
  ['Documento', (pending) => documentCell(receiverDocument(pending))],
  ['Receptor', (pending) => textCell(receiverName(pending))],
  ['Moneda', ({ moneda }) => textCell(moneda)],
  ['Total', ({ totalCentavos }) => amountCell(totalCentavos)],
  ['Fecha', ({ fecha }) => dateCell(fecha)],
  ['Por qué no salió', (pending) => textCell(upperFirst(statusOf(pending).motivo))],
];

export const pendingsFile = (
  pendings: readonly StoredPending[],
  environment: ArcliEnvironment,
  notices: readonly string[],
): ExportContent =>
  listFile(
    'Pendientes',
    COLUMNS,
    () => pendings,
    () => serializePendings(pendings, environment, notices),
  );
