import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { stripAnsi } from '../../../ui';
import { reportCliError } from '../../error-output';
import { createProgram } from '../../program';

/**
 * Varias cuentas bancarias: `config agregar cuenta`, `config establecer cuenta <nombre>`, `config eliminar cuenta
 * <nombre|CBU>`, `arcli config` y `config revisar`, hasta el archivo. Lo de la 2.7 (`cbu`, `aliasCbu`) sigue igual.
 */

const NACION = '0110599520000012345678';
const OTRO = '0170099220000067797370';
const TERCERO = '2850590940090418135201';
const ALIAS = 'mi.alias.cbu';

let directory = '';
let stdout = '';
let stderr = '';

const path = () => join(directory, 'config.json');
const save = (config: object) => writeFileSync(path(), JSON.stringify(config));
const stored = () => JSON.parse(readFileSync(path(), 'utf8')) as Record<string, unknown>;
const account = () => {
  const { aliasCbu, cbu, cuentas } = stored();

  return { aliasCbu, cbu, cuentas };
};
const run = (...args: string[]) => createProgram().parseAsync(['node', 'arcli', 'config', ...args]);
const flat = (text: string) => stripAnsi(text).replace(/[\s│┃╏|]+/g, ' ');
const json = () => JSON.parse(stdout) as Record<string, unknown>;

async function runError(...args: string[]): Promise<Record<string, unknown>> {
  try {
    await run(...args);
  } catch (error) {
    stderr = '';
    reportCliError(error, true);

    return JSON.parse(stderr) as Record<string, unknown>;
  }

  throw new Error('No falló.');
}

/** nacion (predeterminada, con alias) y otro. */
const TWO = {
  aliasCbu: ALIAS,
  cbu: NACION,
  cuentas: [
    { alias: ALIAS, cbu: NACION, nombre: 'nacion' },
    { cbu: OTRO, nombre: 'otro' },
  ],
};

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'arcli-config-cuentas-'));
  vi.stubEnv('ARCLI_CONFIG_DIR', directory);
  stdout = '';
  stderr = '';
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    stdout += String(chunk);

    return true;
  });
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    stderr += String(chunk);

    return true;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  process.exitCode = undefined;
  rmSync(directory, { force: true, recursive: true });
});

describe('una config de la 2.7 (solo cbu y aliasCbu)', () => {
  it('`config --json` trae cbu y aliasCbu como siempre, y suma la cuenta en `cuentas`', async () => {
    save({ aliasCbu: ALIAS, cbu: NACION });

    await run('--json');

    expect(json()).toMatchObject({ aliasCbu: ALIAS, cbu: NACION });
    expect(json().cuentas).toEqual([{ alias: ALIAS, cbu: NACION, nombre: 'cuenta-5678', predeterminada: true }]);
  });

  it('leerla o cambiar otra clave no escribe `cuentas`', async () => {
    save({ aliasCbu: ALIAS, cbu: NACION });

    await run();
    await run('establecer', 'puntoVenta', '3');

    expect(stored()).not.toHaveProperty('cuentas');
    expect(account()).toEqual({ aliasCbu: ALIAS, cbu: NACION, cuentas: undefined });
  });

  it('`establecer cuenta` con el mismo CBU deja el archivo como en la 2.7', async () => {
    save({ aliasCbu: ALIAS, cbu: NACION });

    await run('establecer', 'cuenta', NACION, 'otro.alias');

    expect(account()).toEqual({ aliasCbu: 'otro.alias', cbu: NACION, cuentas: undefined });
  });

  it('sin cuentas, `config --json` no trae `cuentas`', async () => {
    save({});

    await run('--json');

    expect(json()).not.toHaveProperty('cuentas');
  });
});

describe('config agregar cuenta', () => {
  it('la primera queda predeterminada; con nombre automático no hace falta la lista', async () => {
    save({});

    await run('agregar', 'cuenta', NACION, ALIAS, '--json');

    expect(account()).toEqual({ aliasCbu: ALIAS, cbu: NACION, cuentas: undefined });
    expect(json()).not.toHaveProperty('avisos');
  });

  it('otra se suma sin tocar la predeterminada ni su alias', async () => {
    save({ aliasCbu: ALIAS, cbu: NACION });

    await run('agregar', 'cuenta', OTRO, '--nombre', ' Galicia ', '--json');

    expect(account()).toEqual({
      aliasCbu: ALIAS,
      cbu: NACION,
      cuentas: [
        { alias: ALIAS, cbu: NACION, nombre: 'cuenta-5678' },
        { cbu: OTRO, nombre: 'galicia' },
      ],
    });
    expect(json().cuentas).toEqual([
      { alias: ALIAS, cbu: NACION, nombre: 'cuenta-5678', predeterminada: true },
      { cbu: OTRO, nombre: 'galicia', predeterminada: false },
    ]);
  });

  it('con --predeterminada pasa a serlo, y avisa que la anterior sigue', async () => {
    save(TWO);

    await run('agregar', 'cuenta', TERCERO, 'tercer.alias', '--predeterminada', '--json');

    expect(account()).toMatchObject({ aliasCbu: 'tercer.alias', cbu: TERCERO });
    expect(json().avisos).toEqual([
      'La predeterminada ahora es cuenta-5201; nacion sigue guardada. Para volver a usarla, `arcli config establecer cuenta nacion`.',
    ]);
  });

  it.each([
    [[NACION], `El CBU ${NACION} ya está guardado, en la cuenta nacion.`],
    [[TERCERO, '--nombre', 'Otro'], 'Ya hay una cuenta con el nombre otro.'],
    [[TERCERO, '--nombre', '1234'], 'El nombre de la cuenta no puede ser solo números: se confundiría con un CBU.'],
    [['123'], 'El CBU "123" no es válido: debe tener 22 dígitos. Revisá que esté bien escrito.'],
    [[TERCERO, 'x'], expect.stringContaining('El alias "x" no es válido')],
  ])('%j: error de entrada y no guarda nada', async (args, message) => {
    save(TWO);

    expect(await runError('agregar', 'cuenta', ...args)).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      error: message,
    });
    expect(account()).toEqual(TWO);
  });
});

describe('config establecer cuenta <nombre> (P3)', () => {
  it('elige una guardada como predeterminada, con su alias, sin borrar nada', async () => {
    save(TWO);

    await run('establecer', 'cuenta', 'otro', '--json');

    expect(account()).toEqual({ aliasCbu: undefined, cbu: OTRO, cuentas: TWO.cuentas });
    expect(json().avisos).toEqual([
      'La predeterminada ahora es otro; nacion sigue guardada. Para volver a usarla, `arcli config establecer cuenta nacion`.',
    ]);

    await run('establecer', 'cuenta', 'NACION');

    expect(account()).toEqual(TWO);
  });

  it('una que no está es error, con las guardadas en la sugerencia', async () => {
    save(TWO);

    expect(await runError('establecer', 'cuenta', 'santander')).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      error: 'No hay una cuenta guardada con el nombre santander.',
      sugerencia: `Las guardadas: nacion (${NACION}), otro (${OTRO}). Agregá una con \`arcli config agregar cuenta <CBU> [ALIAS]\`.`,
    });
  });

  it('con un alias es error: el alias va con el CBU', async () => {
    save(TWO);

    expect(await runError('establecer', 'cuenta', 'otro', 'otro.alias')).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      error: 'El alias va con el CBU, no con el nombre de la cuenta (otro).',
    });
    expect(account()).toEqual(TWO);
  });
});

describe('config eliminar cuenta [nombre|CBU]', () => {
  it('por nombre o CBU borra esa; la predeterminada sigue', async () => {
    save({ ...TWO, cuentas: [...TWO.cuentas, { cbu: TERCERO, nombre: 'tercero' }] });

    await run('eliminar', 'cuenta', OTRO, '--json');

    expect(account()).toEqual({
      aliasCbu: ALIAS,
      cbu: NACION,
      cuentas: [TWO.cuentas[0], { cbu: TERCERO, nombre: 'tercero' }],
    });
    expect(json()).not.toHaveProperty('avisos');
  });

  it('la predeterminada, con una que queda: esa pasa a serlo (P5)', async () => {
    save(TWO);

    await run('eliminar', 'cuenta', 'nacion', '--json');

    expect(account()).toEqual({ aliasCbu: undefined, cbu: OTRO, cuentas: [{ cbu: OTRO, nombre: 'otro' }] });
    expect(json().avisos).toEqual(['La predeterminada ahora es otro.']);
  });

  it('la predeterminada, con varias que quedan: ninguna, y `config revisar` lo avisa', async () => {
    save({ ...TWO, cuentas: [...TWO.cuentas, { cbu: TERCERO, nombre: 'tercero' }] });

    await run('eliminar', 'cuenta', 'nacion', '--json');

    expect(account()).toEqual({
      aliasCbu: undefined,
      cbu: undefined,
      cuentas: [
        { cbu: OTRO, nombre: 'otro' },
        { cbu: TERCERO, nombre: 'tercero' },
      ],
    });
    expect(json().avisos).toEqual([expect.stringContaining('No quedó una cuenta predeterminada')]);

    stdout = '';
    await run('revisar', '--json');

    expect(
      (json().chequeos as Array<Record<string, unknown>>).filter((check) => check.etiqueta === 'Cuenta bancaria'),
    ).toEqual([
      {
        categoria: 'warning',
        detalle: `Hay cuentas bancarias guardadas pero ninguna es la predeterminada, y una FCE sin \`--cbu\` ni \`--cuenta\` no tiene CBU. Elegila con \`arcli config establecer cuenta <nombre>\`: otro (${OTRO}), tercero (${TERCERO}).`,
        etiqueta: 'Cuenta bancaria',
      },
    ]);
  });

  it('sin cuál, con varias, es error con la lista y no borra nada', async () => {
    save(TWO);

    expect(await runError('eliminar', 'cuenta')).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      error: 'Hay 2 cuentas guardadas: decí cuál se elimina.',
      sugerencia: `Usá \`arcli config eliminar cuenta <nombre|CBU>\`. Las guardadas: nacion (${NACION}), otro (${OTRO}).`,
    });
    expect(account()).toEqual(TWO);
  });

  it('cuál solo va con `cuenta`', async () => {
    save(TWO);

    expect(await runError('eliminar', 'cuit', 'x')).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      error: 'Solo `cuenta` lleva cuál se borra, no `cuit`.',
    });
  });
});

describe('arcli config con varias cuentas', () => {
  it('una fila por cuenta, la predeterminada marcada', async () => {
    save(TWO);

    await run();

    expect(flat(stdout)).toContain(
      `Cuentas bancarias nacion: ${NACION} (${ALIAS}) • predeterminada otro: ${OTRO} Verificar`,
    );
  });

  it('con una sola, la fila de siempre', async () => {
    save({ aliasCbu: ALIAS, cbu: NACION });

    await run();

    expect(flat(stdout)).toContain(`Cuenta bancaria (CBU y alias) ${NACION} (${ALIAS}) `);
  });

  it('una lista rota se corrige a mano: el error dice dónde', async () => {
    save({ ...TWO, cuentas: [...TWO.cuentas, { cbu: OTRO, nombre: 'repetida' }] });

    expect(await runError()).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      error: `La configuración guardada tiene un dato inválido. \`cuentas\`: el CBU ${OTRO} está en dos cuentas.`,
      sugerencia: `Corregí las cuentas (\`cuentas\`) a mano en ${path()}: cada una con un nombre y un CBU que no se repitan.`,
    });
  });

  it('con la lista rota, cambiar otra clave guarda igual y avisa', async () => {
    save({ ...TWO, cuentas: [{ cbu: OTRO }] });

    await run('establecer', 'puntoVenta', '3', '--json');

    expect(stored()).toMatchObject({ cuentas: [{ cbu: OTRO }], puntoVentaPorDefecto: 3 });
    expect(json().avisos).toEqual([expect.stringContaining('`cuentas`')]);
    expect(json()).not.toHaveProperty('cuentas');
  });
});
