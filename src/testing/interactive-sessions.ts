import { vi } from 'vitest';

import type { CliArcaRuntime } from '../cli/arca-runtime';
import type { InteractiveSession } from '../cli/interactive/session';
import { BillingService } from '../modules/billing/billing.service';
import { arcliConfigSchema } from '../modules/config/config.schemas';
import type { IssuedVoucher } from '../modules/vouchers/voucher-history';
import { systemClock } from '../services/time/system-clock';

import { fakeBillingGateway, NO_SALES_POINTS } from './arca-gateways';

/** La sesión del asistente para la E: punto de venta 4 en la config, y en la sesión solo si se pasa `pointOfSale`. */
export function createExportSession(pointOfSale?: number): InteractiveSession {
  return {
    arca: {} as never,
    billingGateway: fakeBillingGateway(),
    historyGateway: { getLastNumber: vi.fn(), getVoucher: vi.fn() },
    runtime: {
      config: arcliConfigSchema.parse({ cuit: '20111111112', puntoVentaPorDefecto: 4 }),
      cuit: 20111111112,
      environment: 'testing',
      pointOfSale,
    } as unknown as CliArcaRuntime,
    salesPoints: NO_SALES_POINTS,
    service: {} as never,
  };
}

/**
 * La sesión para A, B y C con lo ya emitido (`vouchers`) y la cotización de ARCA (`officialRate`), sin padrón ni consulta
 * de FCE. Devuelve también el gateway, para mirar qué se le pidió.
 */
export function createBillingSession(vouchers: readonly IssuedVoucher[] = [], officialRate = 1000) {
  const billingGateway = {
    createVoucher: vi.fn(),
    getNextVoucherNumber: vi.fn(async () => 15),
    getQuotation: vi.fn(async () => officialRate),
  };
  const session: InteractiveSession = {
    arca: {} as never,
    billingGateway,
    historyGateway: {
      getLastNumber: async () => vouchers.reduce((max, voucher) => Math.max(max, voucher.number), 0),
      getVoucher: async (number) => vouchers.find((voucher) => voucher.number === number),
    },
    runtime: {
      certificateNotices: [],
      config: arcliConfigSchema.parse({
        consultarPadron: false,
        cuit: '20333333334',
        pdf: 'nunca',
        puntoVentaPorDefecto: 3,
        verificarFce: false,
      }),
      context: { cuit: 20333333334 },
      cuit: 20333333334,
      environment: 'testing',
      outputJson: false,
      outputRaw: false,
      pointOfSale: 3,
    } as unknown as CliArcaRuntime,
    salesPoints: NO_SALES_POINTS,
    service: new BillingService({ clock: systemClock }),
  };

  return { billingGateway, session };
}
