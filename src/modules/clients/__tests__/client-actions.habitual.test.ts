import { describe, expect, it, vi } from 'vitest';

import { InputValidationError } from '../../../lib/errors/app-error';
import { memoryClientStore } from '../../../testing/client-stores';
import { addClient, editClient } from '../client-actions';
import type { ClientPadronOptions } from '../client-padron';

import { CLIENT_CUIT, companyClient, foreignClient } from './client-store.fixtures';

/**
 * Los valores habituales en `clientes agregar` y `editar`: lo que llega a la base (`valoresPorDefecto`, con las claves
 * de `--cargar` en la familia del cliente) y los errores de entrada.
 */

const NO_PADRON: ClientPadronOptions = {
  clock: { now: () => new Date('2026-12-07T15:00:00Z') },
  enabled: false,
  environment: 'testing',
  gateway: () => {
    throw new Error('no se consulta el padrón');
  },
};
const OPTIONS = { padron: NO_PADRON };

describe('clientes agregar con valores habituales', () => {
  it('un cliente de acá los guarda en abc, ya normalizados', async () => {
    const store = memoryClientStore();
    const { client } = await addClient(
      store,
      {
        cuit: CLIENT_CUIT,
        habitual: { alicuotaIva: 'general', codigoMoneda: 'usd', concepto: 'ps', condicionVenta: 'Contado' },
        nombre: 'Loro SA',
      },
      OPTIONS,
    );

    expect(client.valoresPorDefecto).toEqual({
      abc: { alicuotaIva: '21', codigoMoneda: 'USD', concepto: 'productos-servicios', condicionVenta: 'Contado' },
    });
  });

  it('uno del exterior, en e', async () => {
    const store = memoryClientStore();
    const { client } = await addClient(
      store,
      {
        habitual: { codigoMoneda: 'EUR', formaPago: 'Transferencia', idioma: '2', incoterm: 'fob', tipoExpo: '1' },
        nombre: 'Acme Inc.',
        paisDestino: '212',
      },
      OPTIONS,
    );

    expect(client.valoresPorDefecto).toEqual({
      e: { codigoMoneda: 'EUR', formaPago: 'Transferencia', idioma: 2, incoterm: 'FOB', tipoExpo: 1 },
    });
  });

  it('un valor de la otra familia no guarda nada', async () => {
    const store = memoryClientStore();

    await expect(
      addClient(store, { cuit: CLIENT_CUIT, habitual: { incoterm: 'FOB' }, nombre: 'Loro SA' }, OPTIONS),
    ).rejects.toThrow(InputValidationError);
    expect(await store.list()).toEqual([]);
  });

  it('un valor de la otra familia corta antes de la tabla de países y del padrón', async () => {
    const countries = vi.fn(async () => []);
    const gateway = vi.fn(() => {
      throw new Error('no se consulta el padrón');
    });

    await expect(
      addClient(
        memoryClientStore(),
        { habitual: { concepto: 'servicios' }, nombre: 'Acme Inc.', paisDestino: 'Estados Unidos' },
        { countries, padron: { ...NO_PADRON, enabled: true, environment: 'produccion', gateway } },
      ),
    ).rejects.toThrow('`--concepto` es un valor habitual de A, B y C');
    await expect(
      addClient(
        memoryClientStore(),
        { cuit: CLIENT_CUIT, habitual: { incoterm: 'FOB' } },
        { padron: { ...NO_PADRON, enabled: true, environment: 'produccion', gateway } },
      ),
    ).rejects.toThrow('`--incoterm` es un valor habitual de la factura E');
    expect(countries).not.toHaveBeenCalled();
    expect(gateway).not.toHaveBeenCalled();
  });

  it('sin valores habituales, no guarda la clave', async () => {
    const { client } = await addClient(memoryClientStore(), { cuit: CLIENT_CUIT, nombre: 'Loro SA' }, OPTIONS);

    expect(client.valoresPorDefecto).toBeUndefined();
  });
});

describe('clientes editar con valores habituales', () => {
  const saved = companyClient({ valoresPorDefecto: { abc: { codigoMoneda: 'DOL', concepto: 'servicios' } } });

  it('cambia uno y deja los demás', async () => {
    const store = memoryClientStore([saved]);
    const { client } = await editClient(store, 'loro', { habitual: { alicuotaIva: '10.5' } }, OPTIONS);

    expect(client.valoresPorDefecto).toEqual({
      abc: { alicuotaIva: '10.5', codigoMoneda: 'DOL', concepto: 'servicios' },
    });
  });

  it('vaciarlos todos deja la columna vacía, y alcanza como cambio', async () => {
    const store = memoryClientStore([saved]);
    const { client } = await editClient(store, 'loro', { clearHabitual: ['codigoMoneda', 'concepto'] }, OPTIONS);

    expect(client.valoresPorDefecto).toBeUndefined();
    expect(store.updates.at(-1)?.changes).toEqual({ valoresPorDefecto: null });
  });

  it('otro dato sin tocar los habituales no los cambia', async () => {
    const store = memoryClientStore([saved]);

    await editClient(store, 'loro', { telefono: '11 5555-6666' }, OPTIONS);

    expect(store.updates.at(-1)?.changes).toEqual({ telefono: '11 5555-6666' });
  });

  it('la familia es la del cliente como queda: uno del exterior guarda en e', async () => {
    const store = memoryClientStore([foreignClient()]);
    const { client } = await editClient(store, 'acme-us', { habitual: { incoterm: 'CIF' } }, OPTIONS);

    expect(client.valoresPorDefecto).toEqual({ e: { incoterm: 'CIF' } });
    await expect(editClient(store, 'acme-us', { habitual: { concepto: 'servicios' } }, OPTIONS)).rejects.toThrow(
      '`--concepto` es un valor habitual de A, B y C, y este cliente es del exterior: se le factura con la E.',
    );
  });

  it('a uno del exterior se le suma un CUIT con valores de A, B y C en el mismo cambio: van a abc', async () => {
    const store = memoryClientStore([foreignClient()]);
    const { client } = await editClient(
      store,
      'acme-us',
      { cuit: CLIENT_CUIT, habitual: { alicuotaIva: '21', concepto: 'servicios' } },
      OPTIONS,
    );

    expect(client.valoresPorDefecto).toEqual({ abc: { alicuotaIva: '21', concepto: 'servicios' } });
  });

  it('uno sin documento ni país es de acá: sin país escrito no pasa a la E', async () => {
    const store = memoryClientStore([{ alias: 'kiosco', nombre: 'Kiosco Ñandú' }]);
    const { client } = await editClient(store, 'kiosco', { habitual: { concepto: 'servicios' } }, OPTIONS);

    expect(client.valoresPorDefecto).toEqual({ abc: { concepto: 'servicios' } });
  });

  it('a uno del exterior se le suma un CUIT con un valor de la E: es de la otra familia', async () => {
    await expect(
      editClient(
        memoryClientStore([foreignClient()]),
        'acme-us',
        { cuit: CLIENT_CUIT, habitual: { incoterm: 'CIF' } },
        OPTIONS,
      ),
    ).rejects.toThrow('`--incoterm` es un valor habitual de la factura E, y este cliente no es del exterior.');
  });
});
