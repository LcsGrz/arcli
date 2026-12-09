import { describe, expect, it, vi } from 'vitest';

import { memoryClientStore } from '../../../testing/client-stores';
import { memoryVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { LocalDataError } from '../../local-data/local-data-error';
import type { PadronGateway } from '../../padron/padron';
import type { StoredVoucherRecord } from '../../vouchers/voucher-record-store';
import {
  addClientsFromVouchers,
  type ClientCandidate,
  clientDataFromReceiver,
  findClientCandidates,
} from '../client-from-vouchers';
import type { ClientPadronOptions } from '../client-padron';

import { CLIENT_CUIT, CLIENT_DNI, companyClient, foreignClient, OTHER_CLIENT_CUIT } from './client-store.fixtures';

/*
 * Tests primero de "Agregar desde tus comprobantes" (Clientes en el asistente): los receptores de lo guardado que
 * todavía no son clientes, del que tiene más comprobantes al que tiene menos, y guardar los elegidos con los datos de
 * su último comprobante.
 */

let nextNumber = 0;

/** Un comprobante guardado, con su propio CAE y número. */
function stored(overrides: Partial<StoredVoucherRecord> = {}): StoredVoucherRecord {
  nextNumber += 1;

  return {
    cae: String(76_400_000_000_000 + nextNumber),
    fecha: '2026-11-10',
    fuente: 'emitido',
    numero: nextNumber,
    puntoVenta: 2,
    savedAt: '2026-11-10T15:00:00.000Z',
    servicio: 'wsfe',
    tipo: 11,
    totalCentavos: 100_00,
    ...overrides,
  };
}

const toCompany = (overrides: Partial<StoredVoucherRecord> = {}) =>
  stored({ receptorNumeroDocumento: CLIENT_CUIT, receptorTipoDocumento: 80, ...overrides });

const toOther = (overrides: Partial<StoredVoucherRecord> = {}) =>
  stored({ receptorNumeroDocumento: OTHER_CLIENT_CUIT, receptorTipoDocumento: 80, ...overrides });

const toPerson = (overrides: Partial<StoredVoucherRecord> = {}) =>
  stored({ receptorNumeroDocumento: CLIENT_DNI, receptorTipoDocumento: 96, ...overrides });

const exported = (overrides: Partial<StoredVoucherRecord> = {}) =>
  stored({ receptorPais: 212, servicio: 'wsfex', tipo: 19, ...overrides });

const consumer = () => stored({ receptorCondicionIva: 5, receptorNumeroDocumento: '0', receptorTipoDocumento: 99 });

const NO_PADRON: ClientPadronOptions = {
  clock: { now: () => new Date('2026-12-08T15:00:00.000Z') },
  enabled: false,
  environment: 'produccion',
  gateway: () => ({ getTaxpayer: vi.fn() }) as PadronGateway,
};

async function candidatesOf(records: readonly StoredVoucherRecord[], clients = memoryClientStore()) {
  return findClientCandidates({ clients, vouchers: memoryVoucherRecordStore(records) });
}

/** Los candidatos encontrados, o falla. */
async function found(records: readonly StoredVoucherRecord[], clients = memoryClientStore()) {
  const result = await candidatesOf(records, clients);

  expect(result.kind).toBe('found');

  return result.kind === 'found' ? result.candidates : [];
}

describe('findClientCandidates', () => {
  it('los receptores que no son clientes, del que tiene más comprobantes al que tiene menos', async () => {
    const clients = memoryClientStore([companyClient({ numeroDocumento: CLIENT_CUIT })]);
    const candidates = await found(
      [
        toPerson(),
        toOther({ fecha: '2026-11-01' }),
        toCompany(),
        toCompany(),
        toCompany(),
        toOther({ fecha: '2026-11-02' }),
        consumer(),
        consumer(),
        consumer(),
        consumer(),
      ],
      clients,
    );

    expect(candidates.map(({ cantidad, data }) => [data.numeroDocumento, cantidad])).toEqual([
      [OTHER_CLIENT_CUIT, 2],
      [CLIENT_DNI, 1],
    ]);
  });

  it('con los datos de su último comprobante', async () => {
    const [candidate] = await found([
      toCompany({ fecha: '2026-11-01', receptorDomicilio: 'Viejo 1', receptorNombre: 'Ñandú viejo' }),
      toCompany({
        fecha: '2026-11-20',
        receptorCondicionIva: 1,
        receptorDomicilio: 'Calle Falsa 123',
        receptorNombre: 'Distribuidora Ñandú SRL',
      }),
    ]);

    expect(candidate?.data).toEqual({
      condicionIva: 1,
      domicilio: 'Calle Falsa 123',
      nombre: 'Distribuidora Ñandú SRL',
      numeroDocumento: CLIENT_CUIT,
      tipoDocumento: 80,
    });
    expect(candidate?.ultimo).toMatchObject({ fecha: '2026-11-20', tipo: 11 });
  });

  it('uno del exterior: país, CUIT del país, ID impositivo, nombre y domicilio; sin condición de IVA', async () => {
    const [candidate] = await found([
      exported({
        receptorCuitPais: '55000002126',
        receptorDomicilio: '1 Main St',
        receptorIdImpositivo: 'US-1',
        receptorNombre: 'Acme Inc.',
      }),
    ]);

    expect(candidate?.data).toEqual({
      cuitPais: '55000002126',
      domicilio: '1 Main St',
      idImpositivo: 'US-1',
      nombre: 'Acme Inc.',
      pais: 212,
    });
  });

  it('ya es cliente uno del exterior con el mismo país e ID impositivo, o uno al que se le facturó con --cliente', async () => {
    const clients = memoryClientStore([
      foreignClient({ alias: 'acme', idImpositivo: 'US-000-TEST' }),
      foreignClient({ alias: 'globex', idImpositivo: undefined, nombre: 'Globex' }),
    ]);
    const [globex] = await clients.list('globex');

    const result = await candidatesOf(
      [
        exported({ receptorIdImpositivo: 'us 000 test', receptorNombre: 'ACME' }),
        // El cliente se editó después (otro nombre), pero se le facturó con `--cliente`.
        exported({ clienteId: globex?.id, receptorNombre: 'Globex Corporation' }),
      ],
      clients,
    );

    expect(result).toEqual({ kind: 'all-saved' });
  });

  it('uno facturado a un cliente que después se eliminó vuelve a ofrecerse', async () => {
    const clients = memoryClientStore([foreignClient({ alias: 'acme', idImpositivo: 'US-1' })]);
    const [acme] = await clients.list();

    await clients.remove(acme!.id);

    const candidates = await found([exported({ clienteId: acme!.id, receptorIdImpositivo: 'US-1' })], clients);

    expect(candidates.map(({ data }) => data.idImpositivo)).toEqual(['US-1']);
  });

  it('sin comprobantes, o solo a consumidor final sin identificar, lo dice', async () => {
    await expect(candidatesOf([])).resolves.toEqual({ kind: 'none' });
    await expect(candidatesOf([consumer(), consumer()])).resolves.toEqual({ kind: 'none' });
  });

  it('con todos ya como clientes, lo dice', async () => {
    const clients = memoryClientStore([companyClient()]);

    await expect(candidatesOf([toCompany(), toCompany(), consumer()], clients)).resolves.toEqual({
      kind: 'all-saved',
    });
  });

  it('la base de comprobantes que no se puede leer corta con su error', async () => {
    const failure = new LocalDataError('damaged', 'dañada');

    await expect(
      findClientCandidates({
        clients: memoryClientStore(),
        vouchers: memoryVoucherRecordStore([], { listReceivers: failure }),
      }),
    ).rejects.toBe(failure);
  });
});

describe('clientDataFromReceiver', () => {
  it('solo CUIT, CUIL y DNI, lo que acepta la base de clientes', () => {
    const receiver = (receptorTipoDocumento: number, receptorNumeroDocumento = CLIENT_CUIT) =>
      clientDataFromReceiver({ ...toCompany({ receptorNumeroDocumento, receptorTipoDocumento }) });

    expect(receiver(86)).toMatchObject({ tipoDocumento: 86 });
    expect(receiver(96, CLIENT_DNI)).toMatchObject({ tipoDocumento: 96 });
    // CDI y pasaporte no.
    expect(receiver(87)).toBeUndefined();
    expect(receiver(94)).toBeUndefined();
    expect(receiver(99, '0')).toBeUndefined();
  });

  it('una condición de IVA que no está en la tabla no pasa', () => {
    expect(clientDataFromReceiver(toCompany({ receptorCondicionIva: 77 }))).not.toHaveProperty('condicionIva');
  });
});

describe('addClientsFromVouchers', () => {
  async function candidates(records: readonly StoredVoucherRecord[]) {
    return found(records);
  }

  it('guarda solo los elegidos, con los datos de su último comprobante', async () => {
    const all = await candidates([
      toCompany({
        fecha: '2026-11-20',
        receptorCondicionIva: 1,
        receptorDomicilio: 'Calle Falsa 123',
        receptorNombre: 'Ñandú SRL',
      }),
      toOther({ fecha: '2026-11-15', receptorNombre: 'Otro' }),
      toPerson({ fecha: '2026-11-10', receptorCondicionIva: 5, receptorNombre: 'Juan Pérez' }),
    ]);
    const store = memoryClientStore();
    const chosen = all.filter(({ data }) => data.numeroDocumento !== OTHER_CLIENT_CUIT);

    const results = await addClientsFromVouchers(store, chosen, { padron: NO_PADRON });

    expect(results.map(({ kind }) => kind)).toEqual(['created', 'created']);
    expect(store.created).toEqual([
      {
        condicionIva: 1,
        domicilio: 'Calle Falsa 123',
        nombre: 'Ñandú SRL',
        numeroDocumento: CLIENT_CUIT,
        tipoDocumento: 80,
      },
      { condicionIva: 5, nombre: 'Juan Pérez', numeroDocumento: CLIENT_DNI, tipoDocumento: 96 },
    ]);
  });

  it('sin elegir ninguno, no guarda nada', async () => {
    const store = memoryClientStore();

    await expect(addClientsFromVouchers(store, [], { padron: NO_PADRON })).resolves.toEqual([]);
    expect(store.calls).toEqual([]);
  });

  it('uno que falla no corta los demás: vuelve con su error', async () => {
    const all = await candidates([toCompany({ receptorNombre: 'Ñandú' }), toOther()]);
    const company = all.find(({ data }) => data.numeroDocumento === CLIENT_CUIT);
    const other = all.find(({ data }) => data.numeroDocumento === OTHER_CLIENT_CUIT);
    // Otro ARCLI lo guardó mientras se elegía.
    const store = memoryClientStore([companyClient()]);

    const results = await addClientsFromVouchers(store, [company!, other!], { padron: NO_PADRON });

    expect(results[0]).toMatchObject({
      candidate: company,
      error: expect.objectContaining({ code: 'CLIENT_ALREADY_EXISTS' }),
      kind: 'failed',
    });
    expect(results[1]).toMatchObject({ candidate: other, kind: 'created' });
  });

  it('uno del exterior se guarda con su país', async () => {
    const [acme] = await candidates([exported({ receptorIdImpositivo: 'US-1', receptorNombre: 'Acme Inc.' })]);
    const store = memoryClientStore();

    const [result] = await addClientsFromVouchers(store, [acme!] as ClientCandidate[], { padron: NO_PADRON });

    expect(result?.kind).toBe('created');
    expect(store.created).toEqual([{ idImpositivo: 'US-1', nombre: 'Acme Inc.', pais: 212 }]);
  });
});
