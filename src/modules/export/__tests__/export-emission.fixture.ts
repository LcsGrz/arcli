import { vi } from 'vitest';

import { exportAnswer } from '../../../testing/arca-answers';
import { fakeExportGateway } from '../../../testing/arca-gateways';
import { EXPORT_CREDIT_NOTE_KIND, EXPORT_DEBIT_NOTE_KIND, EXPORT_VOUCHER_KIND } from '../../catalog/export-kinds';
import { arcliConfigSchema } from '../../config/config.schemas';
import type { VoucherRecordStore } from '../../vouchers/voucher-record-store';
import { emitExport, type EmitExportOptions, previewExport } from '../export.emission';
import type { ExportGateway, ExportPreviewGateway } from '../export.gateway';
import type { ExportIssuedVoucher, ExportVoucherInput } from '../export.types';

/** Lo común de los tests de `emitExport`: una Factura E y sus notas, con un ARCA falso. */

type Answer = 'A' | 'incierta' | 'R';

export const clock = { now: () => new Date('2026-11-18T15:00:00.000Z') };
export const runtime = {
  config: arcliConfigSchema.parse({ cuit: '20111111112', puntoVentaPorDefecto: 3 }),
  cuit: 20111111112,
  environment: 'testing' as const,
};

export const INVOICE: ExportVoucherInput = {
  amount: 1500,
  clientAddress: '123 Main St',
  clientName: 'ACME LLC',
  currencyCode: 'PES',
  destinationCountry: '212',
  emit: true,
  voucherKind: EXPORT_VOUCHER_KIND,
};

/** La factura que contesta ARCA: la asociada de las notas. */
const ISSUED: ExportIssuedVoucher = {
  activities: [],
  arcaType: 19,
  clientAddress: '123 Main St',
  clientCountryCuit: 55000002126,
  clientName: 'ACME LLC',
  currencyCode: 'PES',
  date: '20261030',
  destinationCountry: 212,
  exchangeRate: 1,
  exportType: 2,
  language: 1,
  number: 1,
  pointOfSale: 3,
  result: 'A',
  total: 1500,
};

const NOTE = { amount: 500, associatedVoucher: { number: 1 }, emit: true };

/** La E y sus notas, con el tipo de ARCA. */
export const FAMILIES = [
  ['fe', INVOICE, 19],
  ['nce', { ...NOTE, voucherKind: EXPORT_CREDIT_NOTE_KIND }, 21],
  ['nde', { ...NOTE, voucherKind: EXPORT_DEBIT_NOTE_KIND }, 20],
] as const satisfies ReadonlyArray<readonly [string, ExportVoucherInput, number]>;

/** Un ARCA que aprueba (`A`), rechaza (`R`) o corta sin contestar (`incierta`). */
export function gatewayWith(result: Answer, overrides: Partial<ExportGateway> = {}): ExportGateway {
  return fakeExportGateway({
    authorize: vi.fn(async (payload) => {
      if (result === 'incierta') {
        throw new Error('socket hang up');
      }

      return exportAnswer({
        FEXAuthorizeResult: {
          FEXErr: result === 'R' ? { ErrCode: 1500, ErrMsg: 'fecha' } : { ErrCode: 0, ErrMsg: '' },
          FEXEvents: { EventCode: 0, EventMsg: '' },
          FEXResultAuth: {
            Cae: result === 'A' ? '75123456789012' : '',
            Cbte_nro: payload.Cbte_nro,
            Cbte_tipo: payload.Cbte_Tipo,
            Cuit: 20111111112,
            Fch_cbte: payload.Fecha_cbte,
            Fch_venc_Cae: '20261130',
            Id: payload.Id,
            Motivos_Obs: '',
            Punto_vta: payload.Punto_vta,
            Reproceso: 'N',
            Resultado: result,
          },
        },
      });
    }),
    getVoucher: vi.fn(async () => ISSUED),
    ...overrides,
  });
}

/** El gateway de la vista previa, de verdad sin la llamada que emite. */
export function readsOnly({ authorize: _authorize, ...reads }: ExportGateway): ExportPreviewGateway {
  return reads;
}

/** Resuelve `input` como la vista previa y lo emite. */
export async function emit(
  input: ExportVoucherInput,
  result: Answer,
  records?: VoucherRecordStore,
  extra: Partial<Pick<EmitExportOptions, 'abandoned' | 'clients' | 'onSaving' | 'runtime'>> = {},
) {
  const gateway = gatewayWith(result);
  const { resolved, warnings } = await previewExport({ clock, gateway: readsOnly(gateway), input, runtime });
  const options: EmitExportOptions = {
    clock,
    gateway,
    input,
    records,
    resolved,
    runtime,
    warnings,
    ...extra,
  };

  return emitExport(options);
}
