import { describe, expect, it } from 'vitest';

import { serializeError } from '../../../lib/errors/serialize-error';
import { memoryClientStore } from '../../../testing/client-stores';
import { memoryVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { toLocalDataAppError } from '../../local-data/local-data-app-errors';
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
  isVoucherLinkable,
  resolveSaveClientRequest,
  saveReceiverAsClient,
} from '../client-to-save';
import { describeClientSaveReport } from '../client-warnings.presenter';

import { CLIENT_CUIT, companyClient, foreignClient, OTHER_CLIENT_CUIT } from './client-store.fixtures';

/**
 * Guardar el receptor como cliente (CLIENTES-1 PR 5), lo que dejó sin fijar Stryker en la 2.7: los mensajes enteros
 * (con la sugerencia y el campo) según de dónde vino el pedido, y los bordes del guardado después del CAE (la base
 * tomada a través del error del CLI, el Ctrl+C con un `create` en curso, el último uso que falla). Datos ficticios.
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

const vouchersWith = (...caes: string[]) =>
  memoryVoucherRecordStore(caes.map((cae) => ({ cae }) as StoredVoucherRecord));

describe('los errores nombran de dónde vino el pedido, con su sugerencia', () => {
  it('un alias inválido en --guardar-cliente sugiere el flag con alias o sin él', () => {
    expect(failureOf(() => resolveSaveClientRequest({ flag: '12345' }))).toMatchObject({
      detalles: { campo: 'guardarCliente' },
      sugerencia:
        'Usá un nombre corto para reconocerlo, como `--guardar-cliente=acme`, o `--guardar-cliente` sin alias.',
    });
  });

  it('un alias inválido en la clave guardarCliente la nombra y sugiere un texto o true', () => {
    expect(failureOf(() => resolveSaveClientRequest({ file: '12345' }))).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      detalles: { campo: 'guardarCliente' },
      error: expect.stringMatching(/^El alias de la clave `guardarCliente` de `--cargar` no puede/),
      sugerencia: 'Usá un nombre corto para reconocerlo, como "acme", o `true` sin alias.',
    });
  });

  it('la clave guardarCliente con --cliente: la frase empieza en mayúscula', () => {
    expect(
      failureOf(() => assertNotWithSavedClient({ cliente: 'loro', from: 'file', guardarCliente: 'acme' })),
    ).toEqual({
      codigo: 'INPUT_VALIDATION_ERROR',
      detalles: { campo: 'guardarCliente' },
      error:
        'La clave `guardarCliente` de `--cargar` y `--cliente` juntos no: el cliente de `--cliente` ya está guardado.',
      sugerencia: 'Dejá `--cliente` para facturarle al guardado, o sacalo y escribí el receptor para guardarlo.',
    });
  });

  it('un --cliente en blanco no es un cliente: guardar el receptor sigue valiendo', () => {
    expect(() => assertNotWithSavedClient({ cliente: '  ', from: 'flag', guardarCliente: true })).not.toThrow();
  });

  it('una nota sobre un asociado: la sugerencia y el campo', () => {
    expect(
      failureOf(() => assertSaveClientApplies({ from: 'flag' }, { hasAssociatedVoucher: true, savedClient: false })),
    ).toMatchObject({
      detalles: { campo: 'guardarCliente' },
      error: expect.stringContaining('no lleva `--guardar-cliente`.'),
      sugerencia: 'Sacá el pedido de guardar el cliente, o emitila por período.',
    });
  });

  it('el alias de otro cliente: la sugerencia y el campo', () => {
    const saved = [{ ...companyClient(), createdAt: '', id: 'a', updatedAt: '' }] as StoredClient[];

    expect(failureOf(() => assertSaveClientAliasFree({ alias: 'loro', from: 'file' }, saved, undefined))).toMatchObject(
      {
        detalles: { campo: 'guardarCliente' },
        error:
          'El alias "loro" de la clave `guardarCliente` de `--cargar` ya es de otro cliente (Distribuidora Ñandú SRL).',
        sugerencia: 'Usá otro alias, o `--guardar-cliente` sin alias.',
      },
    );
  });
});

describe('findSameForeignClient: cuándo un receptor del exterior no es el guardado', () => {
  const stored = (data: ClientData) => ({ ...data, createdAt: '', id: 'g', updatedAt: '' }) as StoredClient;
  const Y_LTD = stored({ cuitPais: '55000002126', domicilio: '1 Main St', nombre: 'Y Ltd', pais: 212 });

  it('sin ID impositivo, otro nombre del mismo país no es el mismo', () => {
    expect(findSameForeignClient([Y_LTD], { nombre: 'Z Ltd', pais: 212 })).toBeUndefined();
  });

  it('sin ID impositivo, el mismo nombre con espacios de más es el mismo', () => {
    expect(findSameForeignClient([Y_LTD], { nombre: '  y ltd ', pais: 212 })).toBe(Y_LTD);
  });

  it('el receptor sin CUIT del país, o el guardado sin domicilio, no impiden reconocerlo', () => {
    const noAddress = stored({ nombre: 'Y Ltd', pais: 212 });

    expect(findSameForeignClient([Y_LTD], { domicilio: '1 Main St', nombre: 'Y Ltd', pais: 212 })).toBe(Y_LTD);
    expect(findSameForeignClient([noAddress], { domicilio: '9 Other Rd', nombre: 'Y Ltd', pais: 212 })).toBe(noAddress);
  });

  // Decidido el 20/12: con ID impositivo en uno solo de los dos, manda el nombre, como con el CUIT del país.
  it('con ID impositivo, uno guardado sin ID impositivo con el mismo nombre es el mismo; con otro nombre, no', () => {
    expect(findSameForeignClient([Y_LTD], { idImpositivo: 'US-1', nombre: 'Y Ltd', pais: 212 })).toBe(Y_LTD);
    expect(findSameForeignClient([Y_LTD], { idImpositivo: 'US-1', nombre: 'Z Ltd', pais: 212 })).toBeUndefined();
  });

  it('sin país ni nombre del receptor, ninguno (y no se rompe con un guardado que tiene el nombre de su país)', () => {
    const named = stored({
      extras: { 'arcli.pais': { codigo: 212, nombre: 'ESTADOS UNIDOS' } },
      nombre: 'Y Ltd',
      pais: 212,
    });

    expect(findSameForeignClient([named], { nombre: 'Y Ltd' })).toBeUndefined();
    expect(findSameForeignClient([named], { pais: 212 })).toBeUndefined();
  });
});

describe('saveReceiverAsClient: los bordes de la base', () => {
  it('una base sin create ni findByDocument (solo para el último uso): no se guarda y el aviso lo dice', async () => {
    const result = await saveReceiverAsClient({ touch: async () => undefined }, RECEIVER);

    expect(describeClientSaveReport({ result })).toEqual([
      'No se pudo guardar el cliente (no hay base de clientes para guardar el cliente): lo emitido no cambia.',
    ]);
  });

  it('del exterior con una base que no lista: lo crea sin buscar parecidos', async () => {
    const { create, findByDocument } = memoryClientStore([foreignClient()]);
    const { idImpositivo, nombre, pais } = foreignClient();

    expect(await saveReceiverAsClient({ create, findByDocument }, { idImpositivo, nombre, pais })).toMatchObject({
      kind: 'created',
    });
  });

  it('el documento tomado en el medio, pero sin encontrarlo después: es failed con ese error, no "ya estaba"', async () => {
    const taken = clientAlreadyExistsError('documento');
    const store = { ...memoryClientStore(), create: () => Promise.reject(taken) };

    expect(await saveReceiverAsClient(store, RECEIVER)).toEqual({ error: taken, kind: 'failed' });
  });
});

describe('createClientSaver: el lote después de una falla', () => {
  /** El error de la base como lo arma el CLI (`LOCAL_DATA_ERROR`, con el `LocalDataError` de causa). */
  const fromCli = (reason: LocalDataError['reason']) =>
    toLocalDataAppError(new LocalDataError(reason, 'sqlite dijo que no'), 'read');

  const kindsAfter = async (error: unknown) => {
    const clients = memoryClientStore();
    const save = createClientSaver({ clients: { ...clients, create: () => Promise.reject(error) } });
    const results = [await save(() => RECEIVER, '1'), await save(() => RECEIVER, '2')];

    return results.map(({ result }) => result.kind);
  };

  it('la base tomada a través del error del CLI: el resto se saltea', async () => {
    expect(await kindsAfter(fromCli('locked'))).toEqual(['failed', 'skipped']);
  });

  it('una falla que se arregla sola (dañada) o que no es de la base: el siguiente se intenta', async () => {
    expect(await kindsAfter(fromCli('damaged'))).toEqual(['failed', 'failed']);
    expect(await kindsAfter(new LocalDataError('damaged', 'dañada'))).toEqual(['failed', 'failed']);
    expect(await kindsAfter(new Error('algo raro'))).toEqual(['failed', 'failed']);
  });

  it('un error con causa circular no cuelga el lote: no es de la base y el siguiente se intenta', async () => {
    const circular = new Error('vuelta');

    circular.cause = circular;

    expect(await kindsAfter(circular)).toEqual(['failed', 'failed']);
  });

  it('si armar los datos tira, el aviso nombra ese error', async () => {
    const saved = await createClientSaver({ clients: memoryClientStore() })(() => {
      throw new Error('dato raro');
    }, '1');

    expect(describeClientSaveReport(saved)).toEqual([
      'No se pudo guardar el cliente (dato raro): lo emitido no cambia.',
    ]);
  });

  it('un cliente que ya estaba antes del lote: el aviso de P1 sale en cada comprobante', async () => {
    const save = createClientSaver({ clients: memoryClientStore([companyClient()]), vouchers: vouchersWith('1', '2') });
    const build = () => ({ ...RECEIVER, numeroDocumento: CLIENT_CUIT });
    const results = [await save(build, '1'), await save(build, '2')];

    expect(results.map((save) => describeClientSaveReport(save))).toEqual([
      ['Ya es tu cliente loro: no se guardó de nuevo. Para cambiar sus datos: `arcli clientes editar loro`.'],
      ['Ya es tu cliente loro: no se guardó de nuevo. Para cambiar sus datos: `arcli clientes editar loro`.'],
    ]);
  });

  it('si no se pudo anotar el último uso, se avisa y el cliente quedó guardado', async () => {
    const clients = memoryClientStore();
    const saved = await createClientSaver({
      clients: { ...clients, touch: () => Promise.reject(new Error('disco lleno')) },
      vouchers: vouchersWith('1'),
    })(() => RECEIVER, '1');

    expect(describeClientSaveReport(saved)).toEqual([
      'No se pudo anotar el último uso del cliente (disco lleno): el cliente quedó guardado.',
    ]);
  });
});

describe('createClientSaver: sin base de comprobantes ni último uso', () => {
  it('guarda el cliente sin vincular ni anotar el uso, y no avisa fallas que no hubo', async () => {
    const { create, findByDocument } = memoryClientStore();
    const saved = await createClientSaver({ clients: { create, findByDocument } })(() => RECEIVER, '1');

    expect(saved).toEqual({
      result: { client: expect.objectContaining({ numeroDocumento: OTHER_CLIENT_CUIT }), kind: 'created' },
    });
    expect(describeClientSaveReport(saved)).toEqual([]);
  });
});

describe('createClientSaver: Ctrl+C', () => {
  function abandonable() {
    let abandon: () => void = () => undefined;
    const abandoned = new Promise<void>((resolve) => {
      abandon = resolve;
    });

    return { abandon, abandoned };
  }

  it('el aviso dice que se dejó de esperar a la base', async () => {
    const { abandon, abandoned } = abandonable();
    const save = createClientSaver(
      { clients: { ...memoryClientStore(), create: () => new Promise(() => undefined) } },
      { abandoned },
    );
    const pending = save(() => RECEIVER, '1');

    abandon();

    expect(describeClientSaveReport(await pending)).toEqual([
      'No se pudo guardar el cliente (se dejó de esperar a la base de clientes): lo emitido no cambia.',
    ]);
  });

  it('un create que termina después del Ctrl+C: el cliente queda, pero no se vincula ni se anota el uso', async () => {
    const { abandon, abandoned } = abandonable();
    const clients = memoryClientStore();
    const vouchers = vouchersWith('1');
    let finishCreate: () => void = () => undefined;
    const save = createClientSaver(
      {
        clients: {
          ...clients,
          create: (data) =>
            new Promise((resolve) => {
              finishCreate = () => resolve(clients.create(data));
            }),
        },
        vouchers,
      },
      { abandoned },
    );
    const pending = save(() => RECEIVER, '1');

    await new Promise((resolve) => setTimeout(resolve, 0));
    abandon();
    await pending;
    finishCreate();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(clients.created).toEqual([RECEIVER]);
    expect(vouchers.calls).toEqual([]);
    expect(clients.calls).not.toContain('touch');
  });

  it('después del Ctrl+C, el comprobante siguiente no toca la base de clientes', async () => {
    const { abandon, abandoned } = abandonable();
    const clients = memoryClientStore();
    const save = createClientSaver({ clients, vouchers: vouchersWith('1', '2') }, { abandoned });

    abandon();
    await abandoned;
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(await save(() => RECEIVER, '2')).toMatchObject({ result: { kind: 'failed' } });
    expect(clients.calls).toEqual([]);
  });
});

describe('isVoucherLinkable: solo un comprobante que quedó guardado con ese CAE', () => {
  it.each([
    ['guardado', { kind: 'saved' }, true],
    ['reemplazando a otro', { kind: 'replaced' }, true],
    ['ya estaba', { kind: 'already-saved' }, true],
    ['ya estaba, pero lo reemplazó otro', { kind: 'already-saved', replacedBy: 'x' }, false],
    ['falló', { kind: 'failed', reason: 'locked' }, false],
    ['sin base', undefined, false],
  ])('%s', (_name, report, linkable) => {
    expect(isVoucherLinkable(report as Parameters<typeof isVoucherLinkable>[0])).toBe(linkable);
  });
});
