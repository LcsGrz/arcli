import { describe, expect, it, vi } from 'vitest';

import { billingAnswer } from '../../../testing/arca-answers';
import { fakeBillingGateway } from '../../../testing/arca-gateways';
import { memoryClientStore } from '../../../testing/client-stores';
import { failingVoucherRecordStore, fakeVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { companyClient } from '../../clients/__tests__/client-store.fixtures';
import type { ClientStore } from '../../clients/client-store';
import { describeSavedClientUses } from '../../clients/client-warnings.presenter';
import type { VoucherRecordStore } from '../../vouchers/voucher-record-store';
import { emitBilling, planBillingEmission } from '../billing.emission';
import { previewBilling } from '../billing.preview';
import { billingCommandSchema } from '../billing.schemas';
import { serializeBillingResult } from '../billing.serialize';

/**
 * Lo emitido a un cliente guardado (CLIENTES-1 PR 3): `clienteGuardado` en el `--json`, `cliente_id` en lo guardado y
 * el último uso (`touch`) después del CAE, aunque falle el guardado y no si ARCA rechaza. Nada de eso cambia la emisión.
 */

const runtime = {
  config: { emisor: {}, verificarFce: false },
  cuit: 20111111112,
  environment: 'testing' as const,
  pointOfSale: 3,
};
const clock = { now: () => new Date('2026-11-18T15:00:00.000Z') };
const LINK = { alias: 'loro', id: 'cliente-1' };

async function emit(options: {
  readonly abandoned?: Promise<unknown>;
  readonly answer?: 'A' | 'R';
  readonly clients?: Pick<ClientStore, 'touch'> & Partial<Pick<ClientStore, 'create' | 'findByDocument' | 'list'>>;
  readonly records?: VoucherRecordStore;
  readonly saveClient?: { readonly alias?: string };
  readonly savedClient?: { readonly alias?: string; readonly id: string };
}) {
  const input = billingCommandSchema.parse({
    concept: 'servicios',
    documentNumber: 30711111111,
    documentType: 'cuit',
    emit: true,
    ivaCondition: 'responsable-inscripto',
    receiverName: 'ACME S.A.',
    saveClient: options.saveClient,
    savedClient: options.savedClient,
    shortcut: 'fc',
    totalAmount: 1000,
  });
  const plan = { inputIndexes: [1], inputs: [input], invalidItems: [], isBatch: false, total: 1 };
  const items = await previewBilling({
    clock,
    gateways: {
      billing: { getQuotation: vi.fn() },
      fce: { getObligation: vi.fn() } as never,
      fceRegistry: { getVoucherState: vi.fn() },
      history: { getLastNumber: vi.fn(), getVoucher: vi.fn() },
      padron: { getTaxpayer: vi.fn() },
    },
    plan,
    runtime,
  });
  const approved = (options.answer ?? 'A') === 'A';

  return emitBilling({
    abandoned: options.abandoned,
    clients: options.clients,
    clock,
    gateway: fakeBillingGateway({
      createVoucher: async () =>
        billingAnswer({
          cae: approved ? '75123456789042' : '',
          caeFchVto: approved ? '20261130' : '',
          response: {
            FeDetResp: { FECAEDetResponse: [{ CbteDesde: 42, CbteHasta: 42, Resultado: approved ? 'A' : 'R' }] },
          },
        }),
      getNextVoucherNumber: async () => 42,
    }),
    items: planBillingEmission(items),
    records: options.records,
    runtime,
    scope: plan,
  });
}

describe('emitir a un cliente guardado (CLIENTES-1 PR 3)', () => {
  it('clienteGuardado en el JSON, cliente_id en lo guardado y el último uso', async () => {
    const records = fakeVoucherRecordStore();
    const clients = { touch: vi.fn(async () => undefined) };
    const { results } = await emit({ clients, records, savedClient: LINK });

    expect(serializeBillingResult(results[0]!).clienteGuardado).toEqual({ alias: 'loro', id: 'cliente-1' });
    expect(records.saved[0]).toMatchObject({ clienteId: 'cliente-1' });
    expect(clients.touch).toHaveBeenCalledWith('cliente-1');
    expect(results[0]?.savedClientUseFailed).toBeUndefined();
  });

  it('sin alias: alias null', async () => {
    const { results } = await emit({ savedClient: { id: 'cliente-2' } });

    expect(serializeBillingResult(results[0]!).clienteGuardado).toEqual({ alias: null, id: 'cliente-2' });
  });

  it('sin cliente: ni clienteGuardado, ni cliente_id, ni último uso', async () => {
    const records = fakeVoucherRecordStore();
    const clients = { touch: vi.fn(async () => undefined) };
    const { results } = await emit({ clients, records });

    expect(serializeBillingResult(results[0]!)).not.toHaveProperty('clienteGuardado');
    expect(records.saved[0]?.clienteId).toBeUndefined();
    expect(clients.touch).not.toHaveBeenCalled();
  });

  it('rechazado por ARCA: no anota el último uso', async () => {
    const clients = { touch: vi.fn(async () => undefined) };

    await emit({ answer: 'R', clients, savedClient: LINK });

    expect(clients.touch).not.toHaveBeenCalled();
  });

  it('si no se puede guardar el comprobante: anota el último uso igual', async () => {
    const clients = { touch: vi.fn(async () => undefined) };
    const { results } = await emit({ clients, records: failingVoucherRecordStore('read-only'), savedClient: LINK });

    expect(clients.touch).toHaveBeenCalledWith('cliente-1');
    expect(results[0]?.localRecord).toMatchObject({ kind: 'failed' });
  });

  it('si touch falla: la emisión y su JSON no cambian, y queda el aviso para stderr', async () => {
    const working = await emit({ clients: { touch: async () => undefined }, savedClient: LINK });
    const failing = await emit({
      clients: { touch: async () => Promise.reject(new Error('disk I/O error')) },
      savedClient: LINK,
    });

    expect(serializeBillingResult(failing.results[0]!)).toEqual(serializeBillingResult(working.results[0]!));
    expect(describeSavedClientUses(failing.results)).toEqual([
      { text: expect.stringMatching(/último uso del cliente loro \(disk I\/O error\): lo emitido no cambia/) },
    ]);
    expect(describeSavedClientUses(working.results)).toEqual([]);
  });
});

describe('guardar el receptor después del CAE (--guardar-cliente, CLIENTES-1 PR 5)', () => {
  it('C: primero guarda el comprobante y después crea el cliente, lo vincula por el CAE y anota el uso', async () => {
    const clients = memoryClientStore();
    const records = fakeVoucherRecordStore();
    const { results } = await emit({ clients, records, saveClient: { alias: 'acme' } });

    expect(clients.created).toEqual([
      { alias: 'acme', condicionIva: 1, nombre: 'ACME S.A.', numeroDocumento: '30711111111', tipoDocumento: 80 },
    ]);
    expect(clients.calls).toEqual(['findByDocument', 'create', 'touch']);
    // El comprobante se guardó sin cliente y quedó vinculado después, como en el asistente.
    expect(records.saved[0]?.clienteId).toBeUndefined();
    expect([...records.links]).toEqual([['75123456789042', 'cliente-1']]);
    expect(serializeBillingResult(results[0]!).clienteGuardado).toEqual({
      alias: 'acme',
      id: 'cliente-1',
      nuevo: true,
    });
    expect(describeSavedClientUses(results)).toEqual([]);
  });

  it('P1 y D: el documento ya estaba: no cambia sus datos, lo vincula con nuevo false, anota el uso y avisa', async () => {
    const clients = memoryClientStore([companyClient()]);
    const records = fakeVoucherRecordStore();
    const { results } = await emit({ clients, records, saveClient: {} });

    expect(clients.calls).toEqual(['findByDocument', 'touch']);
    expect(clients.updates).toEqual([]);
    expect([...records.links]).toEqual([['75123456789042', 'cliente-1']]);
    expect(serializeBillingResult(results[0]!).clienteGuardado).toEqual({
      alias: 'loro',
      id: 'cliente-1',
      nuevo: false,
    });
    expect(describeSavedClientUses(results)).toEqual([
      { text: 'Ya es tu cliente loro: no se guardó de nuevo. Para cambiar sus datos: `arcli clientes editar loro`.' },
    ]);
  });

  it('rechazado por ARCA: no guarda nada', async () => {
    const clients = memoryClientStore();

    await emit({ answer: 'R', clients, records: fakeVoucherRecordStore(), saveClient: {} });

    expect(clients.calls).toEqual([]);
  });

  it('H7: si el comprobante no quedó guardado, no crea el cliente y lo avisa', async () => {
    const clients = memoryClientStore();
    const { results } = await emit({ clients, records: failingVoucherRecordStore('read-only'), saveClient: {} });

    expect(clients.calls).toEqual([]);
    expect(serializeBillingResult(results[0]!)).not.toHaveProperty('clienteGuardado');
    expect(describeSavedClientUses(results)).toEqual([
      {
        text: 'No se guardó el receptor como cliente: el comprobante no quedó guardado en esta computadora y no hay con qué vincularlo. Lo emitido no cambia.',
      },
    ]);
  });

  it('si el guardado falla: la emisión y su JSON no cambian, el comprobante va sin vínculo y queda el aviso', async () => {
    const clients = memoryClientStore();
    const records = fakeVoucherRecordStore();
    const working = await emit({ records: fakeVoucherRecordStore() });
    const failing = await emit({
      clients: { ...clients, create: async () => Promise.reject(new Error('database is locked')) },
      records,
      saveClient: {},
    });

    expect(serializeBillingResult(failing.results[0]!)).toEqual(serializeBillingResult(working.results[0]!));
    expect(records.links.size).toBe(0);
    expect(describeSavedClientUses(failing.results)).toEqual([
      { text: 'No se pudo guardar el cliente (database is locked): lo emitido no cambia.' },
    ]);
  });

  it('C: un create que no contesta hasta Ctrl+C deja el comprobante guardado y la emisión termina', async () => {
    let abandon: () => void = () => undefined;
    const abandoned = new Promise<void>((resolve) => {
      abandon = resolve;
    });
    const records = fakeVoucherRecordStore();
    const clients = {
      ...memoryClientStore(),
      create: () => {
        abandon();

        return new Promise<never>(() => undefined);
      },
    };
    const outcome = await emit({ abandoned, clients, records, saveClient: {} });

    expect(records.saved).toEqual([expect.objectContaining({ cae: '75123456789042' })]);
    expect(outcome.results[0]?.localRecord).toMatchObject({ kind: 'saved' });
    expect(outcome.results[0]?.savedClientSave?.result).toMatchObject({ kind: 'failed' });
  });
});
