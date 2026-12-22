import { describe, expect, it, vi } from 'vitest';

import { serializeError } from '../../../lib/errors/serialize-error';
import { memoryClientStore } from '../../../testing/client-stores';
import { findExistingClient, updateExistingClient } from '../client-actions';
import type { ClientPadronOptions } from '../client-padron';

import { CLIENT_CUIT, CLIENT_DNI, companyClient, foreignClient, personClient } from './client-store.fixtures';

/**
 * Agregar un cliente que ya está, en el núcleo: `findExistingClient` encuentra el guardado y lo que el nuevo trae
 * distinto, y `updateExistingClient` pasa al guardado todo eso o solo lo elegido, sin borrar lo que el nuevo no trae.
 * Lo que se pregunta es del comando y del asistente. Datos ficticios.
 */

/** El padrón no se consulta al comparar ni al actualizar: si se llama, el test falla. */
const gateway = vi.fn(() => {
  throw new Error('no se consulta el padrón');
});
const padron: ClientPadronOptions = {
  clock: { now: () => new Date('2026-12-19T15:00:00Z') },
  enabled: true,
  environment: 'produccion',
  gateway,
};
const OPTIONS = { padron };

async function failureOf(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    return serializeError(error);
  }

  throw new Error('no falló');
}

/** El CUIT de `companyClient()` con otro domicilio y un teléfono que el guardado no tiene. */
const AGAIN = {
  cuit: CLIENT_CUIT,
  domicilio: 'Av. Corrientes 1000, CABA',
  nombre: 'Distribuidora Ñandú SRL',
  telefono: '11 5555-6666',
};

describe('findExistingClient', () => {
  it('con el mismo CUIT: el guardado y solo lo distinto, también lo que el guardado no tenía', async () => {
    const store = memoryClientStore([companyClient()]);
    const existing = await findExistingClient(store, AGAIN, OPTIONS);

    expect(existing?.saved).toMatchObject({ alias: 'loro', numeroDocumento: CLIENT_CUIT });
    expect(existing?.differences).toEqual([
      { campo: 'domicilio', guardado: 'Calle Falsa 123, CABA', nuevo: 'Av. Corrientes 1000, CABA' },
      { campo: 'telefono', nuevo: '11 5555-6666' },
    ]);
    expect(gateway).not.toHaveBeenCalled();
  });

  it('el mismo número como CUIL es el mismo cliente', async () => {
    const store = memoryClientStore([companyClient()]);

    expect((await findExistingClient(store, { cuil: CLIENT_CUIT }, OPTIONS))?.differences).toEqual([]);
  });

  it('uno que no está: nada', async () => {
    const store = memoryClientStore([companyClient()]);

    expect(await findExistingClient(store, { dni: CLIENT_DNI, nombre: 'Juan Pérez' }, OPTIONS)).toBeUndefined();
  });

  it('el alias del mismo cliente, escrito en mayúsculas, no es error ni diferencia', async () => {
    const store = memoryClientStore([companyClient()]);
    const existing = await findExistingClient(store, { ...AGAIN, alias: 'LORO' }, OPTIONS);

    expect(existing?.differences.map(({ campo }) => campo)).toEqual(['domicilio', 'telefono']);
  });

  it('el alias de otro cliente: el error de alias, no se compara', async () => {
    const store = memoryClientStore([companyClient(), personClient({ alias: 'juan' })]);

    expect(await failureOf(() => findExistingClient(store, { ...AGAIN, alias: 'juan' }, OPTIONS))).toMatchObject({
      codigo: 'CLIENT_ALREADY_EXISTS',
      detalles: { campo: 'alias' },
    });
  });

  it('los emails nuevos se suman a los guardados; uno que ya estaba no es diferencia', async () => {
    const store = memoryClientStore([companyClient()]);

    expect(
      (await findExistingClient(store, { cuit: CLIENT_CUIT, emails: ['COMPRAS@example.com'] }, OPTIONS))?.differences,
    ).toEqual([]);
    expect(
      (await findExistingClient(store, { cuit: CLIENT_CUIT, emails: ['ventas@example.com'] }, OPTIONS))?.differences,
    ).toEqual([
      {
        campo: 'emails',
        guardado: ['compras@example.com'],
        nuevo: ['compras@example.com', 'ventas@example.com'],
      },
    ]);
  });

  it('los valores habituales nuevos, sobre los guardados', async () => {
    const store = memoryClientStore([companyClient({ valoresPorDefecto: { abc: { concepto: 'servicios' } } })]);
    const existing = await findExistingClient(store, { cuit: CLIENT_CUIT, habitual: { codigoMoneda: 'usd' } }, OPTIONS);

    expect(existing?.differences).toEqual([
      {
        campo: 'valoresPorDefecto',
        guardado: { abc: { concepto: 'servicios' } },
        nuevo: { abc: { codigoMoneda: 'USD', concepto: 'servicios' } },
      },
    ]);
  });

  it.each([
    ['con espacios y en minúsculas', 'us 000 test'],
    ['con guiones tipográficos', 'US–000‑TEST'],
  ])('uno del exterior por su ID impositivo %s: no es diferencia; el nombre sí', async (_name, idImpositivo) => {
    const store = memoryClientStore([foreignClient()]);
    const existing = await findExistingClient(
      store,
      { idImpositivo, nombre: 'Acme Incorporated', paisDestino: '212' },
      OPTIONS,
    );

    expect(existing?.saved.alias).toBe('acme-us');
    expect(existing?.differences).toEqual([{ campo: 'nombre', guardado: 'Acme Inc.', nuevo: 'Acme Incorporated' }]);
  });

  it('uno del exterior con el país escrito por nombre: se resuelve con la tabla de ARCA', async () => {
    const store = memoryClientStore([foreignClient({ idImpositivo: undefined })]);
    const countries = vi.fn(async () => [{ code: 212, name: 'ESTADOS UNIDOS' }]);
    const existing = await findExistingClient(
      store,
      { nombre: 'ACME INC.', paisDestino: 'Estados Unidos', telefono: '+1 305 555 0100' },
      { countries },
    );

    expect(existing?.saved.alias).toBe('acme-us');
    expect(existing?.differences.map(({ campo }) => campo)).toEqual(['nombre', 'telefono']);
  });

  it('el mismo nombre en otro país: nada', async () => {
    const store = memoryClientStore([foreignClient({ idImpositivo: undefined })]);

    expect(await findExistingClient(store, { nombre: 'Acme Inc.', paisDestino: '203' }, OPTIONS)).toBeUndefined();
  });
});

describe('updateExistingClient', () => {
  it('sin elegir: pasa todo lo distinto y deja lo que el nuevo no trae', async () => {
    const store = memoryClientStore([companyClient()]);
    const existing = await findExistingClient(store, { ...AGAIN, emails: ['ventas@example.com'] }, OPTIONS);
    const result = await updateExistingClient(store, existing!, OPTIONS);

    expect(store.updates).toEqual([
      {
        changes: {
          domicilio: 'Av. Corrientes 1000, CABA',
          emails: ['compras@example.com', 'ventas@example.com'],
          telefono: '11 5555-6666',
        },
        id: existing!.saved.id,
      },
    ]);
    expect(result).toMatchObject({
      client: {
        alias: 'loro',
        domicilio: 'Av. Corrientes 1000, CABA',
        emails: ['compras@example.com', 'ventas@example.com'],
        nombreFantasia: 'Pájaro Azul',
        telefono: '11 5555-6666',
      },
      saved: true,
    });
    expect(store.created).toEqual([]);
    expect(gateway).not.toHaveBeenCalled();
  });

  it('con los datos elegidos: solo esos', async () => {
    const store = memoryClientStore([companyClient()]);
    const existing = await findExistingClient(store, AGAIN, OPTIONS);

    await updateExistingClient(store, existing!, { ...OPTIONS, campos: ['telefono'] });

    expect(store.updates.map(({ changes }) => changes)).toEqual([{ telefono: '11 5555-6666' }]);
  });

  it('los valores habituales elegidos, sumados a los guardados', async () => {
    const store = memoryClientStore([companyClient({ valoresPorDefecto: { abc: { concepto: 'servicios' } } })]);
    const existing = await findExistingClient(store, { cuit: CLIENT_CUIT, habitual: { codigoMoneda: 'usd' } }, OPTIONS);
    const { client } = await updateExistingClient(store, existing!, OPTIONS);

    expect(client.valoresPorDefecto).toEqual({ abc: { codigoMoneda: 'USD', concepto: 'servicios' } });
  });

  it('sin nada elegido: no guarda nada', async () => {
    const store = memoryClientStore([companyClient()]);
    const existing = await findExistingClient(store, AGAIN, OPTIONS);
    const result = await updateExistingClient(store, existing!, { ...OPTIONS, campos: [] });

    expect(result).toEqual({ client: existing!.saved, saved: false, warnings: [] });
    expect(store.updates).toEqual([]);
  });

  it('si otro ARCLI lo cambió después de compararlo: CLIENT_CHANGED, sin pisar lo suyo', async () => {
    const store = memoryClientStore([companyClient()]);
    const existing = await findExistingClient(store, AGAIN, OPTIONS);

    await store.update(
      existing!.saved.id,
      { notas: 'Del otro ARCLI' },
      { expectedUpdatedAt: existing!.saved.updatedAt },
    );

    // Con un texto de agregar: "mientras lo editabas" no es lo que pasó.
    expect(await failureOf(() => updateExistingClient(store, existing!, OPTIONS))).toMatchObject({
      codigo: 'CLIENT_CHANGED',
      error: 'Otro ARCLI cambió este cliente mientras lo comparabas: no se actualizó.',
    });
    expect(await store.resolve('loro')).toMatchObject({ domicilio: 'Calle Falsa 123, CABA', notas: 'Del otro ARCLI' });
  });

  it('con lo del padrón: guarda cuándo se consultó, como al agregar con el padrón', async () => {
    const store = memoryClientStore([companyClient()]);
    const existing = await findExistingClient(store, AGAIN, OPTIONS);
    const { client } = await updateExistingClient(store, existing!, {
      ...OPTIONS,
      padronConsultadoEl: '2026-12-20T12:00:00.000Z',
    });

    expect(client.padronConsultadoEl).toBe('2026-12-20T12:00:00.000Z');
  });

  it('uno del exterior: actualiza el guardado, sin crear otro', async () => {
    const store = memoryClientStore([foreignClient()]);
    const existing = await findExistingClient(
      store,
      { domicilio: '2 Elm St, Springfield', idImpositivo: 'US-000-TEST', nombre: 'Acme Inc.', paisDestino: '212' },
      OPTIONS,
    );

    await updateExistingClient(store, existing!, OPTIONS);

    expect(store.created).toEqual([]);
    expect(await store.list()).toEqual([
      expect.objectContaining({ alias: 'acme-us', domicilio: '2 Elm St, Springfield' }),
    ]);
  });
});
