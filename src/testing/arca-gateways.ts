import { vi } from 'vitest';

import type { BillingGateway } from '../modules/billing/billing.types.internal';
import type { ExportGateway } from '../modules/export/export.gateway';
import type { SalesPointsCache } from '../modules/interactive/sales-points';
import type { SalesPoint } from '../modules/parameters/parameters';

const refuseToEmit = async (): Promise<never> => {
  throw new Error('Este test no emite: pasá la llamada que emite con `billingAnswer` o `exportAnswer`.');
};

/** Un gateway de A, B y C falso. El test que emite pasa su `createVoucher`. */
export function fakeBillingGateway(overrides: Partial<BillingGateway> = {}): BillingGateway {
  return {
    createVoucher: vi.fn(refuseToEmit),
    getNextVoucherNumber: vi.fn(async () => 42),
    getQuotation: vi.fn(async () => 1000),
    ...overrides,
  };
}

/** Lo mismo, para la E, con tablas chicas de WSFEX. El test que emite pasa su `authorize`. */
export function fakeExportGateway(overrides: Partial<ExportGateway> = {}): ExportGateway {
  return {
    authorize: vi.fn(refuseToEmit),
    checkPermit: vi.fn(async () => 'OK'),
    getActivities: vi.fn(async () => [{ id: 620100, name: 'SERVICIOS DE CONSULTORES EN INFORMATICA' }]),
    getCurrencies: vi.fn(async () => [{ code: 'DOL', name: 'Dólar Estadounidense' }]),
    getDestinationCountries: vi.fn(async () => [{ code: 212, name: 'ESTADOS UNIDOS' }]),
    getDestinationCountryCuits: vi.fn(async () => [
      { countryName: 'ESTADOS UNIDOS - Persona Jurídica', cuit: 55000002126 },
    ]),
    getIncoterms: vi.fn(async () => [{ code: 'FOB', name: 'Free on Board' }]),
    getLanguages: vi.fn(async () => [{ id: 1, name: 'Espanol' }]),
    getLastRequestId: vi.fn(async () => 7),
    getLastVoucherNumber: vi.fn(async () => 0),
    getQuotations: vi.fn(async () => []),
    getSalesPoints: vi.fn(async (): Promise<SalesPoint[]> => []),
    getUnits: vi.fn(async () => [{ id: 7, name: 'unidades' }]),
    getVoucher: vi.fn(async () => null),
    ...overrides,
  };
}

/**
 * Los puntos de venta del asistente (TUI-38) sin ninguno: el punto de venta se escribe, como antes de la lista. Para los
 * tests de un flujo que no miran la lista, y los que cuentan las llamadas a `getSalesPoints` de otra cosa (la
 * clasificacion del asociado de una nota).
 */
export const NO_SALES_POINTS: SalesPointsCache = { get: async () => ({ ok: true, points: [] }) };

/**
 * Los puntos de venta del asistente con uno solo de web service, el 3 de WSFE (`FEParamGetPtosVenta`), como el `arca`
 * falso de los tests de una factura de otro sistema: la lista de la pregunta y la clasificacion del asociado salen de
 * aca (TUI-38).
 */
export const WSFE_POINT_3: SalesPointsCache = {
  get: async (service) => ({
    ok: true,
    points: service === 'wsfe' ? [{ blocked: false, emissionType: 'CAE', number: 3 }] : [],
  }),
};
