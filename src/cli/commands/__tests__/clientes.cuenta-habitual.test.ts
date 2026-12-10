import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';

import { CLIENT_CUIT, companyClient, foreignClient } from '../../../modules/clients/__tests__/client-store.fixtures';
import { configPath } from '../../__tests__/config-keys.fixture';

import {
  type Cliente,
  failure,
  json,
  plain,
  run,
  savedCount,
  seedClients,
  storeOfTest,
  useClientsCommandFixture,
} from './clientes.fixture';

/**
 * Tests primero de "la cuenta bancaria habitual de un cliente guardado" (diseño de varias cuentas, P7), del lado de
 * `arcli clientes`: `--cuenta <nombre|CBU>` en `agregar` y `editar` guarda el **nombre** de una cuenta de la config (un
 * CBU guardado se guarda como su nombre; una que no está es un error al guardar), `--sin-cuenta` la saca, y `ver`,
 * la lista y su `--json` la muestran en `valoresHabituales.abc.cuenta`. Por el programa entero, con clientes.db y la
 * config de la carpeta del test. Lo marcado `Propuesta:` no lo fija el diseño.
 */

useClientsCommandFixture();

// CBUs de prueba (los de fce-cuenta-al-emitir.test.ts), con dígitos verificadores válidos.
const NACION = '0110599520000012345678';
const GALICIA = '0170099220000067797370';
/** Un CBU válido que no está guardado. */
const AJENO = '0720000700000001234565';

/** El cliente de empresa (loro) por el comando. */
const shown = async () => json<Cliente>(await run('clientes', 'ver', 'loro', '--json'));

beforeEach(async () => {
  // nacion (la primera: predeterminada) y galicia, con alias.
  expect((await run('config', 'agregar', 'cuenta', NACION, 'alias.nacion', '--nombre', 'nacion')).code).toBe(0);
  expect((await run('config', 'agregar', 'cuenta', GALICIA, 'alias.galicia', '--nombre', 'galicia')).code).toBe(0);
});

describe('clientes agregar --cuenta', () => {
  const ADD = ['clientes', 'agregar', '--cuit', CLIENT_CUIT, '--nombre', 'Distribuidora Ñandú SRL', '--alias', 'loro'];

  // Tests primero (cuenta habitual del cliente): pasa a it() al implementarlo.
  it.fails('por nombre: guarda el nombre en los valores habituales de A, B y C', async () => {
    const saved = json<Cliente>(await run(...ADD, '--ir-ri', '--cuenta', 'galicia', '--sin-padron', '--json'));

    expect(saved.valoresHabituales).toEqual({ abc: { cuenta: 'galicia' }, e: null });
    expect((await storeOfTest().findById(saved.id))?.valoresPorDefecto).toEqual({ abc: { cuenta: 'galicia' } });
  });

  // Tests primero (cuenta habitual del cliente): pasa a it() al implementarlo.
  it.fails.each([
    ['por su CBU', GALICIA],
    ['por su CBU, con espacios', ` ${GALICIA} `],
    // Propuesta: el nombre se busca como se guarda (minúsculas), como `--cuenta` al facturar.
    ['con mayúsculas', 'Galicia'],
  ])('%s: guarda el nombre de la cuenta, no el CBU', async (_name, cuenta) => {
    const saved = json<Cliente>(await run(...ADD, '--ir-ri', '--cuenta', cuenta, '--sin-padron', '--json'));

    expect(saved.valoresHabituales.abc).toEqual({ cuenta: 'galicia' });
  });

  // Tests primero (cuenta habitual del cliente): pasa a it() al implementarlo.
  it.fails('con los demás habituales: van todos juntos', async () => {
    const saved = json<Cliente>(
      await run(...ADD, '--ir-ri', '--concepto', 'servicios', '--cuenta', 'nacion', '--sin-padron', '--json'),
    );

    expect(saved.valoresHabituales.abc).toEqual({ concepto: 'servicios', cuenta: 'nacion' });
  });

  // Tests primero (cuenta habitual del cliente): pasa a it() al implementarlo.
  it.fails(
    'un nombre que no está guardado: INPUT_VALIDATION_ERROR con la lista, y no se guarda el cliente',
    async () => {
      const error = failure(await run(...ADD, '--ir-ri', '--cuenta', 'bna', '--sin-padron', '--json'));

      expect(error).toMatchObject({
        codigo: 'INPUT_VALIDATION_ERROR',
        detalles: { campo: 'cuenta' },
        // El mismo texto que `--cuenta` al facturar.
        error: 'No hay una cuenta guardada con el nombre bna.',
      });
      expect(error.sugerencia).toContain(`nacion (${NACION}), galicia (${GALICIA})`);
      expect(await savedCount()).toBe(0);
    },
  );

  // Tests primero (cuenta habitual del cliente): pasa a it() al implementarlo.
  it.fails(
    'un CBU que no está guardado: INPUT_VALIDATION_ERROR que dice cómo guardarlo, y no se guarda el cliente',
    async () => {
      const error = failure(await run(...ADD, '--ir-ri', '--cuenta', AJENO, '--sin-padron', '--json'));

      expect(error).toMatchObject({
        codigo: 'INPUT_VALIDATION_ERROR',
        detalles: { campo: 'cuenta' },
        error: `No hay una cuenta guardada con el CBU ${AJENO}.`,
      });
      expect(error.sugerencia).toContain('`arcli config agregar cuenta <CBU> [ALIAS]`');
      expect(await savedCount()).toBe(0);
    },
  );
});

describe('clientes editar --cuenta y --sin-cuenta', () => {
  // Tests primero (cuenta habitual del cliente): pasa a it() al implementarlo.
  it.fails('--cuenta cambia la habitual y deja los demás habituales', async () => {
    await seedClients([companyClient({ valoresPorDefecto: { abc: { concepto: 'servicios', cuenta: 'nacion' } } })]);

    const edited = json<Cliente>(await run('clientes', 'editar', 'loro', '--cuenta', GALICIA, '--json'));

    expect(edited.valoresHabituales).toEqual({ abc: { concepto: 'servicios', cuenta: 'galicia' }, e: null });
    expect((await shown()).valoresHabituales).toEqual(edited.valoresHabituales);
  });

  // Tests primero (cuenta habitual del cliente): pasa a it() al implementarlo.
  it.fails('--sin-cuenta la saca, aunque la cuenta ya no esté guardada', async () => {
    await seedClients([companyClient({ valoresPorDefecto: { abc: { concepto: 'servicios', cuenta: 'bna' } } })]);

    const edited = json<Cliente>(await run('clientes', 'editar', 'loro', '--sin-cuenta', '--json'));

    expect(edited.valoresHabituales).toEqual({ abc: { concepto: 'servicios' }, e: null });
    expect((await storeOfTest().findByAlias('loro'))?.valoresPorDefecto).toEqual({ abc: { concepto: 'servicios' } });
  });

  // Tests primero (cuenta habitual del cliente): pasa a it() al implementarlo.
  it.fails('--cuenta y --sin-cuenta juntos: el error de los demás habituales, y no cambia nada', async () => {
    await seedClients([companyClient({ valoresPorDefecto: { abc: { cuenta: 'nacion' } } })]);

    const error = failure(await run('clientes', 'editar', 'loro', '--cuenta', 'galicia', '--sin-cuenta', '--json'));

    expect(error).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      detalles: { campo: 'cuenta' },
      error: '`--sin-cuenta` y `--cuenta` juntos no: o se cambia o se vacía.',
    });
    expect((await shown()).valoresHabituales.abc).toEqual({ cuenta: 'nacion' });
  });

  // Tests primero (cuenta habitual del cliente): pasa a it() al implementarlo.
  it.fails('una cuenta que no está guardada: INPUT_VALIDATION_ERROR y queda la que tenía', async () => {
    await seedClients([companyClient({ valoresPorDefecto: { abc: { cuenta: 'nacion' } } })]);

    expect(failure(await run('clientes', 'editar', 'loro', '--cuenta', 'bna', '--json'))).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      detalles: { campo: 'cuenta' },
      error: 'No hay una cuenta guardada con el nombre bna.',
    });
    expect((await shown()).valoresHabituales.abc).toEqual({ cuenta: 'nacion' });
  });

  // Tests primero (cuenta habitual del cliente): pasa a it() al implementarlo.
  it.fails('a un cliente del exterior: INPUT_VALIDATION_ERROR, la cuenta es de A, B y C', async () => {
    await seedClients([foreignClient()]);

    expect(failure(await run('clientes', 'editar', 'acme-us', '--cuenta', 'galicia', '--json'))).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      detalles: { campo: 'cuenta' },
    });
  });
});

describe('la cuenta habitual en clientes ver y en la lista', () => {
  // Tests primero (cuenta habitual del cliente): pasa a it() al implementarlo.
  it.fails('`clientes --json` la trae en valoresHabituales.abc', async () => {
    await seedClients([companyClient({ valoresPorDefecto: { abc: { cuenta: 'galicia' } } })]);

    const { clientes } = json<{ clientes: Cliente[] }>(await run('clientes', '--json'));

    expect(clientes.map(({ valoresHabituales }) => valoresHabituales)).toEqual([
      { abc: { cuenta: 'galicia' }, e: null },
    ]);
  });

  // Propuesta: una cuenta que ya no está guardada se sigue mostrando (es lo que hay que arreglar), no se esconde como un
  // valor ilegible.
  // Tests primero (cuenta habitual del cliente): pasa a it() al implementarlo.
  it.fails('`clientes ver --json` la trae aunque ya no esté guardada', async () => {
    await seedClients([companyClient({ valoresPorDefecto: { abc: { cuenta: 'bna' } } })]);

    expect((await shown()).valoresHabituales.abc).toEqual({ cuenta: 'bna' });
  });

  // Propuesta: la fila "Cuenta bancaria" de Valores habituales, con el nombre y el CBU, como la fila de `arcli config`.
  // Tests primero (cuenta habitual del cliente): pasa a it() al implementarlo.
  it.fails('la ficha de `clientes ver` muestra la fila "Cuenta bancaria" con el nombre', async () => {
    await seedClients([companyClient({ valoresPorDefecto: { abc: { cuenta: 'galicia' } } })]);

    const { code, stderr, stdout } = await run('clientes', 'ver', 'loro');

    expect(code, stderr).toBe(0);
    expect(plain(stdout)).toMatch(/Valores habituales .*Cuenta bancaria galicia/);
  });
});

/*
 * Propuesta (duda abierta): eliminar de la config una cuenta que es la habitual de algún cliente la elimina igual, pero
 * avisa a qué clientes les queda una cuenta que ya no está y cómo arreglarlo. No se le borra al cliente (caería a la
 * predeterminada sin decirlo, que es justo lo que P7 evita) ni se frena el `config eliminar`.
 */
describe('config eliminar cuenta que es la habitual de un cliente', () => {
  // Tests primero (cuenta habitual del cliente): pasa a it() al implementarlo.
  it.fails('la elimina, avisa qué clientes la tienen y el cliente la conserva', async () => {
    await seedClients([companyClient({ valoresPorDefecto: { abc: { cuenta: 'galicia' } } })]);

    const result = await run('config', 'eliminar', 'cuenta', 'galicia', '--json');
    const { avisos } = json<{ avisos?: string[] }>(result);
    const stored = JSON.parse(readFileSync(configPath(), 'utf8')) as { cuentas?: Array<{ nombre: string }> };

    expect(stored.cuentas?.map(({ nombre }) => nombre)).toEqual(['nacion']);
    expect(avisos).toEqual([expect.stringContaining('loro')]);
    expect(avisos?.[0]).toContain('arcli clientes editar loro --cuenta');
    expect((await shown()).valoresHabituales.abc).toEqual({ cuenta: 'galicia' });
  });
});
