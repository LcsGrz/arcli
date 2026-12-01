import { describe, expect, it, vi } from 'vitest';

import { exportAnswer } from '../../../testing/arca-answers';
import { fakeExportGateway } from '../../../testing/arca-gateways';
import { failingVoucherRecordStore, fakeVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { EmissionUncertainError } from '../../billing/billing.errors';
import { arcliConfigSchema } from '../../config/config.schemas';
import type { VoucherRecordStore } from '../../vouchers/voucher-record-store';
import { emitExport, type EmitExportOptions, previewExport } from '../export.emission';
import type { ExportGateway, ExportPreviewGateway } from '../export.gateway';
import { EXPORT_CREDIT_NOTE_KIND, EXPORT_DEBIT_NOTE_KIND, EXPORT_VOUCHER_KIND } from '../export.kinds';
import type { ExportExecutionResult, ExportIssuedVoucher, ExportVoucherInput } from '../export.types';

/**
 * LIBRO-1 PR 2 (diseño 2.1): `emitExport` guarda la E y sus notas como `emitBilling`, por wsfex. Firmas que se suponen:
 * `EmitExportOptions.records?: VoucherRecordStore` y el resultado con `localRecord` (ver
 * billing.emission.local-records.test.ts).
 */

const localRecordOf = (result: ExportExecutionResult | undefined) =>
  (result as (ExportExecutionResult & { readonly localRecord?: { readonly kind: string } }) | undefined)?.localRecord;

const clock = { now: () => new Date('2026-11-18T15:00:00.000Z') };
const runtime = {
  config: arcliConfigSchema.parse({ cuit: '20111111112', puntoVentaPorDefecto: 3 }),
  cuit: 20111111112,
  environment: 'testing' as const,
};

const INVOICE: ExportVoucherInput = {
  amount: 1500,
  clientAddress: '123 Main St',
  clientName: 'ACME LLC',
  currencyCode: 'PES',
  destinationCountry: '212',
  emit: true,
  voucherKind: EXPORT_VOUCHER_KIND,
};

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

const FAMILIES = [
  ['fe', INVOICE, 19],
  ['nce', { ...NOTE, voucherKind: EXPORT_CREDIT_NOTE_KIND }, 21],
  ['nde', { ...NOTE, voucherKind: EXPORT_DEBIT_NOTE_KIND }, 20],
] as const satisfies ReadonlyArray<readonly [string, ExportVoucherInput, number]>;

function gatewayWith(result: 'A' | 'incierta' | 'R'): ExportGateway {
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
  });
}

/** El gateway de la vista previa, de verdad sin la llamada que emite. */
function readsOnly({ authorize: _authorize, ...reads }: ExportGateway): ExportPreviewGateway {
  return reads;
}

async function emit(input: ExportVoucherInput, result: 'A' | 'incierta' | 'R', records?: VoucherRecordStore) {
  const gateway = gatewayWith(result);
  const { resolved, warnings } = await previewExport({ clock, gateway: readsOnly(gateway), input, runtime });
  // La opción nueva va por una variable: hasta LIBRO-1 PR 2 `EmitExportOptions` no la tiene.
  const options: EmitExportOptions & { readonly records?: VoucherRecordStore } = {
    clock,
    gateway,
    input,
    records,
    resolved,
    runtime,
    warnings,
  };

  return emitExport(options);
}

describe('emitExport guarda lo emitido (LIBRO-1 PR 2)', () => {
  // Tests primero (LIBRO-1 PR 2): pasa a it() al implementarlo.
  it.fails.each(FAMILIES)('%s: guarda por wsfex, con el detalle de la E', async (_name, input, tipo) => {
    const records = fakeVoucherRecordStore();
    const outcome = await emit(input, 'A', records);

    expect(records.saved).toEqual([
      expect.objectContaining({
        cae: '75123456789012',
        detalleCompleto: true,
        fuente: 'emitido',
        puntoVenta: 3,
        receptorNombre: 'ACME LLC',
        servicio: 'wsfex',
        tipo,
      }),
    ]);
    expect(localRecordOf(outcome.results[0])).toMatchObject({ kind: 'saved' });
  });

  // Tests primero (LIBRO-1 PR 2): pasa a it() al implementarlo.
  it.fails('el rechazo y el incierto no se guardan; el aprobado sí', async () => {
    const records = fakeVoucherRecordStore();
    const rejected = await emit(INVOICE, 'R', records);
    const uncertain = await emit(INVOICE, 'incierta', records);

    expect(rejected.results).toHaveLength(1);
    expect(uncertain).toEqual({ error: expect.any(EmissionUncertainError), results: [] });
    expect(records.saved).toEqual([]);

    await emit(INVOICE, 'A', records);

    expect(records.saved).toHaveLength(1);
  });

  // Tests primero (LIBRO-1 PR 2): pasa a it() al implementarlo.
  it.fails('si guardar falla, la emisión sale igual y el guardado dice por qué', async () => {
    const records = failingVoucherRecordStore('locked');
    const outcome = await emit(INVOICE, 'A', records);

    expect(records.saved).toHaveLength(1);
    expect(outcome).not.toHaveProperty('error');
    expect(outcome.results[0]?.response.cae).toBe('75123456789012');
    expect(localRecordOf(outcome.results[0])).toMatchObject({ kind: 'failed', reason: 'locked' });
  });
});
