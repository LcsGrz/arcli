import { isForeignCurrency } from '../billing/billing.currency';
import { getExportVoucherKindByArcaType, isExportNote } from '../catalog/export-kinds';
import { resolveExportType } from '../export/export.catalogs';
import { exportRateOfTheDay } from '../export/export.currency';

import type { StoredPending } from './pending-store';

/* Con qué cotización sale un programado en moneda extranjera: la escrita, o la oficial de ARCA del día en que sale. */

export type RatedPending = Pick<StoredPending, 'entrada' | 'moneda' | 'servicio' | 'tipo'>;

const isExportNoteType = (tipo: number): boolean => {
  const kind = getExportVoucherKindByArcaType(tipo);

  return kind !== undefined && isExportNote(kind);
};

/** La escrita, donde ARCA solo acepta la suya: la guardaron versiones anteriores, y no se usa. */
export function unusedRateOf({ entrada = {}, moneda = '', servicio, tipo }: RatedPending): number | undefined {
  return servicio === 'wsfex' &&
    exportRateOfTheDay({
      currencyCode: moneda,
      exportType: resolveExportType('tipoExpo' in entrada ? entrada.tipoExpo : undefined),
      isNote: isExportNoteType(tipo),
    })
    ? entrada.cotizacionMoneda
    : undefined;
}

/** Si va la oficial de ese día. Una nota E sin escribirla lleva la de su asociado, que no cambia. */
export const takesOfficialRate = (pending: RatedPending): boolean =>
  isForeignCurrency({ currencyCode: pending.moneda }) &&
  (pending.entrada?.cotizacionMoneda === undefined || unusedRateOf(pending) !== undefined) &&
  !(pending.servicio === 'wsfex' && isExportNoteType(pending.tipo));
