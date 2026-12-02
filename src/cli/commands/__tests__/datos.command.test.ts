import { copyFileSync, existsSync, readdirSync, statSync, truncateSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ERROR_CODES } from '../../../lib/errors/error-codes';
import { serializeError } from '../../../lib/errors/serialize-error';
import { maskPath } from '../../../lib/paths/mask-path';
import type { ArcliEnvironment } from '../../../modules/config/config.schemas';
import { stripAnsi } from '../../../ui';
import { runCli, testFolder, useConfigKeysFixture } from '../../__tests__/config-keys.fixture';
import * as seed from '../../__tests__/local-data-seed.fixture';
import { reportCliError, shouldPrintErrorAsJson } from '../../error-output';
import { confirm } from '../../interactive/prompts';
import { createProgram } from '../../program';

/**
 * Tests primero de DATOS-1 (LIBRO-1 PR 4, docs/backlog/diseno-libro-1-4.md): `arcli datos`, `arcli datos copias` y
 * `arcli datos restaurar`, por el programa entero (`createProgram`) con la carpeta de config del test
 * (`ARCLI_CONFIG_DIR`) y bases de SQLite de verdad. No hay ARCA: estos comandos solo miran los archivos locales.
 *
 * Las bases y sus copias, de nombre conocido, las arma local-data-seed.fixture.ts.
 *
 * Se supone que la confirmación de restaurar usa `confirm` de src/cli/interactive/prompts (como `certificado
 * importar`) con "¿Restauramos?", "Sí, restaurar" y "No, dejar la actual". Las rutas del JSON (la carpeta, `ruta` de
 * cada copia, `restauradaDesde` y `apartada`) van enmascaradas con `maskPath`, como en `arcli config --json`
 * (decidido el 1/12).
 */

vi.mock('../../interactive/prompts', async (original) => ({
  ...(await original<typeof import('../../interactive/prompts')>()),
  confirm: vi.fn(),
}));

useConfigKeysFixture();

const {
  clientCount,
  CLIENTS_COPY_26,
  COPY_26,
  COPY_27,
  CUIT,
  hashOf,
  localDataPaths,
  MIGRATION_COPY_25,
  setAsideIn,
  voucherCount,
} = seed;
const paths = () => localDataPaths(testFolder());
const vouchersFile = (environment?: ArcliEnvironment) => paths().vouchersFile(environment);
const voucherCopy = (name: string, environment?: ArcliEnvironment) => paths().voucherCopy(name, environment);
const clientsFile = () => paths().clientsFile();
const clientCopy = (name: string) => paths().clientCopy(name);
const cuitFolder = () => paths().cuitFolder;
const seedVouchers = (environment?: ArcliEnvironment) => seed.seedVouchers(testFolder(), environment);
const seedClients = () => seed.seedClients(testFolder());
const addMigrationCopy = () => seed.addMigrationCopy(testFolder());

interface Run {
  readonly code: number;
  /** Lo que cortó el comando, si algo lo cortó. */
  readonly error?: unknown;
  readonly stderr: string;
  readonly stdout: string;
}

/** El comando entero, como `index.ts`, guardando además el error que lo cortó. */
async function run(...args: readonly string[]): Promise<Run> {
  let stdout = '';
  let stderr = '';
  let error: unknown;
  const spies = [
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      stdout += String(chunk);

      return true;
    }),
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      stderr += String(chunk);

      return true;
    }),
  ];
  const argv = ['node', 'arcli', ...args];

  process.exitCode = undefined;

  try {
    await createProgram().parseAsync(argv);
  } catch (caught) {
    error = caught;
    process.exitCode = reportCliError(caught, shouldPrintErrorAsJson(argv));
  } finally {
    spies.forEach((spy) => spy.mockRestore());
  }

  return { code: Number(process.exitCode ?? 0), error, stderr, stdout };
}

/** El JSON de la salida; si no es JSON, falla diciendo qué salió. */
function json<T = Record<string, unknown>>({ code, error, stderr, stdout }: Run): T {
  expect(code, `salió con ${code}: ${error instanceof Error ? error.message : stderr}`).toBe(0);

  return JSON.parse(stdout) as T;
}

/** El error como en el `--json` (`codigo`, `detalles`, `sugerencia`), del que cortó el comando. */
function failure({ error, stderr }: Run) {
  expect(error, `no hubo error: ${stderr}`).toBeDefined();

  return serializeError(error);
}

/** El texto sin color ni bordes de panel, con los espacios juntos; `·` también en ASCII. */
const plain = (text: string) =>
  stripAnsi(text)
    .replace(/[│┃║╏╎┊▎─┌┐└┘╭╮╰╯\s]+/g, ' ')
    .replace(/ - /g, ' · ');

let tty: { stdin?: boolean; stdout?: boolean };

beforeEach(async () => {
  tty = { stdin: process.stdin.isTTY, stdout: process.stdout.isTTY };
  // Sin terminal salvo que el test la pida: así no hay preguntas.
  process.stdin.isTTY = false as never;
  process.stdout.isTTY = false as never;
  expect((await runCli('config', 'establecer', 'cuit', CUIT)).code).toBe(0);
});

afterEach(() => {
  process.stdin.isTTY = tty.stdin as boolean;
  process.stdout.isTTY = tty.stdout as boolean;
  vi.mocked(confirm).mockReset();
});

const asTerminal = () => {
  process.stdin.isTTY = true;
  process.stdout.isTTY = true;
};

describe('las bases del fixture (guarda de los tests de DATOS-1)', () => {
  // Vale hoy: fija los nombres de las copias que suponen los tests de abajo.
  it('dejan las copias diarias con nombre conocido y las bases con todo', async () => {
    await seedVouchers();
    await seedClients();

    expect(readdirSync(dirname(voucherCopy(COPY_26))).sort()).toEqual([COPY_26, COPY_27]);
    expect(readdirSync(dirname(clientCopy(CLIENTS_COPY_26)))).toEqual([CLIENTS_COPY_26]);
    expect(voucherCount(vouchersFile())).toBe(4);
    expect(voucherCount(voucherCopy(COPY_26))).toBe(1);
    expect(voucherCount(voucherCopy(COPY_27))).toBe(3);
    expect(clientCount(clientsFile())).toBe(2);
  });
});

describe('códigos de error de los comandos datos (DATOS-1, P3)', () => {
  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('LOCAL_DATA_ERROR y LOCAL_DATA_RESTORE_CONFIRMATION son códigos de ARCLI', () => {
    expect(ERROR_CODES).toEqual(expect.arrayContaining(['LOCAL_DATA_ERROR', 'LOCAL_DATA_RESTORE_CONFIRMATION']));
  });
});

describe('arcli datos (DATOS-1)', () => {
  const empty = (base: 'clientes' | 'comprobantes', entorno: ArcliEnvironment | null) => ({
    apartadas: [],
    base,
    bytes: null,
    entorno,
    existe: false,
    registros: 0,
    ultimaCopia: null,
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('--json sin nada guardado: las tres bases sin crear, y no crea datos/', async () => {
    expect(json(await run('datos', '--json'))).toEqual({
      bases: [empty('comprobantes', 'produccion'), empty('comprobantes', 'testing'), empty('clientes', null)],
      carpeta: maskPath(cuitFolder()),
      copias: true,
      cuit: CUIT,
    });
    expect(existsSync(join(testFolder(), 'datos'))).toBe(false);
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('--json con datos: tamaño, registros, la última copia y las apartadas de cada base', async () => {
    await seedVouchers();
    await seedClients();
    copyFileSync(vouchersFile(), join(dirname(vouchersFile()), 'comprobantes.danada-2026-11-20-100000.db'));

    const { bases } = json<{ bases: unknown[] }>(await run('datos', '--json'));

    expect(bases).toEqual([
      empty('comprobantes', 'produccion'),
      {
        apartadas: ['comprobantes.danada-2026-11-20-100000.db'],
        base: 'comprobantes',
        bytes: statSync(vouchersFile()).size,
        entorno: 'testing',
        existe: true,
        registros: 4,
        ultimaCopia: {
          bytes: statSync(voucherCopy(COPY_27)).size,
          fecha: '2026-11-27T15:00:00.000Z',
          nombre: COPY_27,
          tipo: 'diaria',
        },
      },
      {
        apartadas: [],
        base: 'clientes',
        bytes: statSync(clientsFile()).size,
        entorno: null,
        existe: true,
        registros: 2,
        ultimaCopia: {
          bytes: statSync(clientCopy(CLIENTS_COPY_26)).size,
          fecha: '2026-11-26T15:00:00.000Z',
          nombre: CLIENTS_COPY_26,
          tipo: 'diaria',
        },
      },
    ]);
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails.each([
    ['--testing', 'testing'],
    ['--produccion', 'produccion'],
  ] as const)('%s filtra los comprobantes; clientes queda', async (flag, environment) => {
    const { bases } = json<{ bases: Array<{ base: string; entorno: string | null }> }>(
      await run('datos', flag, '--json'),
    );

    expect(bases.map(({ base, entorno }) => [base, entorno])).toEqual([
      ['comprobantes', environment],
      ['clientes', null],
    ]);
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('--json dice si las copias diarias están prendidas (la clave copias)', async () => {
    expect((await runCli('config', 'establecer', 'copias', 'no')).code).toBe(0);

    expect(json(await run('datos', '--json'))).toMatchObject({ copias: false });
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('en texto: cada base con su estado y la carpeta enmascarada', async () => {
    await seedVouchers();
    await seedClients();

    const { code, stdout } = await run('datos');
    const shown = plain(stdout);

    expect(code).toBe(0);
    expect(shown).toContain('Datos locales');
    expect(shown).toMatch(/Copias diarias Sí/);
    expect(shown).toMatch(/Comprobantes · producción Base Todavía no hay: se crea al emitir o consultar/);
    expect(shown).toMatch(/Comprobantes · testing Base \d+ KB · 4 comprobantes/);
    expect(shown).toMatch(/Última copia 27\/11\/2026 12:00 · diaria · \d+ KB/);
    expect(shown).toMatch(/Clientes \(los dos entornos\) Base \d+ KB · 2 clientes/);
    expect(shown).toMatch(/Última copia 26\/11\/2026 12:00 · diaria · \d+ KB/);
    expect(shown).toMatch(/datos\/20111111112/);
    expect(stdout).not.toContain(testFolder());
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('sin CUIT configurado: CONFIGURATION_ERROR con cómo configurarlo, y no crea nada', async () => {
    expect((await runCli('config', 'eliminar', 'cuit')).code).toBe(0);

    const result = await run('datos', '--json');

    expect(failure(result)).toMatchObject({ codigo: 'CONFIGURATION_ERROR', error: expect.stringContaining('CUIT') });
    expect(existsSync(join(testFolder(), 'datos'))).toBe(false);
  });
});

describe('arcli datos copias (DATOS-1)', () => {
  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('sin copias: lo dice, con el JSON vacío', async () => {
    const text = await run('datos', 'copias');

    expect(text.code).toBe(0);
    expect(plain(text.stdout)).toMatch(/no hay copias/i);
    expect(json(await run('datos', 'copias', '--json'))).toEqual({
      base: 'comprobantes',
      copias: [],
      cuit: CUIT,
      entorno: 'testing',
    });
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('sin copias y con copias apagada: dice cómo prenderla', async () => {
    expect((await runCli('config', 'establecer', 'copias', 'no')).code).toBe(0);

    expect(plain((await run('datos', 'copias')).stdout)).toContain('arcli config establecer copias si');
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('--json: de la más nueva a la más vieja, con nombre, ruta, fecha, tipo y tamaño', async () => {
    await seedVouchers();
    addMigrationCopy();

    const copy = (name: string, fecha: string, tipo: string) => ({
      bytes: statSync(voucherCopy(name)).size,
      fecha,
      nombre: name,
      ruta: maskPath(voucherCopy(name)),
      tipo,
    });

    expect(json(await run('datos', 'copias', '--json'))).toEqual({
      base: 'comprobantes',
      copias: [
        copy(COPY_27, '2026-11-27T15:00:00.000Z', 'diaria'),
        copy(COPY_26, '2026-11-26T15:00:00.000Z', 'diaria'),
        copy(MIGRATION_COPY_25, '2026-11-25T15:00:00.000Z', 'antes-de-migrar'),
      ],
      cuit: CUIT,
      entorno: 'testing',
    });
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('en texto: nombre, fecha y hora, tipo y tamaño, en orden', async () => {
    await seedVouchers();
    addMigrationCopy();

    const { code, stdout } = await run('datos', 'copias');
    const shown = plain(stdout);

    expect(code).toBe(0);
    expect(shown.indexOf(COPY_27)).toBeGreaterThanOrEqual(0);
    expect(shown.indexOf(COPY_27)).toBeLessThan(shown.indexOf(COPY_26));
    expect(shown.indexOf(COPY_26)).toBeLessThan(shown.indexOf(MIGRATION_COPY_25));
    expect(shown).toContain('27/11/2026 12:00');
    expect(shown).toContain('diaria');
    expect(shown).toContain('antes de actualizar ARCLI');
    expect(shown).toMatch(/\d+ KB/);
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('sin flags, las del entorno configurado; --testing y --produccion lo eligen', async () => {
    await seedVouchers('testing');
    expect((await runCli('config', 'establecer', 'entorno', 'produccion')).code).toBe(0);

    const names = async (...flags: string[]) =>
      json<{ copias: Array<{ nombre: string }>; entorno: string }>(await run('datos', 'copias', ...flags, '--json'));

    expect(await names()).toMatchObject({ copias: [], entorno: 'produccion' });
    expect(await names('--produccion')).toMatchObject({ copias: [], entorno: 'produccion' });
    expect((await names('--testing')).copias.map(({ nombre }) => nombre)).toEqual([COPY_27, COPY_26]);
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('--clientes: las de clientes.db, sin entorno', async () => {
    await seedVouchers();
    await seedClients();

    expect(json(await run('datos', 'copias', '--clientes', '--json'))).toEqual({
      base: 'clientes',
      copias: [
        {
          bytes: statSync(clientCopy(CLIENTS_COPY_26)).size,
          fecha: '2026-11-26T15:00:00.000Z',
          nombre: CLIENTS_COPY_26,
          ruta: maskPath(clientCopy(CLIENTS_COPY_26)),
          tipo: 'diaria',
        },
      ],
      cuit: CUIT,
      entorno: null,
    });
  });
});

describe('arcli datos restaurar (DATOS-1)', () => {
  beforeEach(async () => {
    await seedVouchers();
    await seedClients();
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('<nombre> --reemplazar --json: repone la base, aparta la actual y cuenta lo guardado después', async () => {
    const before = hashOf(vouchersFile());
    const result = json(await run('datos', 'restaurar', COPY_26, '--reemplazar', '--json'));
    const [aside = ''] = setAsideIn(dirname(vouchersFile()));
    const asidePath = join(dirname(vouchersFile()), aside);

    expect(aside).toMatch(/^comprobantes\.reemplazada-\d{4}-\d{2}-\d{2}-\d{6}(-\d+)?\.db$/);
    expect(result).toEqual({
      apartada: maskPath(asidePath),
      base: 'comprobantes',
      entorno: 'testing',
      guardadosDespues: 3,
      restauradaDesde: maskPath(voucherCopy(COPY_26)),
    });
    expect(hashOf(asidePath)).toBe(before);
    // Enmascarada: sin la carpeta del usuario.
    expect(JSON.stringify(result)).not.toContain(testFolder());
    expect(voucherCount(vouchersFile())).toBe(1);
    // La copia queda: no se mueve ni se borra.
    expect(voucherCount(voucherCopy(COPY_26))).toBe(1);
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('ultima: la copia más nueva de comprobantes', async () => {
    expect(json(await run('datos', 'restaurar', 'ultima', '--reemplazar', '--json'))).toMatchObject({
      base: 'comprobantes',
      guardadosDespues: 1,
      restauradaDesde: maskPath(voucherCopy(COPY_27)),
    });
    expect(voucherCount(vouchersFile())).toBe(3);
    expect(clientCount(clientsFile())).toBe(2);
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('ultima --clientes: la más nueva de clientes.db, sin entorno, y comprobantes no se toca', async () => {
    const vouchersBefore = hashOf(vouchersFile());

    expect(json(await run('datos', 'restaurar', 'ultima', '--clientes', '--reemplazar', '--json'))).toEqual({
      apartada: expect.stringMatching(/^\.\.\.\/\d{11}\/clientes\.reemplazada-.*\.db$/),
      base: 'clientes',
      entorno: null,
      guardadosDespues: 1,
      restauradaDesde: maskPath(clientCopy(CLIENTS_COPY_26)),
    });
    expect(clientCount(clientsFile())).toBe(1);
    expect(hashOf(vouchersFile())).toBe(vouchersBefore);
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('con un nombre clientes-….db, la base sale del nombre', async () => {
    expect(json(await run('datos', 'restaurar', CLIENTS_COPY_26, '--reemplazar', '--json'))).toMatchObject({
      base: 'clientes',
      entorno: null,
      restauradaDesde: maskPath(clientCopy(CLIENTS_COPY_26)),
    });
    expect(clientCount(clientsFile())).toBe(1);
    expect(voucherCount(vouchersFile())).toBe(4);
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('en texto con --reemplazar: dice de qué copia salió y dónde quedó la actual', async () => {
    const { code, stdout } = await run('datos', 'restaurar', COPY_26, '--reemplazar');
    const [aside = ''] = setAsideIn(dirname(vouchersFile()));

    expect(code).toBe(0);
    expect(plain(stdout)).toContain(COPY_26);
    expect(plain(stdout)).toContain(aside);
    expect(aside).toMatch(/^comprobantes\.reemplazada-/);
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('sin terminal y sin --reemplazar: LOCAL_DATA_RESTORE_CONFIRMATION y no toca nada', async () => {
    const before = hashOf(vouchersFile());
    const result = await run('datos', 'restaurar', COPY_26);

    expect(result.code).toBe(1);
    expect(failure(result)).toMatchObject({
      codigo: 'LOCAL_DATA_RESTORE_CONFIRMATION',
      sugerencia: expect.stringContaining('--reemplazar'),
    });
    expect(confirm).not.toHaveBeenCalled();
    expect(hashOf(vouchersFile())).toBe(before);
    expect(setAsideIn(dirname(vouchersFile()))).toEqual([]);
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('con --json no pregunta aunque haya terminal: el error sale en JSON por stderr', async () => {
    asTerminal();

    const before = hashOf(vouchersFile());
    const { code, stderr } = await run('datos', 'restaurar', COPY_26, '--json');

    expect(code).toBe(1);
    expect(JSON.parse(stderr)).toMatchObject({ codigo: 'LOCAL_DATA_RESTORE_CONFIRMATION' });
    expect(confirm).not.toHaveBeenCalled();
    expect(hashOf(vouchersFile())).toBe(before);
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('en una terminal muestra qué va a pasar, pregunta y, con "Sí, restaurar", restaura', async () => {
    asTerminal();
    vi.mocked(confirm).mockResolvedValueOnce(true);

    const { code, stderr, stdout } = await run('datos', 'restaurar', COPY_26);
    const shown = plain(stdout + stderr);

    expect(code, stderr).toBe(0);
    expect(confirm).toHaveBeenCalledWith('¿Restauramos?', 'Sí, restaurar', 'No, dejar la actual');
    // La fecha de la copia, que la actual queda apartada, lo guardado después y cerrar los otros ARCLI.
    expect(shown).toContain('26/11/2026 12:00');
    expect(shown).toMatch(/reemplazada/);
    expect(shown).toMatch(/\b3 comprobantes\b/);
    expect(shown).toContain('consultar');
    expect(shown).toMatch(/otros ARCLI/);
    expect(voucherCount(vouchersFile())).toBe(1);
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails.each([
    ['"No, dejar la actual"', () => vi.mocked(confirm).mockResolvedValueOnce(false)],
    [
      'Ctrl+C',
      () => vi.mocked(confirm).mockRejectedValueOnce(Object.assign(new Error('Ctrl+C'), { name: 'ExitPromptError' })),
    ],
  ])('en una terminal, %s deja la base y sale con LOCAL_DATA_RESTORE_CONFIRMATION', async (_name, answer) => {
    asTerminal();
    answer();

    const before = hashOf(vouchersFile());
    const result = await run('datos', 'restaurar', COPY_26);

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(failure(result)).toMatchObject({ codigo: 'LOCAL_DATA_RESTORE_CONFIRMATION' });
    expect(hashOf(vouchersFile())).toBe(before);
    expect(setAsideIn(dirname(vouchersFile()))).toEqual([]);
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails.each([
    ['una copia que no está', 'comprobantes-2026-01-01-120000.db'],
    ['una ruta afuera de las copias', join('..', '..', 'otra', COPY_26)],
    ['algo que no es el nombre de una copia', 'comprobantes.db'],
  ])('%s: LOCAL_DATA_ERROR not-found, sugiere arcli datos copias y no toca nada', async (_name, name) => {
    const before = hashOf(vouchersFile());
    const result = await run('datos', 'restaurar', name, '--reemplazar', '--json');

    expect(result.code).toBe(1);
    expect(JSON.parse(result.stderr)).toMatchObject({
      codigo: 'LOCAL_DATA_ERROR',
      detalles: { motivo: 'not-found' },
      sugerencia: expect.stringContaining('arcli datos copias'),
    });
    expect(hashOf(vouchersFile())).toBe(before);
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('ultima sin copias en ese entorno: LOCAL_DATA_ERROR not-found', async () => {
    const result = await run('datos', 'restaurar', 'ultima', '--produccion', '--reemplazar', '--json');

    expect(JSON.parse(result.stderr)).toMatchObject({ codigo: 'LOCAL_DATA_ERROR', detalles: { motivo: 'not-found' } });
    expect(existsSync(vouchersFile('produccion'))).toBe(false);
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('una copia dañada: LOCAL_DATA_ERROR damaged y no toca la base', async () => {
    truncateSync(voucherCopy(COPY_26), 100);

    const before = hashOf(vouchersFile());
    const result = await run('datos', 'restaurar', COPY_26, '--reemplazar', '--json');

    expect(result.code).toBe(1);
    expect(JSON.parse(result.stderr)).toMatchObject({ codigo: 'LOCAL_DATA_ERROR', detalles: { motivo: 'damaged' } });
    expect(hashOf(vouchersFile())).toBe(before);
    expect(setAsideIn(dirname(vouchersFile()))).toEqual([]);
  });

  // Tests primero (DATOS-1): pasa a it() al implementarlo.
  it.fails('restaurar en testing no toca producción', async () => {
    await seedVouchers('produccion');
    expect((await runCli('config', 'establecer', 'entorno', 'produccion')).code).toBe(0);

    const production = hashOf(vouchersFile('produccion'));
    const productionFolder = readdirSync(dirname(vouchersFile('produccion'))).sort();

    expect(json(await run('datos', 'restaurar', COPY_26, '--testing', '--reemplazar', '--json'))).toMatchObject({
      entorno: 'testing',
      restauradaDesde: maskPath(voucherCopy(COPY_26, 'testing')),
    });
    expect(voucherCount(vouchersFile('testing'))).toBe(1);
    expect(hashOf(vouchersFile('produccion'))).toBe(production);
    expect(readdirSync(dirname(vouchersFile('produccion'))).sort()).toEqual(productionFolder);
  });
});
