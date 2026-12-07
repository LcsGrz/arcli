import { onceUntilFailure } from '../../lib/concurrency/once';
import { ArcaDeadlineError } from '../../lib/errors/deadline-error';

import type { ExportGateway } from './export.gateway';

/**
 * Una tabla que ARCA no contesto en su plazo (30 s) no se vuelve a esperar con este gateway: la pregunta y la vista
 * previa del mismo comprobante reciben el mismo error. Los demas errores no se guardan, porque son rapidos y al volver a
 * la pregunta conviene reintentar. El login vencido (WSAA) tampoco: no es de la tabla.
 */
function timedOut(error: unknown): boolean {
  return error instanceof ArcaDeadlineError && error.service === 'ARCA';
}

const once = <T>(query: () => Promise<T>) => onceUntilFailure(query, timedOut);

/**
 * El gateway con las tablas de WSFEX en memoria, para una corrida o un comprobante. Solo las tablas (con los puntos de
 * venta): la cotizacion, los numeros, los comprobantes y los permisos se consultan siempre, y `authorize` pasa tal cual.
 * Una respuesta se recuerda; un error, solo si es un plazo vencido (`timedOut`).
 */
export function cacheExportTables(gateway: ExportGateway): ExportGateway {
  return {
    authorize: (payload) => gateway.authorize(payload),
    checkPermit: (permit, destinationCountry) => gateway.checkPermit(permit, destinationCountry),
    getActivities: once(() => gateway.getActivities()),
    getCurrencies: once(() => gateway.getCurrencies()),
    getDestinationCountries: once(() => gateway.getDestinationCountries()),
    getDestinationCountryCuits: once(() => gateway.getDestinationCountryCuits()),
    getIncoterms: once(() => gateway.getIncoterms()),
    getLanguages: once(() => gateway.getLanguages()),
    getLastRequestId: () => gateway.getLastRequestId(),
    getLastVoucherNumber: (arcaType, pointOfSale, purpose) =>
      gateway.getLastVoucherNumber(arcaType, pointOfSale, purpose),
    getQuotations: (arcaDate) => gateway.getQuotations(arcaDate),
    getSalesPoints: once(() => gateway.getSalesPoints()),
    getUnits: once(() => gateway.getUnits()),
    getVoucher: (query) => gateway.getVoucher(query),
  };
}
