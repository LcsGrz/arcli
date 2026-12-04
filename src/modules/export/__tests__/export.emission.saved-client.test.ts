import { describe, expect, it, vi } from 'vitest';

import { exportAnswer } from '../../../testing/arca-answers';
import { fakeExportGateway } from '../../../testing/arca-gateways';
import { memoryClientStore } from '../../../testing/client-stores';
import { failingVoucherRecordStore, fakeVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { clientCountryName } from '../../clients/client-country';
import type { ClientStore } from '../../clients/client-store';
import { describeSavedClientUses } from '../../clients/client-warnings.presenter';
import { arcliConfigSchema } from '../../config/config.schemas';
import type { VoucherRecordStore } from '../../vouchers/voucher-record-store';
import { emitExport, type EmitExportOptions, previewExport } from '../export.emission';
import type { ExportGateway, ExportPreviewGateway } from '../export.gateway';
import { EXPORT_VOUCHER_KIND } from '../export.kinds';
import { serializeExportResult } from '../export.serialize';
import type { ExportIssuedVoucher, ExportVoucherInput } from '../export.types';

/**
 * La E a un cliente guardado (CLIENTES-1 PR 3), como en A, B y C: `clienteGuardado` en el `--json`, `cliente_id` en lo
 * guardado y el último uso después del CAE (no si ARCA rechaza). El arnés es el de export.emission.local-records.test.ts.
 */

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

async function emit(
  input: ExportVoucherInput,
  result: 'A' | 'incierta' | 'R',
  records?: VoucherRecordStore,
  extra: Partial<Pick<EmitExportOptions, 'abandoned' | 'clients' | 'onSaving'>> = {},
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

const LINK = { alias: 'acme-us', id: 'cliente-1' };
const TO_SAVED: ExportVoucherInput = { ...INVOICE, savedClient: LINK };

describe('emitExport a un cliente guardado (CLIENTES-1 PR 3)', () => {
  it('la vista previa y lo emitido traen clienteGuardado; lo guardado, cliente_id; anota el último uso', async () => {
    const records = fakeVoucherRecordStore();
    const clients = { touch: vi.fn(async () => undefined) };
    const { preview } = await previewExport({ clock, gateway: readsOnly(gatewayWith('A')), input: TO_SAVED, runtime });
    const { results } = await emit(TO_SAVED, 'A', records, { clients });

    expect(serializeExportResult(preview).clienteGuardado).toEqual(LINK);
    expect(serializeExportResult(results[0]!).clienteGuardado).toEqual(LINK);
    expect(records.saved[0]).toMatchObject({ clienteId: 'cliente-1' });
    expect(clients.touch).toHaveBeenCalledWith('cliente-1');
  });

  it('sin cliente: ni clienteGuardado ni último uso', async () => {
    const clients = { touch: vi.fn(async () => undefined) };
    const { results } = await emit(INVOICE, 'A', fakeVoucherRecordStore(), { clients });

    expect(serializeExportResult(results[0]!)).not.toHaveProperty('clienteGuardado');
    expect(clients.touch).not.toHaveBeenCalled();
  });

  it('rechazada: no anota el último uso', async () => {
    const clients = { touch: vi.fn(async () => undefined) };

    await emit(TO_SAVED, 'R', undefined, { clients });

    expect(clients.touch).not.toHaveBeenCalled();
  });

  it('sin poder guardar: anota igual; si touch falla, el aviso para stderr y el JSON igual', async () => {
    const touched = { touch: vi.fn(async () => undefined) };
    const failing: Pick<ClientStore, 'touch'> = { touch: async () => Promise.reject(new Error('disk I/O error')) };
    const saved = await emit(TO_SAVED, 'A', failingVoucherRecordStore('read-only'), { clients: touched });
    const working = await emit(TO_SAVED, 'A', undefined, { clients: touched });
    const broken = await emit(TO_SAVED, 'A', undefined, { clients: failing });

    expect(saved.results[0]?.localRecord).toMatchObject({ kind: 'failed' });
    expect(touched.touch).toHaveBeenCalledTimes(2);
    expect(serializeExportResult(broken.results[0]!)).toEqual(serializeExportResult(working.results[0]!));
    expect(describeSavedClientUses(broken.results)).toHaveLength(1);
  });
});

describe('emitExport guarda el nombre del país en el cliente guardado (tanda de UI de la 2.7)', () => {
  /** Un cliente del exterior cargado por código, sin red: sin el nombre del país. */
  function storeWith(pais: number, extras?: Readonly<Record<string, unknown>>) {
    const store = memoryClientStore([{ alias: 'acme-us', extras, nombre: 'ACME LLC', pais }]);

    return { link: { alias: 'acme-us', id: 'cliente-1' }, store };
  }

  it('con CAE guarda el nombre que trajo la tabla de ARCA, sin tocar los otros extras', async () => {
    const { link, store } = storeWith(212, { 'otro.dato': 1 });
    const { results } = await emit({ ...INVOICE, savedClient: link }, 'A', undefined, { clients: store });
    const client = await store.findById('cliente-1');

    expect(clientCountryName(client!)).toBe('ESTADOS UNIDOS');
    expect(client?.extras).toMatchObject({ 'otro.dato': 1 });
    expect(results[0]?.savedClientCountryFailed).toBeUndefined();
  });

  it('ya con el nombre, a otro país o rechazada, no cambia el cliente', async () => {
    const named = storeWith(212, { 'arcli.pais': { codigo: 212, nombre: 'ESTADOS UNIDOS' } });
    const other = storeWith(203);
    const rejected = storeWith(212);

    await emit({ ...INVOICE, savedClient: named.link }, 'A', undefined, { clients: named.store });
    await emit({ ...INVOICE, savedClient: other.link }, 'A', undefined, { clients: other.store });
    await emit({ ...INVOICE, savedClient: rejected.link }, 'R', undefined, { clients: rejected.store });

    expect([named.store.updates, other.store.updates, rejected.store.updates]).toEqual([[], [], []]);
  });

  it('si no se puede guardar, la emisión no cambia y sale el aviso para stderr', async () => {
    const { link, store } = storeWith(212);
    const failing: ClientStore = { ...store, update: async () => Promise.reject(new Error('disk I/O error')) };
    const working = await emit({ ...INVOICE, savedClient: link }, 'A', undefined, { clients: storeWith(212).store });
    const broken = await emit({ ...INVOICE, savedClient: link }, 'A', undefined, { clients: failing });

    expect(serializeExportResult(broken.results[0]!)).toEqual(serializeExportResult(working.results[0]!));
    expect(broken.results[0]?.response.cae).toBe('75123456789012');
    expect(describeSavedClientUses(broken.results)).toEqual([
      {
        text: expect.stringContaining('No se pudo guardar el nombre del país en el cliente acme-us') as string,
      },
    ]);
  });
});
