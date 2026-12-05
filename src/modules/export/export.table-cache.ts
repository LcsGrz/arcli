import { onceUntilFailure as once } from '../../lib/concurrency/once';

import type { ExportGateway } from './export.gateway';

/**
 * El gateway con las tablas de WSFEX en memoria, para una corrida o un comprobante. Solo las tablas (con los puntos de
 * venta): la cotizacion, los numeros, los comprobantes y los permisos se consultan siempre, y `authorize` pasa tal cual.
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
