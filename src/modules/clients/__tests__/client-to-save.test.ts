import { describe, expect, it } from 'vitest';

import { serializeError } from '../../../lib/errors/serialize-error';
import { memoryClientStore } from '../../../testing/client-stores';
import { memoryVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { LocalDataError } from '../../local-data/local-data-error';
import type { StoredVoucherRecord } from '../../vouchers/voucher-record-store';
import { findSameForeignClient } from '../client-country';
import { clientAlreadyExistsError } from '../client-errors';
import type { ClientData, StoredClient } from '../client-store';
import {
  assertNotWithSavedClient,
  assertSaveClientAliasFree,
  assertSaveClientApplies,
  createClientSaver,
  isSaveClientRequested,
  lookupClientToOffer,
  resolveSaveClientRequest,
  savedClientLinkOf,
  saveEmittedClient,
  saveReceiverAsClient,
} from '../client-to-save';
import {
  describeClientSaveReport,
  describeEmittedClientSave,
  describeSavedClientUses,
} from '../client-warnings.presenter';
import { serializeSavedClientLink } from '../saved-client';

import { CLIENT_CUIT, companyClient, foreignClient, OTHER_CLIENT_CUIT } from './client-store.fixtures';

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

  it('un alias de otro cliente; el del mismo receptor no (ya está guardado: P1)', () => {
    const saved = [{ ...companyClient(), createdAt: '', id: 'a', updatedAt: '' }] as StoredClient[];

    expect(failureOf(() => assertSaveClientAliasFree({ alias: 'loro', from: 'flag' }, saved, undefined))).toMatchObject(
      {
        codigo: 'INPUT_VALIDATION_ERROR',
        error: 'El alias "loro" de `--guardar-cliente` ya es de otro cliente (Distribuidora Ñandú SRL).',
      },
    );
    expect(() => assertSaveClientAliasFree({ alias: 'loro', from: 'flag' }, saved, saved[0])).not.toThrow();
    expect(() => assertSaveClientAliasFree({ alias: 'otro', from: 'flag' }, saved, undefined)).not.toThrow();
    expect(() => assertSaveClientAliasFree({ alias: 'loro', from: 'flag' }, undefined, undefined)).not.toThrow();
  });

  it('H3: --cliente y --guardar-cliente juntos, antes de buscar el cliente; false no pide guardar', () => {
    expect(
      failureOf(() => assertNotWithSavedClient({ cliente: 'noexiste', from: 'flag', guardarCliente: true })),
    ).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(() => assertNotWithSavedClient({ cliente: 'acme', from: 'file', guardarCliente: false })).not.toThrow();
    expect(() => assertNotWithSavedClient({ from: 'flag', guardarCliente: 'acme' })).not.toThrow();
  });

  it('guardarCliente false en el comprobante lo excluye aunque esté el flag', () => {
    expect(resolveSaveClientRequest({ file: false, flag: true })).toBeUndefined();
    expect(resolveSaveClientRequest({ file: false, flag: 'acme' })).toBeUndefined();
  });
});

describe('findSameForeignClient (decidido el 5/12)', () => {
  const stored = (data: ClientData, id: string) => ({ ...data, createdAt: '', id, updatedAt: '' }) as StoredClient;
  const X_LTD = stored({ cuitPais: '55000002126', idImpositivo: 'GB-000 test', nombre: 'X Ltd', pais: 212 }, 'x');
  const NO_TAX_ID = stored({ nombre: 'Ñandú  Imports', pais: 203 }, 'n');
  const LOCAL = stored(companyClient(), 'l');

  it('mismo país e ID impositivo, sin espacios ni guiones y en mayúsculas', () => {
    expect(findSameForeignClient([LOCAL, X_LTD], { idImpositivo: 'GB000TEST', nombre: 'Otro', pais: 212 })).toBe(X_LTD);
    expect(findSameForeignClient([X_LTD], { idImpositivo: 'GB000TEST', pais: 203 })).toBeUndefined();
    expect(findSameForeignClient([X_LTD], { idImpositivo: 'OTRO', nombre: 'X Ltd', pais: 212 })).toBeUndefined();
  });

  it('sin ID impositivo: mismo país y nombre (sin tildes ni mayúsculas), y el CUIT del país si lo tiene', () => {
    const withCuit = stored({ cuitPais: '55000002126', nombre: 'Y Ltd', pais: 212 }, 'y');

    expect(findSameForeignClient([NO_TAX_ID], { nombre: 'nandu imports', pais: 203 })).toBe(NO_TAX_ID);
    expect(findSameForeignClient([withCuit], { cuitPais: '55000002126', nombre: 'y ltd', pais: 212 })).toBe(withCuit);
    expect(findSameForeignClient([withCuit], { cuitPais: '50000000000', nombre: 'y ltd', pais: 212 })).toBeUndefined();
  });

  // Decidido el 20/12: con ID impositivo en uno solo de los dos, manda el nombre (antes, otra empresa).
  it('sin ID impositivo, uno guardado con ID impositivo y el mismo nombre es el mismo', () => {
    expect(findSameForeignClient([X_LTD], { nombre: 'X Ltd', pais: 212 })).toBe(X_LTD);
  });

  it('con ID impositivo distinto en los dos, otro cliente aunque tenga el mismo nombre', () => {
    expect(findSameForeignClient([X_LTD], { idImpositivo: 'OTRO-9', nombre: 'X Ltd', pais: 212 })).toBeUndefined();
  });

  it('sin ID impositivo en el nuevo, el mismo nombre con otro domicilio sigue siendo otro', () => {
    const withAddress = stored({ ...X_LTD, domicilio: '1 Main St' }, 'z');

    expect(
      findSameForeignClient([withAddress], { domicilio: '9 Other Rd', nombre: 'X Ltd', pais: 212 }),
    ).toBeUndefined();
  });

  it('sin ID impositivo, con domicilio distinto (si los dos tienen) no es el mismo', () => {
    const withAddress = stored({ domicilio: '1 Main St', nombre: 'ACME LLC', pais: 212 }, 'a');

    expect(findSameForeignClient([withAddress], { domicilio: '1  main st', nombre: 'acme llc', pais: 212 })).toBe(
      withAddress,
    );
    expect(
      findSameForeignClient([withAddress], { domicilio: '9 Other Rd', nombre: 'ACME LLC', pais: 212 }),
    ).toBeUndefined();
    expect(findSameForeignClient([withAddress], { nombre: 'ACME LLC', pais: 212 })).toBe(withAddress);
  });

  it('el país escrito por nombre se compara con el que ARCA dio al guardado; sin él, no es el mismo', () => {
    const named = stored(
      { extras: { 'arcli.pais': { codigo: 203, nombre: 'BRASIL' } }, nombre: 'ACME', pais: 203 },
      'b',
    );

    expect(findSameForeignClient([named], { nombre: 'Acme', paisNombre: 'Brasil' })).toBe(named);
    expect(findSameForeignClient([named], { nombre: 'Acme', paisNombre: 'Estados Unidos' })).toBeUndefined();
    expect(findSameForeignClient([X_LTD], { idImpositivo: 'gb-000-test', paisNombre: 'Reino Unido' })).toBeUndefined();
    expect(findSameForeignClient([X_LTD], { idImpositivo: 'gb-000-test' })).toBeUndefined();
    expect(findSameForeignClient([LOCAL], { nombre: LOCAL.nombre, pais: 212 })).toBeUndefined();
  });
});

describe('saveReceiverAsClient (después del CAE)', () => {
  it('crea el cliente si no estaba', async () => {
    const store = memoryClientStore();
    const result = await saveReceiverAsClient(store, RECEIVER);

    expect(result).toMatchObject({ client: { ...RECEIVER, id: 'cliente-1' }, kind: 'created' });
    expect(store.created).toEqual([RECEIVER]);
  });

  it('P1: si el documento ya está, devuelve ese y no cambia sus datos', async () => {
    const store = memoryClientStore([companyClient()]);
    const result = await saveReceiverAsClient(store, { ...RECEIVER, numeroDocumento: CLIENT_CUIT });

    expect(result).toMatchObject({ client: { alias: 'loro', numeroDocumento: CLIENT_CUIT }, kind: 'already-saved' });
    expect(store.calls).toEqual(['findByDocument']);
  });

  it('P1 en la E: el mismo país e ID impositivo es el mismo cliente', async () => {
    const store = memoryClientStore([foreignClient()]);
    const { idImpositivo, nombre, pais } = foreignClient();
    const result = await saveReceiverAsClient(store, { idImpositivo, nombre: `${nombre} (otro)`, pais });

    expect(result).toMatchObject({ kind: 'already-saved' });
    expect(store.created).toEqual([]);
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

/** Una base de comprobantes con esos CAE guardados, sin cliente. */
const vouchersWith = (...caes: string[]) =>
  memoryVoucherRecordStore(caes.map((cae) => ({ cae }) as StoredVoucherRecord));

describe('createClientSaver (después de guardar el comprobante)', () => {
  it('crea, vincula por el CAE y anota el último uso; un receptor repetido se crea una vez, sin aviso', async () => {
    const clients = memoryClientStore();
    const vouchers = vouchersWith('1', '2');
    const save = createClientSaver({ clients, vouchers });
    const first = await save(() => RECEIVER, '1');
    const second = await save(() => RECEIVER, '2');

    expect(savedClientLinkOf(first)).toEqual({ id: 'cliente-1', nuevo: true });
    expect(savedClientLinkOf(second)).toEqual({ id: 'cliente-1', nuevo: false });
    expect(second.repeated).toBe(true);
    expect(describeClientSaveReport(second)).toEqual([]);
    expect([...vouchers.links]).toEqual([
      ['1', 'cliente-1'],
      ['2', 'cliente-1'],
    ]);
    expect(clients.calls.filter((call) => call === 'touch')).toHaveLength(2);
  });

  it('D: uno que ya estaba: vinculado con nuevo false, último uso, sin cambiar sus datos, y el aviso de P1', async () => {
    const clients = memoryClientStore([companyClient()]);
    const saved = await createClientSaver({ clients, vouchers: vouchersWith('1') })(
      () => ({ ...RECEIVER, numeroDocumento: CLIENT_CUIT }),
      '1',
    );

    expect(savedClientLinkOf(saved)).toEqual({ alias: 'loro', id: 'cliente-1', nuevo: false });
    expect(clients.calls).toEqual(['findByDocument', 'touch']);
    expect(clients.updates).toEqual([]);
    expect(describeClientSaveReport(saved)).toEqual([
      'Ya es tu cliente loro: no se guardó de nuevo. Para cambiar sus datos: `arcli clientes editar loro`.',
    ]);
  });

  it('H5: el vínculo que no quedó y la copia diaria que no se hizo se avisan', async () => {
    const notLinked = await createClientSaver({ clients: memoryClientStore(), vouchers: vouchersWith() })(
      () => RECEIVER,
      '1',
    );

    expect(describeClientSaveReport(notLinked)).toEqual([
      'No se vinculó el comprobante con ACME S.A.: no está guardado en esta computadora o ya es de otro cliente. El cliente quedó guardado.',
    ]);

    const withBackup = await createClientSaver({
      clients: memoryClientStore(),
      vouchers: { linkClient: async () => ({ backupFailed: { reason: 'disk-full' }, linked: true }) },
    })(() => RECEIVER, '1');

    expect(describeClientSaveReport(withBackup)).toEqual([
      expect.stringMatching(/^Se guardó, pero no se pudo hacer la copia diaria/),
    ]);
  });

  it('H7: si armar los datos tira, es failed y no tira', async () => {
    const saved = await createClientSaver({ clients: memoryClientStore() })(() => {
      throw new Error('dato raro');
    }, '1');

    expect(saved.result).toMatchObject({ kind: 'failed' });
  });

  it('H6: con la base tomada, el resto del lote se saltea con un solo aviso', async () => {
    const clients = memoryClientStore();
    const locked = new LocalDataError('locked', 'database is locked');
    const save = createClientSaver({ clients: { ...clients, create: () => Promise.reject(locked) } });
    const results = [await save(() => RECEIVER, '1'), await save(() => RECEIVER, '2'), await save(() => RECEIVER, '3')];

    expect(results.map(({ result }) => result.kind)).toEqual(['failed', 'skipped', 'skipped']);
    expect(clients.calls.filter((call) => call === 'findByDocument')).toHaveLength(1);
    expect(describeSavedClientUses(results.map((savedClientSave) => ({ savedClientSave })))).toEqual([
      { text: expect.stringMatching(/^No se pudo guardar el cliente \(/) },
      {
        text: 'Tampoco se intentó guardar el receptor de 2 comprobantes más: la base de clientes sigue sin poder usarse. Lo emitido no cambia.',
      },
    ]);
  });

  it('Ctrl+C: avisa que guarda (onSaving) y, si se dejó de esperar, no crea, vincula ni anota después', async () => {
    let abandon: () => void = () => undefined;
    let answerLookup: () => void = () => undefined;
    const abandoned = new Promise<void>((resolve) => {
      abandon = resolve;
    });
    const clients = memoryClientStore();
    const vouchers = vouchersWith('1');
    const saving: boolean[] = [];
    const save = createClientSaver(
      {
        clients: {
          ...clients,
          findByDocument: (document) =>
            new Promise((resolve) => {
              answerLookup = () => resolve(clients.findByDocument(document));
            }),
        },
        vouchers,
      },
      { abandoned, onSaving: (value) => saving.push(value) },
    );
    const pending = save(() => RECEIVER, '1');

    expect(saving).toEqual([true]);
    abandon();

    expect((await pending).result).toMatchObject({ kind: 'failed' });
    expect(saving).toEqual([true, false]);

    // La base contesta después del aviso: ya no se crea ni se vincula.
    answerLookup();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(clients.created).toEqual([]);
    expect(vouchers.calls).toEqual([]);
    expect(await save(() => RECEIVER, '2')).toMatchObject({ result: { kind: 'failed' } });
  });

  it('C: con Ctrl+C se deja de esperar a la base de clientes', async () => {
    let abandon: () => void = () => undefined;
    const abandoned = new Promise<void>((resolve) => {
      abandon = resolve;
    });
    const save = createClientSaver(
      { clients: { ...memoryClientStore(), create: () => new Promise(() => undefined) } },
      { abandoned },
    );
    const pending = save(() => RECEIVER, '1');

    abandon();

    expect((await pending).result).toMatchObject({ kind: 'failed' });
  });

  it('clienteGuardado del --json: nuevo solo al guardar el receptor', () => {
    expect(serializeSavedClientLink({ id: 'a', nuevo: true })).toEqual({ alias: null, id: 'a', nuevo: true });
    expect(serializeSavedClientLink({ alias: 'loro', id: 'a' })).toEqual({ alias: 'loro', id: 'a' });
  });
});

describe('los avisos de stderr', () => {
  it('el guardado que falla y el comprobante que no quedó guardado; lo emitido no cambia', () => {
    expect(describeClientSaveReport({ result: { error: new Error('database is locked'), kind: 'failed' } })).toEqual([
      'No se pudo guardar el cliente (database is locked): lo emitido no cambia.',
    ]);
    expect(describeClientSaveReport({ result: { kind: 'voucher-not-saved' } })).toEqual([
      'No se guardó el receptor como cliente: el comprobante no quedó guardado en esta computadora y no hay con qué vincularlo. Lo emitido no cambia.',
    ]);
  });

  it('B: un comprobante del lote salteado, con su atajo y número', () => {
    expect(
      describeSavedClientUses([
        { savedClientSkipped: 'consumidor-final', voucherKind: { shortcut: 'fc' }, voucherNumber: 43 },
      ]),
    ).toEqual([{ text: 'fc 43: no se guardó el receptor como cliente: es un consumidor final sin documento.' }]);
  });
});

describe('el asistente: lookupClientToOffer y saveEmittedClient', () => {
  it('lookupClientToOffer: el guardado por documento o del exterior, o que la base no se lee; nunca tira', async () => {
    const store = memoryClientStore([companyClient(), foreignClient()]);
    const { idImpositivo, pais } = foreignClient();

    expect(await lookupClientToOffer(store, { numeroDocumento: CLIENT_CUIT })).toMatchObject({
      kind: 'read',
      saved: { alias: 'loro' },
    });
    expect(await lookupClientToOffer(store, { numeroDocumento: OTHER_CLIENT_CUIT })).toEqual({ kind: 'read' });
    expect(await lookupClientToOffer(store, { idImpositivo, nombre: 'Otro nombre', pais })).toMatchObject({
      saved: { alias: foreignClient().alias },
    });
    expect(await lookupClientToOffer(store, { nombre: 'Nadie', pais: 203 })).toEqual({ kind: 'read' });
    expect(await lookupClientToOffer({ ...store, list: () => Promise.reject(new Error('dañada')) }, {})).toEqual({
      kind: 'unreadable',
    });
  });

  it('guarda, vincula el comprobante ya guardado por su CAE y anota el último uso', async () => {
    const clients = memoryClientStore();
    const vouchers = vouchersWith('86400940834693');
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
