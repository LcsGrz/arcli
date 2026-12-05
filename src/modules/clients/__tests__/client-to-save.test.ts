import { describe, expect, it } from 'vitest';

import { serializeError } from '../../../lib/errors/serialize-error';
import { memoryClientStore } from '../../../testing/client-stores';
import { memoryVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { clientAlreadyExistsError } from '../client-errors';
import type { ClientData, StoredClient } from '../client-store';
import {
  assertSaveClientAliasFree,
  assertSaveClientApplies,
  clientToTouch,
  createClientSaver,
  isSaveClientRequested,
  lookupClientToOffer,
  resolveSaveClientRequest,
  saveEmittedClient,
  saveReceiverAsClient,
} from '../client-to-save';
import { describeClientSave, describeEmittedClientSave, describeSavedClientUses } from '../client-warnings.presenter';
import { serializeSavedClientLink } from '../saved-client';

import { CLIENT_CUIT, companyClient, OTHER_CLIENT_CUIT } from './client-store.fixtures';

/**
 * Guardar el receptor como cliente (CLIENTES-1 PR 5): el pedido de `--guardar-cliente` y `guardarCliente`, lo que se
 * valida antes de ARCA, el guardado después del CAE (P1: el que ya estaba no se toca) y lo del asistente (vincular a
 * posteriori). Con bases en memoria.
 */

const RECEIVER: ClientData = {
  condicionIva: 1,
  nombre: 'ACME S.A.',
  numeroDocumento: OTHER_CLIENT_CUIT,
  tipoDocumento: 80,
};

/** El error que lanzó `run`, como en el `--json`. */
function failureOf(run: () => unknown) {
  try {
    run();
  } catch (error) {
    return serializeError(error);
  }

  throw new Error('No falló.');
}

describe('resolveSaveClientRequest', () => {
  it('sin flag ni clave, o con false, no hay pedido', () => {
    expect(resolveSaveClientRequest({})).toBeUndefined();
    expect(resolveSaveClientRequest({ file: false })).toBeUndefined();
  });

  it('true es sin alias; un texto es el alias, normalizado como en clientes agregar', () => {
    expect(resolveSaveClientRequest({ flag: true })).toEqual({ from: 'flag' });
    expect(resolveSaveClientRequest({ file: ' ACMÉ ' })).toEqual({ alias: 'acme', from: 'file' });
  });

  it('el flag gana a la clave del archivo (P4)', () => {
    expect(resolveSaveClientRequest({ file: 'del-archivo', flag: 'del-flag' })).toEqual({
      alias: 'del-flag',
      from: 'flag',
    });
    expect(resolveSaveClientRequest({ file: 'del-archivo', flag: true })).toEqual({ from: 'flag' });
  });

  it.each([
    ['solo dígitos', '12345'],
    ['forma de id', '0f8fad5b-d9cb-469f-a165-70867728950e'],
    ['vacío', '  '],
  ])('un alias inválido (%s) es INPUT_VALIDATION_ERROR con la regla de clientes agregar', (_name, alias) => {
    expect(failureOf(() => resolveSaveClientRequest({ flag: alias }))).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      detalles: { campo: 'guardarCliente' },
      error: expect.stringMatching(/^El alias de `--guardar-cliente` no puede/),
    });
  });
});

describe('isSaveClientRequested', () => {
  it('con el flag, o con la clave en algún comprobante (true o un alias)', () => {
    expect(isSaveClientRequested(true, undefined)).toBe(true);
    expect(isSaveClientRequested(undefined, [{}, { guardarCliente: 'acme' }])).toBe(true);
    expect(isSaveClientRequested(undefined, { guardarCliente: true })).toBe(true);
  });

  it('sin nada, o con false, no: la base no se lee', () => {
    expect(isSaveClientRequested(undefined, undefined)).toBe(false);
    expect(isSaveClientRequested(undefined, [{ guardarCliente: false }, null])).toBe(false);
  });
});

describe('lo que no se puede guardar, antes de ARCA', () => {
  it('con --cliente: INPUT_VALIDATION_ERROR que nombra los dos flags', () => {
    expect(
      failureOf(() => assertSaveClientApplies({ from: 'flag' }, { hasAssociatedVoucher: false, savedClient: true })),
    ).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      error: '`--guardar-cliente` y `--cliente` juntos no: el cliente de `--cliente` ya está guardado.',
    });
  });

  it('en una nota sobre un asociado: el receptor sale del asociado', () => {
    expect(
      failureOf(() => assertSaveClientApplies({ from: 'file' }, { hasAssociatedVoucher: true, savedClient: false })),
    ).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      error:
        'Una nota sobre un comprobante asociado va al receptor del asociado: no lleva la clave `guardarCliente` de `--cargar`.',
    });
  });

  it('un alias de otro cliente; el del mismo documento no (ya está guardado: P1)', () => {
    const saved = [{ ...companyClient(), createdAt: '', id: 'a', updatedAt: '' }] as StoredClient[];

    expect(
      failureOf(() => assertSaveClientAliasFree({ alias: 'loro', from: 'flag' }, saved, OTHER_CLIENT_CUIT)),
    ).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      error: 'El alias "loro" de `--guardar-cliente` ya es de otro cliente (Distribuidora Ñandú SRL).',
    });
    expect(() => assertSaveClientAliasFree({ alias: 'loro', from: 'flag' }, saved, CLIENT_CUIT)).not.toThrow();
    expect(() => assertSaveClientAliasFree({ alias: 'otro', from: 'flag' }, saved, OTHER_CLIENT_CUIT)).not.toThrow();
    expect(() => assertSaveClientAliasFree({ alias: 'loro', from: 'flag' }, undefined, undefined)).not.toThrow();
  });
});

describe('saveReceiverAsClient (después del CAE)', () => {
  it('crea el cliente si su documento no estaba', async () => {
    const store = memoryClientStore();
    const result = await saveReceiverAsClient(store, RECEIVER);

    expect(result).toMatchObject({ client: { ...RECEIVER, id: 'cliente-1' }, kind: 'created' });
    expect(store.created).toEqual([RECEIVER]);
  });

  it('P1: si el documento ya está, devuelve ese y no lo toca', async () => {
    const store = memoryClientStore([companyClient()]);
    const result = await saveReceiverAsClient(store, { ...RECEIVER, numeroDocumento: CLIENT_CUIT });

    expect(result).toMatchObject({ client: { alias: 'loro', numeroDocumento: CLIENT_CUIT }, kind: 'already-saved' });
    expect(store.calls).toEqual(['findByDocument']);
  });

  it('si otro ARCLI lo guardó en el medio, es el mismo caso que ya estaba', async () => {
    const store = memoryClientStore();
    const raced: typeof store = {
      ...store,
      create: async (data) => {
        await store.create(data);

        throw clientAlreadyExistsError('documento');
      },
    };

    expect(await saveReceiverAsClient(raced, RECEIVER)).toMatchObject({ kind: 'already-saved' });
  });

  it('nunca tira: la base que falla vuelve como failed', async () => {
    const store = memoryClientStore();
    const error = new Error('database is locked');

    expect(await saveReceiverAsClient({ ...store, create: () => Promise.reject(error) }, RECEIVER)).toEqual({
      error,
      kind: 'failed',
    });
    expect(await saveReceiverAsClient(undefined, RECEIVER)).toMatchObject({ kind: 'failed' });
  });
});

describe('createClientSaver (un lote)', () => {
  it('un receptor repetido se guarda una vez; el segundo queda vinculado sin aviso', async () => {
    const save = createClientSaver(memoryClientStore());
    const first = await save(RECEIVER);
    const second = await save(RECEIVER);

    expect(first).toEqual({ link: { id: 'cliente-1', nuevo: true } });
    expect(second).toEqual({ link: { id: 'cliente-1', nuevo: false } });
  });

  it('uno que ya estaba antes: vinculado con nuevo false y el aviso de P1', async () => {
    const save = createClientSaver(memoryClientStore([companyClient()]));
    const saved = await save({ ...RECEIVER, numeroDocumento: CLIENT_CUIT });

    expect(saved).toEqual({
      link: { alias: 'loro', id: 'cliente-1', nuevo: false },
      notice: { kind: 'already-saved', name: 'loro', ref: 'loro' },
    });
    // El que ya estaba no se toca; el de `--cliente` y el recién guardado, sí.
    expect(clientToTouch(saved.link)).toBeUndefined();
    expect(clientToTouch({ id: 'x' })).toEqual({ id: 'x' });
    expect(clientToTouch({ id: 'x', nuevo: true })).toEqual({ id: 'x', nuevo: true });
  });

  it('clienteGuardado del --json: nuevo solo al guardar el receptor', () => {
    expect(serializeSavedClientLink({ id: 'a', nuevo: true })).toEqual({ alias: null, id: 'a', nuevo: true });
    expect(serializeSavedClientLink({ alias: 'loro', id: 'a' })).toEqual({ alias: 'loro', id: 'a' });
  });
});

describe('los avisos de stderr', () => {
  it('P1 y el guardado que falla; lo emitido no cambia', () => {
    expect(describeClientSave({ kind: 'already-saved', name: 'loro', ref: 'loro' }).text).toBe(
      'Ya es tu cliente loro: no se guardó de nuevo. Para cambiar sus datos: `arcli clientes editar loro`.',
    );
    expect(describeClientSave({ error: new Error('database is locked'), kind: 'failed' }).text).toBe(
      'No se pudo guardar el cliente (database is locked): lo emitido no cambia.',
    );
  });

  it('van con los del último uso, aunque no haya vínculo', () => {
    expect(
      describeSavedClientUses([{ savedClientNotice: { error: new Error('database is locked'), kind: 'failed' } }]),
    ).toEqual([{ text: 'No se pudo guardar el cliente (database is locked): lo emitido no cambia.' }]);
  });
});

describe('el asistente: lookupClientToOffer y saveEmittedClient', () => {
  it('lookupClientToOffer: el guardado por documento, o que la base no se lee; nunca tira', async () => {
    const store = memoryClientStore([companyClient()]);

    expect(await lookupClientToOffer(store, { numeroDocumento: CLIENT_CUIT })).toMatchObject({
      kind: 'read',
      saved: { alias: 'loro' },
    });
    expect(await lookupClientToOffer(store, { numeroDocumento: OTHER_CLIENT_CUIT })).toEqual({ kind: 'read' });
    expect(await lookupClientToOffer(store, {})).toEqual({ kind: 'read' });
    expect(await lookupClientToOffer({ ...store, list: () => Promise.reject(new Error('dañada')) }, {})).toEqual({
      kind: 'unreadable',
    });
  });

  it('guarda, vincula el comprobante ya guardado por su CAE y anota el último uso', async () => {
    const clients = memoryClientStore();
    const vouchers = memoryVoucherRecordStore();
    const save = await saveEmittedClient({ clients, vouchers }, { ...RECEIVER, alias: 'acme-sa' }, '86400940834693');

    expect(save).toMatchObject({ result: { client: { alias: 'acme-sa', id: 'cliente-1' }, kind: 'created' } });
    expect(vouchers.calls).toEqual(['linkClient']);
    expect(clients.calls).toEqual(['findByDocument', 'create', 'touch']);
    expect(describeEmittedClientSave(save)).toEqual({ saved: 'Guardado: ACME S.A. (acme-sa)', warnings: [] });
  });

  it('si el vínculo falla, el cliente queda guardado y se avisa', async () => {
    const vouchers = memoryVoucherRecordStore([], { linkClient: new Error('disco lleno') });
    const save = await saveEmittedClient({ clients: memoryClientStore(), vouchers }, RECEIVER, 'cae');

    expect(describeEmittedClientSave(save)).toEqual({
      saved: 'Guardado: ACME S.A.',
      warnings: ['No se pudo vincular el comprobante con el cliente (disco lleno): el cliente quedó guardado.'],
    });
  });

  it('si el guardado falla, no vincula y avisa "no se pudo guardar"', async () => {
    const clients = memoryClientStore();
    const vouchers = memoryVoucherRecordStore();
    const save = await saveEmittedClient(
      { clients: { ...clients, create: () => Promise.reject(new Error('database is locked')) }, vouchers },
      RECEIVER,
      'cae',
    );

    expect(vouchers.calls).toEqual([]);
    expect(describeEmittedClientSave(save).warnings).toEqual([
      'No se pudo guardar el cliente (database is locked): lo emitido no cambia.',
    ]);
  });
});
