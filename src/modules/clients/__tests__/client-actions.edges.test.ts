import { describe, expect, it, vi } from 'vitest';

import { AppError } from '../../../lib/errors/app-error';
import { serializeError } from '../../../lib/errors/serialize-error';
import { memoryClientStore } from '../../../testing/client-stores';
import type { PadronGateway } from '../../padron/padron';
import { editClient, findClient } from '../client-actions';
import type { ClientPadronOptions } from '../client-padron';

import { companyClient, foreignClient, OTHER_CLIENT_CUIT, personClient } from './client-store.fixtures';

/**
 * Los casos de uso de `arcli clientes` (CLIENTES-1 PR 2), lo que dejó sin fijar Stryker en la 2.7: los parecidos de
 * `CLIENT_NOT_FOUND`, los errores de `editar` enteros y el padrón con un documento nuevo. Datos ficticios.
 */

async function failureOf(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    return serializeError(error);
  }

  throw new Error('no falló');
}

function padron(): { gateway: PadronGateway; options: ClientPadronOptions } {
  const gateway: PadronGateway = { getTaxpayer: vi.fn(async () => null) };

  return {
    gateway,
    options: {
      clock: { now: () => new Date('2026-12-04T15:00:00.000Z') },
      enabled: true,
      environment: 'produccion',
      gateway: () => gateway,
    },
  };
}

describe('findClient: lo que no está', () => {
  it('el error nombra lo escrito sin espacios de más', async () => {
    expect(await failureOf(() => findClient(memoryClientStore([companyClient()]), ' globex '))).toMatchObject({
      error: 'No hay un cliente guardado con "globex".',
    });
  });

  it('en blanco: sin parecidos, aunque haya guardados', async () => {
    const store = memoryClientStore([companyClient(), personClient()]);

    expect(await failureOf(() => findClient(store, '  '))).toMatchObject({
      sugerencia: 'Mirá los guardados con `arcli clientes`.',
    });
  });

  it('un parecido sin alias ni documento va solo con su nombre, junto a los que sí tienen', async () => {
    const store = memoryClientStore([personClient({ nombre: 'Acme Pérez' }), foreignClient({ alias: undefined })]);

    expect((await failureOf(() => findClient(store, 'acme'))).sugerencia).toBe(
      'Parecidos: Acme Pérez (12.345.678), Acme Inc.. Usá lo que va entre paréntesis.',
    );
  });

  it('un parecido que se llama como su alias no lo repite entre paréntesis', async () => {
    const store = memoryClientStore([foreignClient({ alias: 'acme', nombre: undefined })]);

    expect((await failureOf(() => findClient(store, 'acm'))).sugerencia).toBe(
      'Mirá los guardados con `arcli clientes`.',
    );
  });

  it('un error de la base no es "no está": sale como vino', async () => {
    const unreadable = new AppError('La base de clientes está dañada.', { code: 'LOCAL_DATA_ERROR' });
    const store = { ...memoryClientStore([companyClient()]), resolve: () => Promise.reject(unreadable) };

    await expect(findClient(store, 'loro')).rejects.toBe(unreadable);
  });
});

describe('editClient: los errores, enteros', () => {
  it('sin nada que cambiar: qué se puede pasar', async () => {
    expect(
      await failureOf(() => editClient(memoryClientStore([companyClient()]), 'loro', {}, { padron: padron().options })),
    ).toMatchObject({
      error: 'No hay nada para cambiar.',
      sugerencia:
        'Pasá el dato nuevo (`--telefono`, `--email`…), un valor habitual (`--concepto`, `--moneda`…), uno para vaciar (`--sin-telefono`, `--sin-moneda`…) o `--padron`.',
    });
  });

  it('--padron con un cliente sin CUIT: por qué y qué hacer', async () => {
    const store = memoryClientStore([personClient({ alias: 'juan' })]);

    expect(
      await failureOf(() => editClient(store, 'juan', {}, { padron: padron().options, refreshFromPadron: true })),
    ).toMatchObject({
      error: 'El padrón se consulta por CUIT, y este cliente no tiene.',
      sugerencia: 'Completá los datos a mano.',
    });
  });

  it('--padron con un CUIT nuevo en la misma corrida consulta el nuevo', async () => {
    const { gateway, options } = padron();

    await editClient(
      memoryClientStore([personClient({ alias: 'juan' })]),
      'juan',
      { cuit: OTHER_CLIENT_CUIT },
      { padron: options, refreshFromPadron: true },
    ).catch(() => undefined);

    expect(gateway.getTaxpayer).toHaveBeenCalledWith(Number(OTHER_CLIENT_CUIT));
  });
});
