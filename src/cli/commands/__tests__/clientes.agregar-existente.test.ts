import type { Separator } from '@inquirer/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  CLIENT_CUIT,
  CLIENT_DNI,
  companyClient,
  foreignClient,
} from '../../../modules/clients/__tests__/client-store.fixtures';
import { stripAnsi } from '../../../ui';
import { createScript, type ScriptedAnswer } from '../../interactive/__tests__/script';
import type { Choice } from '../../interactive/prompts';

import {
  asTerminal,
  type Cliente,
  failure,
  json,
  plain,
  run,
  savedCount,
  seedClients,
  useClientsCommandFixture,
} from './clientes.fixture';

/**
 * `arcli clientes agregar` con un cliente que ya está guardado (mismo documento o, del exterior, mismo país y el mismo
 * ID impositivo o nombre): en una terminal dice que ya existe, muestra el guardado y el nuevo con las diferencias y deja
 * elegir entre actualizarlo con lo nuevo, elegir qué datos pasan o dejarlo como está. Con `--json` o sin terminal no
 * pregunta: `CLIENT_ALREADY_EXISTS`, como `clientes eliminar` con su confirmación. Un alias de otro cliente sigue siendo
 * el error de alias. Por el programa entero con clientes.db de verdad; las preguntas, con un guion estricto
 * (`createScript`), que no supone cuál de los prompts usa el comando. Datos ficticios.
 *
 * Lo que estos tests suponen y el pedido no fija:
 * - La pregunta termina en "actualizarlo?" y sus opciones empiezan con "Sí, actualizarlo", "Elegir qué datos" y "No,
 *   dejarlo".
 * - "Elegir qué datos" pregunta algo que nombra "datos", con una opción por dato distinto que empieza con su nombre
 *   ("Teléfono", "Domicilio").
 * - "Sí, actualizarlo" pasa lo que el nuevo trae distinto; lo que el nuevo no trae (alias, emails, fantasía) queda como
 *   estaba: agregar no borra datos.
 */

vi.mock('../../interactive/prompts', async (original) => {
  const actual = await original<typeof import('../../interactive/prompts')>();

  return {
    ...actual,
    askText: (message: string, options?: object) => script.askTextStep(message, options),
    askTextStep: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
    chooseManyStep: (...args: Parameters<typeof script.chooseManyStep>) => script.chooseManyStep(...args),
    chooseOne: <T>(message: string, choices: ReadonlyArray<Choice<T> | Separator>, defaultValue?: T) =>
      script.chooseStep(message, choices, defaultValue),
    chooseStep: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args),
    confirm: async (message: string, yesLabel: string, noLabel: string) =>
      (await script.chooseStep(message, [
        { name: yesLabel, value: true },
        { name: noLabel, value: false },
      ])) === true,
  };
});

let script = createScript([]);

/** La tabla de países de WSFEX, para un país escrito por nombre: cuántas veces se pide. */
const getDestinationCountries = vi.hoisted(() => vi.fn(async () => [{ code: 212, name: 'ESTADOS UNIDOS' }]));

vi.mock('../../export-voucher-gateway', () => ({ createExportVoucherGateway: () => ({ getDestinationCountries }) }));
vi.mock('../../arca-runtime', async (original) => ({
  ...(await original<typeof import('../../arca-runtime')>()),
  loadArcaRuntime: () => ({}),
}));

useClientsCommandFixture();

afterEach(() => {
  script = createScript([]);
});

/** La pregunta de qué hacer con el que ya está. */
const UPDATE = /actualizarlo\?/;
/** "Elegir qué datos actualizar": cuáles de los distintos pasan al guardado. */
const WHICH = /datos/i;

/** El guion de las preguntas del comando. */
function answering(...steps: ReadonlyArray<readonly [RegExp, ScriptedAnswer]>): void {
  script = createScript(steps);
}

/** Las opciones de la pregunta de qué hacer, sin color. */
function updateOptions(): string[] {
  const call = script.chooseStep.mock.calls.find(([message]) => UPDATE.test(stripAnsi(message)));

  return (call?.[1] ?? []).flatMap((choice) =>
    'name' in choice && typeof choice.name === 'string' ? [stripAnsi(choice.name)] : [],
  );
}

/** El guardado, por el comando. */
const view = async (ref: string) => json<Cliente>(await run('clientes', 'ver', ref, '--json'));

/** El CUIT de `companyClient()` con otro domicilio y un teléfono que el guardado no tiene, sin padrón. */
const AGAIN = [
  'clientes',
  'agregar',
  '--cuit',
  CLIENT_CUIT,
  '--nombre',
  'Distribuidora Ñandú SRL',
  '--domicilio',
  'Av. Corrientes 1000, CABA',
  '--telefono',
  '11 5555-6666',
  '--sin-padron',
] as const;

describe('arcli clientes agregar con un CUIT ya guardado, en una terminal', () => {
  it('dice que ya está, muestra el guardado y el nuevo con lo distinto, y las tres opciones', async () => {
    await seedClients([companyClient()]);
    asTerminal();
    answering([UPDATE, 'No, dejarlo']);

    const { stderr, stdout } = await run(...AGAIN);
    const shown = plain(stdout + stderr);

    expect(script.remaining(), 'no preguntó qué hacer con el que ya está').toBe(0);
    expect(shown).toContain('Ese cliente ya está guardado como Distribuidora Ñandú SRL.');
    // El domicilio, distinto: el guardado y el nuevo. El teléfono, que el guardado no tenía: el nuevo.
    expect(shown).toContain('Calle Falsa 123, CABA');
    expect(shown).toContain('Av. Corrientes 1000, CABA');
    expect(shown).toContain('11 5555-6666');
    expect(updateOptions()).toEqual([
      expect.stringMatching(/^(\S+ )?Sí, actualizarlo/),
      expect.stringMatching(/^(\S+ )?Elegir qué datos/),
      expect.stringMatching(/^(\S+ )?No, dejarlo/),
    ]);
  });

  it('"Sí, actualizarlo": el guardado queda con lo nuevo y conserva lo que el nuevo no trae', async () => {
    await seedClients([companyClient()]);
    asTerminal();
    answering([UPDATE, 'Sí, actualizarlo']);

    const result = await run(...AGAIN);

    expect(result.code, result.stderr).toBe(0);
    expect(await view('loro')).toMatchObject({
      alias: 'loro',
      domicilio: 'Av. Corrientes 1000, CABA',
      emails: ['compras@example.com'],
      nombreFantasia: 'Pájaro Azul',
      telefono: '11 5555-6666',
    });
    expect(await savedCount()).toBe(1);
  });

  it('"Elegir qué datos": pasa solo lo marcado, también uno que el guardado no tenía', async () => {
    await seedClients([companyClient()]);
    asTerminal();
    answering([UPDATE, 'Elegir qué datos'], [WHICH, ['Teléfono']]);

    const result = await run(...AGAIN);

    expect(result.code, result.stderr).toBe(0);
    expect(script.remaining(), 'no preguntó qué datos pasan').toBe(0);
    expect(await view('loro')).toMatchObject({ domicilio: 'Calle Falsa 123, CABA', telefono: '11 5555-6666' });
    expect(await savedCount()).toBe(1);
  });

  it('"No, dejarlo": no cambia nada', async () => {
    await seedClients([companyClient()]);

    const before = await view('loro');

    asTerminal();
    answering([UPDATE, 'No, dejarlo']);
    await run(...AGAIN);

    expect(script.remaining(), 'no preguntó qué hacer con el que ya está').toBe(0);
    expect(await view('loro')).toEqual(before);
    expect(await savedCount()).toBe(1);
  });

  it('"No, dejarlo" sale bien y dice que no se cambió nada', async () => {
    await seedClients([companyClient()]);
    asTerminal();
    answering([UPDATE, 'No, dejarlo']);

    const result = await run(...AGAIN);

    expect(result.code, result.stderr).toBe(0);
    expect(plain(result.stdout)).toContain('No se cambió nada.');
  });

  it('sin nada distinto: dice que coinciden, sin preguntar y sin error', async () => {
    await seedClients([companyClient()]);
    asTerminal();

    const result = await run('clientes', 'agregar', '--cuit', CLIENT_CUIT, '--domicilio', 'Calle Falsa 123, CABA');

    expect(result.code, result.stderr).toBe(0);
    expect(plain(result.stdout)).toMatch(/Los datos coinciden con los\s+guardados\./);
    expect(script.asked).toEqual([]);
  });

  it('con el alias que ya es de ese mismo cliente: lo compara, no es el error de alias', async () => {
    await seedClients([companyClient()]);
    asTerminal();
    answering([UPDATE, 'Sí, actualizarlo']);

    const result = await run(...AGAIN, '--alias', 'LORO');

    expect(result.code, result.stderr).toBe(0);
    expect((await view('loro')).telefono).toBe('11 5555-6666');
  });

  it('con el alias de otro cliente y otro documento: el error de alias, sin preguntar', async () => {
    await seedClients([companyClient()]);
    asTerminal();

    const result = await run('clientes', 'agregar', '--dni', CLIENT_DNI, '--nombre', 'Juan Pérez', '--alias', 'loro');

    expect(failure(result)).toMatchObject({ codigo: 'CLIENT_ALREADY_EXISTS', detalles: { campo: 'alias' } });
    expect(script.asked).toEqual([]);
    expect(await savedCount()).toBe(1);
  });
});

describe('arcli clientes agregar con un cliente del exterior ya guardado, en una terminal', () => {
  it('el mismo país y el mismo ID impositivo: lo compara y "Sí, actualizarlo" lo actualiza, sin duplicarlo', async () => {
    await seedClients([foreignClient()]);
    asTerminal();
    answering([UPDATE, 'Sí, actualizarlo']);

    const { code, stderr, stdout } = await run(
      'clientes',
      'agregar',
      '--nombre',
      'Acme Inc.',
      '--pais-destino',
      '212',
      '--id-impositivo',
      'US-000-TEST',
      '--domicilio',
      '2 Elm St, Springfield',
    );

    expect(code, stderr).toBe(0);
    expect(plain(stdout + stderr)).toContain('Ese cliente ya está guardado como Acme Inc.');
    expect(await savedCount()).toBe(1);
    expect((await view('acme-us')).domicilio).toBe('2 Elm St, Springfield');
  });

  it('uno nuevo con el país por nombre: la tabla de países de ARCA se pide una vez, para buscarlo y para guardarlo', async () => {
    await seedClients([foreignClient()]);
    asTerminal();
    getDestinationCountries.mockClear();

    const result = await run('clientes', 'agregar', '--nombre', 'Globex Corp.', '--pais-destino', 'Estados Unidos');

    expect(result.code, result.stderr).toBe(0);
    expect(await savedCount()).toBe(2);
    expect(getDestinationCountries).toHaveBeenCalledTimes(1);
  });

  it('con el país por nombre, uno que ya está: compara y lo actualiza', async () => {
    await seedClients([foreignClient()]);
    asTerminal();
    answering([UPDATE, 'Sí, actualizarlo']);
    getDestinationCountries.mockClear();

    const result = await run(
      'clientes',
      'agregar',
      '--nombre',
      'Acme Inc.',
      '--pais-destino',
      'Estados Unidos',
      '--id-impositivo',
      'US-000-TEST',
      '--domicilio',
      '2 Elm St, Springfield',
    );

    expect(result.code, result.stderr).toBe(0);
    expect((await view('acme-us')).domicilio).toBe('2 Elm St, Springfield');
  });

  it('el mismo país y el mismo nombre, sin ID impositivo: también lo compara; "No" no guarda otro', async () => {
    await seedClients([foreignClient({ idImpositivo: undefined })]);
    asTerminal();
    answering([UPDATE, 'No, dejarlo']);

    await run('clientes', 'agregar', '--nombre', 'ACME INC.', '--pais-destino', '212', '--telefono', '+1 305 555 0100');

    expect(script.remaining(), 'no preguntó qué hacer con el que ya está').toBe(0);
    expect(await savedCount()).toBe(1);
    expect((await view('acme-us')).telefono).toBeNull();
  });
});

describe('arcli clientes agregar con uno ya guardado, sin poder preguntar', () => {
  it('con --json, aunque haya terminal: CLIENT_ALREADY_EXISTS sin preguntar, y dice cómo editarlo', async () => {
    await seedClients([companyClient()]);
    asTerminal();

    const result = await run(...AGAIN, '--json');

    expect(result.code).toBe(1);
    expect(JSON.parse(result.stderr)).toMatchObject({
      codigo: 'CLIENT_ALREADY_EXISTS',
      sugerencia: expect.stringContaining('`arcli clientes editar`'),
    });
    expect(script.asked).toEqual([]);
    expect(await view('loro')).toMatchObject({ domicilio: 'Calle Falsa 123, CABA', telefono: null });
  });

  it('sin terminal, en texto: CLIENT_ALREADY_EXISTS sin preguntar, y dice cómo editarlo', async () => {
    await seedClients([companyClient()]);

    const result = await run(...AGAIN);

    expect(failure(result)).toMatchObject({ codigo: 'CLIENT_ALREADY_EXISTS' });
    expect(plain(result.stderr)).toContain('arcli clientes editar');
    expect(script.asked).toEqual([]);
    expect(await savedCount()).toBe(1);
  });

  // Cambio de contrato aprobado: antes se guardaba duplicado.
  it('uno del exterior con --json: CLIENT_ALREADY_EXISTS sin preguntar, y no lo duplica', async () => {
    await seedClients([foreignClient()]);
    asTerminal();

    const result = await run(
      'clientes',
      'agregar',
      '--nombre',
      'Acme Inc.',
      '--pais-destino',
      '212',
      '--id-impositivo',
      'US-000-TEST',
      '--json',
    );

    expect(result.code).toBe(1);
    expect(JSON.parse(result.stderr || '{}')).toMatchObject({
      codigo: 'CLIENT_ALREADY_EXISTS',
      sugerencia: expect.stringContaining('`arcli clientes editar acme-us`'),
    });
    expect(script.asked).toEqual([]);
    expect(await savedCount()).toBe(1);
  });

  it('uno del exterior con su propio alias y --json: campo documento, no el error de alias', async () => {
    await seedClients([foreignClient()]);

    const result = await run(
      'clientes',
      'agregar',
      '--nombre',
      'Acme Inc.',
      '--pais-destino',
      '212',
      '--id-impositivo',
      'US-000-TEST',
      '--alias',
      'acme-us',
      '--json',
    );

    expect(JSON.parse(result.stderr || '{}')).toMatchObject({
      codigo: 'CLIENT_ALREADY_EXISTS',
      detalles: { campo: 'documento' },
    });
    expect(await savedCount()).toBe(1);
  });

  // Decidido el 20/12: el ID impositivo en uno solo de los dos no los distingue.
  it('uno del exterior guardado sin ID, de nuevo con ID y --json: CLIENT_ALREADY_EXISTS, no lo duplica', async () => {
    await seedClients([foreignClient({ idImpositivo: undefined })]);

    const result = await run(
      'clientes',
      'agregar',
      '--nombre',
      'Acme Inc.',
      '--pais-destino',
      '212',
      '--id-impositivo',
      'US-000-TEST',
      '--json',
    );

    expect(JSON.parse(result.stderr || '{}')).toMatchObject({ codigo: 'CLIENT_ALREADY_EXISTS' });
    expect(await savedCount()).toBe(1);
  });

  it('uno del exterior guardado con ID, de nuevo sin ID y --json: CLIENT_ALREADY_EXISTS, no lo duplica', async () => {
    await seedClients([foreignClient()]);

    const result = await run('clientes', 'agregar', '--nombre', 'Acme Inc.', '--pais-destino', '212', '--json');

    expect(JSON.parse(result.stderr || '{}')).toMatchObject({ codigo: 'CLIENT_ALREADY_EXISTS' });
    expect(await savedCount()).toBe(1);
  });

  it('uno del exterior con otro ID impositivo y --json: son dos', async () => {
    await seedClients([foreignClient()]);

    const result = await run(
      'clientes',
      'agregar',
      '--nombre',
      'Acme Inc.',
      '--pais-destino',
      '212',
      '--id-impositivo',
      'US-999-TEST',
      '--json',
    );

    expect(result.code, result.stderr).toBe(0);
    expect(await savedCount()).toBe(2);
  });

  it('uno del exterior sin terminal: CLIENT_ALREADY_EXISTS sin preguntar, y no lo duplica', async () => {
    await seedClients([foreignClient({ idImpositivo: undefined })]);

    const result = await run('clientes', 'agregar', '--nombre', 'Acme Inc.', '--pais-destino', '212');

    expect(failure(result)).toMatchObject({ codigo: 'CLIENT_ALREADY_EXISTS' });
    expect(plain(result.stderr)).toContain('arcli clientes editar');
    expect(await savedCount()).toBe(1);
  });
});
