import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { forgetIssued } from '../../testing/local-data-seed';
import { stripAnsi } from '../../ui';
import { reportCliError } from '../error-output';
import { createProgram } from '../program';

import { PROFILE_CUIT } from './arca-profile.fixture';
import { CLIENT_CUIT, CLOCK_CONFIG, sdk, setClock, useClockFixture } from './clock.fixture';

/**
 * Tests primero de "elegir la cuenta al emitir una FCE": `--cuenta <nombre|CBU>` y la clave `"cuenta"` de `--cargar`
 * eligen una de las cuentas guardadas (`config agregar cuenta`); sin elegir, va la predeterminada, como en la 2.7. Se
 * mira lo que recibe ARCA: el CBU en el opcional 2101 y su alias en el 2102.
 */

vi.mock('@arcasdk/core', async (original) =>
  (await import('./clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);
vi.mock('../spinner', () => ({
  startSpinner: () => null,
  withSpinner: (_text: unknown, run: () => unknown) => run(),
}));

const profile = useClockFixture();

// CBUs de prueba (los de los demás tests), con dígitos verificadores válidos.
const NACION = '0110599520000012345678';
const GALICIA = '0170099220000067797370';
const SIN_ALIAS = '2850590940090418135201';
/** Un CBU válido que no está guardado. */
const AJENO = '0720000700000001234565';

/** nacion (predeterminada, con alias), galicia (con alias) y otra sin alias. */
const ACCOUNTS = {
  aliasCbu: 'alias.nacion',
  cbu: NACION,
  cuentas: [
    { alias: 'alias.nacion', cbu: NACION, nombre: 'nacion' },
    { alias: 'alias.galicia', cbu: GALICIA, nombre: 'galicia' },
    { cbu: SIN_ALIAS, nombre: 'sinalias' },
  ],
};
/** Las mismas, sin predeterminada (se borró la que era: P5 del diseño). */
const WITHOUT_DEFAULT = { cuentas: ACCOUNTS.cuentas };

const FCE = ['-m', '5000000', '--cs', '--cuit', String(CLIENT_CUIT), '--ir-ri'];
const ITEM = {
  concepto: 'servicios',
  ivaReceptor: 'responsable-inscripto',
  montoTotal: 5_000_000,
  numeroDocumento: CLIENT_CUIT,
  tipoDocumento: 'cuit',
};

beforeEach(() => {
  profile.writeConfig(profile.configWith(profile.healthy, { ...CLOCK_CONFIG, ...ACCOUNTS }));
  setClock(new Date('2026-11-10T15:00:00Z'));
});

function useConfig(extra: Record<string, unknown>): void {
  profile.writeConfig(profile.configWith(profile.healthy, { ...CLOCK_CONFIG, ...extra }));
}

/** El `--cargar` en la carpeta del test. */
function cargar(json: unknown): string[] {
  const path = join(profile.configDirectory, 'comprobante.json');

  writeFileSync(path, JSON.stringify(json), 'utf8');

  return ['--cargar', path];
}

/** El JSON de error de stderr, como lo escribe `index.ts`; solo el de esta corrida (un test puede correr dos). */
async function runError(argv: readonly string[]): Promise<Record<string, unknown>> {
  const before = profile.stderr.length;

  try {
    await createProgram().parseAsync(['node', 'arcli', ...argv, '--json']);
  } catch (error) {
    reportCliError(error, true);

    return JSON.parse(profile.stderr.slice(before)) as Record<string, unknown>;
  }

  throw new Error(`se esperaba un error con ${argv.join(' ')}`);
}

async function emit(args: readonly string[]): Promise<void> {
  await createProgram().parseAsync(['node', 'arcli', ...args, '--emitir', '--json']);
}

/** El CBU (2101) y el alias (2102) de cada solicitud a ARCA, en orden. */
function sentAccounts(): Array<{ alias?: string; cbu?: string }> {
  return sdk.wsfe.createVoucher.mock.calls.map(([request]) => {
    const optionals = (request as { Opcionales?: Array<{ Id: string; Valor: string }> }).Opcionales ?? [];
    const value = (id: string) => optionals.find((optional) => optional.Id === id)?.Valor;
    const alias = value('2102');

    return { cbu: value('2101'), ...(alias === undefined ? {} : { alias }) };
  });
}

describe('--cuenta en una factura FCE', () => {
  it('por nombre: va el CBU y el alias de esa cuenta, no los de la predeterminada', async () => {
    await emit(['fcea', ...FCE, '--cuenta', 'galicia']);

    expect(sentAccounts()).toEqual([{ alias: 'alias.galicia', cbu: GALICIA }]);
  });

  it('por nombre, escrito con mayúsculas: se busca como se guarda', async () => {
    await emit(['fcea', ...FCE, '--cuenta', 'Galicia']);

    expect(sentAccounts()).toEqual([{ alias: 'alias.galicia', cbu: GALICIA }]);
  });

  it('por CBU guardado, con espacios: va ese CBU y su alias', async () => {
    await emit(['fcec', ...FCE, '--cuenta', ` ${GALICIA} `]);

    expect(sentAccounts()).toEqual([{ alias: 'alias.galicia', cbu: GALICIA }]);
  });

  it('una cuenta sin alias: no va el alias de la predeterminada', async () => {
    await emit(['fcea', ...FCE, '--cuenta', 'sinalias']);

    expect(sentAccounts()).toEqual([{ cbu: SIN_ALIAS }]);
  });

  it('sin predeterminada, elegir una alcanza', async () => {
    useConfig(WITHOUT_DEFAULT);
    await emit(['fcea', ...FCE, '--cuenta', 'galicia']);

    expect(sentAccounts()).toEqual([{ alias: 'alias.galicia', cbu: GALICIA }]);
  });
  // El resultado de la emisión, no solo la vista previa: es lo que queda en pantalla después de emitir.
  it('el comprobante emitido muestra el nombre de la cuenta al lado del CBU', async () => {
    const before = profile.stdout.length;

    await createProgram().parseAsync(['node', 'arcli', 'fcea', ...FCE, '--cuenta', 'galicia', '--emitir']);

    const text = stripAnsi(profile.stdout.slice(before));

    expect(text).toContain(`${GALICIA} (galicia)`);
  });
});

describe('sin elegir cuenta', () => {
  it('va la predeterminada, como en la 2.7', async () => {
    await emit(['fcea', ...FCE]);

    expect(sentAccounts()).toEqual([{ alias: 'alias.nacion', cbu: NACION }]);
  });

  it('sin predeterminada es el error de siempre, con la lista de cuentas', async () => {
    useConfig(WITHOUT_DEFAULT);

    const error = await runError(['fcea', ...FCE, '--emitir']);

    expect(error).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    expect(error.sugerencia).toContain(`galicia (${GALICIA})`);
    expect(sdk.wsfe.createVoucher).not.toHaveBeenCalled();
  });
});

describe('--cuenta mal usada', () => {
  it.each([
    ['--cbu', ['--cbu', GALICIA]],
    ['--alias', ['--alias', 'otro.alias']],
  ])('con %s es un error que nombra los dos flags, y no se emite', async (flag, extra) => {
    const error = await runError(['fcea', ...FCE, '--cuenta', 'galicia', ...extra, '--emitir']);

    expect(error.codigo).toBe('INPUT_VALIDATION_ERROR');
    expect(error.error).toContain('`--cuenta`');
    expect(error.error).toContain(`\`${flag}\``);
    expect(sdk.wsfe.createVoucher).not.toHaveBeenCalled();
  });

  it('un nombre que no está guardado: error con la lista de cuentas', async () => {
    const error = await runError(['fcea', ...FCE, '--cuenta', 'bna', '--emitir']);

    expect(error.codigo).toBe('INPUT_VALIDATION_ERROR');
    expect(error.error).toBe('No hay una cuenta guardada con el nombre bna.');
    expect(error.sugerencia).toContain(`nacion (${NACION}), galicia (${GALICIA}), sinalias (${SIN_ALIAS})`);
    expect(sdk.wsfe.createVoucher).not.toHaveBeenCalled();
  });

  it('un CBU que no está guardado: error, no se usa como `--cbu`', async () => {
    const error = await runError(['fcea', ...FCE, '--cuenta', AJENO, '--emitir']);

    expect(error.codigo).toBe('INPUT_VALIDATION_ERROR');
    expect(error.error).toBe(`No hay una cuenta guardada con el CBU ${AJENO}.`);
    expect(error.sugerencia).toContain('usá `--cbu`');
    expect(error.sugerencia).toContain(`galicia (${GALICIA})`);
    expect(error.sugerencia).toContain('`arcli config agregar cuenta <CBU> [ALIAS]`');
    expect(sdk.wsfe.createVoucher).not.toHaveBeenCalled();
  });

  it('sin cuentas guardadas: el error lo dice', async () => {
    useConfig({});

    const error = await runError(['fcea', ...FCE, '--cuenta', 'galicia', '--emitir']);

    expect(error.codigo).toBe('INPUT_VALIDATION_ERROR');
    expect(error.error).toBe('No hay una cuenta guardada con el nombre galicia.');
    expect(error.sugerencia).toContain('No hay cuentas guardadas.');
  });
});

describe('"cuenta" en --cargar', () => {
  it('un comprobante: va la cuenta del archivo', async () => {
    await emit(['fcea', ...cargar({ ...ITEM, cuenta: 'galicia' })]);

    expect(sentAccounts()).toEqual([{ alias: 'alias.galicia', cbu: GALICIA }]);
  });

  it('un lote: cada comprobante con la suya, y sin "cuenta" la predeterminada', async () => {
    sdk.wsfe.getLastVoucher.mockResolvedValueOnce({ cbteNro: 41 }).mockResolvedValueOnce({ cbteNro: 42 });
    await emit(['fcea', ...cargar([{ ...ITEM, cuenta: 'galicia' }, ITEM, { ...ITEM, cuenta: SIN_ALIAS }])]);

    expect(sentAccounts()).toEqual([
      { alias: 'alias.galicia', cbu: GALICIA },
      { alias: 'alias.nacion', cbu: NACION },
      { cbu: SIN_ALIAS },
    ]);
  });

  it('`--cuenta` en un lote vale para todos los comprobantes', async () => {
    await emit(['fcea', '--cuenta', 'galicia', ...cargar([ITEM, { ...ITEM, cuenta: 'sinalias' }])]);

    expect(sentAccounts()).toEqual([
      { alias: 'alias.galicia', cbu: GALICIA },
      { alias: 'alias.galicia', cbu: GALICIA },
    ]);
  });

  it.each([
    ['cbu', { cbu: GALICIA }],
    ['aliasCbu', { aliasCbu: 'otro.alias' }],
  ])('"cuenta" con "%s" en el mismo comprobante: BATCH_VALIDATION_ERROR con su índice', async (key, extra) => {
    const error = await runError(['fcea', ...cargar([ITEM, { ...ITEM, cuenta: 'galicia', ...extra }]), '--emitir']);

    expect(error).toMatchObject({
      codigo: 'BATCH_VALIDATION_ERROR',
      detalles: { comprobantes: [{ codigo: 'INPUT_VALIDATION_ERROR', indice: 2 }] },
    });
    expect(JSON.stringify(error.detalles)).toContain('cuenta');
    expect(JSON.stringify(error.detalles)).toContain(key);
    expect(sdk.wsfe.createVoucher).not.toHaveBeenCalled();
  });

  it('una "cuenta" vacía: error que pide el nombre o el CBU, con la lista de las guardadas', async () => {
    const error = await runError(['fcea', ...cargar({ ...ITEM, cuenta: ' ' }), '--emitir']);

    expect(error.codigo).toBe('INPUT_VALIDATION_ERROR');
    expect(error.error).toBe('La cuenta está vacía: decí el nombre o el CBU de una cuenta guardada.');
    expect(error.sugerencia).toBe(`Las guardadas: nacion (${NACION}), galicia (${GALICIA}), sinalias (${SIN_ALIAS}).`);
    expect(sdk.wsfe.createVoucher).not.toHaveBeenCalled();
  });

  it('una "cuenta" vacía sin cuentas guardadas: el mismo error, sin una lista vacía', async () => {
    useConfig({});

    const error = await runError(['fcea', ...cargar({ ...ITEM, cuenta: '' }), '--emitir']);

    expect(error.error).toBe('La cuenta está vacía: decí el nombre o el CBU de una cuenta guardada.');
    expect(error.sugerencia).toBeNull();
  });

  it('una "cuenta" que no está guardada en un lote: BATCH_VALIDATION_ERROR con su índice y la lista', async () => {
    const error = await runError(['fcea', ...cargar([ITEM, ITEM, { ...ITEM, cuenta: 'bna' }]), '--emitir']);

    expect(error).toMatchObject({
      codigo: 'BATCH_VALIDATION_ERROR',
      detalles: {
        comprobantes: [
          {
            codigo: 'INPUT_VALIDATION_ERROR',
            error: 'No hay una cuenta guardada con el nombre bna.',
            indice: 3,
          },
        ],
      },
    });
    expect(sdk.wsfe.createVoucher).not.toHaveBeenCalled();
  });
});

describe('el flag gana al archivo', () => {
  it.each([
    ['"cuenta"', { cuenta: 'sinalias' }],
    ['"cbu" y "aliasCbu"', { aliasCbu: 'alias.archivo', cbu: AJENO }],
    ['"cbu" sin alias', { cbu: SIN_ALIAS }],
    ['"aliasCbu" sin CBU', { aliasCbu: 'alias.archivo' }],
    ['"aliasCbu" con el "cbu" de esa misma cuenta', { aliasCbu: 'alias.archivo', cbu: GALICIA }],
  ])('`--cuenta` descarta %s del archivo', async (_name, file) => {
    await emit(['fcea', '--cuenta', 'galicia', ...cargar({ ...ITEM, ...file })]);

    expect(sentAccounts()).toEqual([{ alias: 'alias.galicia', cbu: GALICIA }]);
  });

  it('`--alias` solo no descarta la "cuenta" del archivo: va su CBU, con el alias del flag', async () => {
    await emit(['fcea', '--alias', 'otro.alias', ...cargar({ ...ITEM, cuenta: 'galicia' })]);

    expect(sentAccounts()).toEqual([{ alias: 'otro.alias', cbu: GALICIA }]);
  });

  it('`--cbu` descarta la "cuenta" del archivo: va el CBU del flag, con su alias guardado', async () => {
    await emit(['fcea', '--cbu', GALICIA, ...cargar({ ...ITEM, cuenta: 'sinalias' })]);

    expect(sentAccounts()).toEqual([{ alias: 'alias.galicia', cbu: GALICIA }]);
  });
});

it('"Datos del JSON que un flag descarta" nombra `--cuenta` y lo que descarta', () => {
  const rules = readFileSync(new URL('../../../docs/validation-rules.md', import.meta.url), 'utf8');
  const section = rules.split('### Datos del JSON que un flag descarta')[1]?.split('\n### ')[0] ?? '';
  const row = section.split(/\r?\n/).find((line) => /^\|[^|]*`--cuenta`/.test(line)) ?? '';

  expect(row).toContain('`cbu`');
  expect(row).toContain('`aliasCbu`');
  expect(row).toContain('`cuenta`');
});

describe('--cbu de una cuenta guardada', () => {
  it('sin --alias va el alias guardado de esa cuenta, aunque no sea la predeterminada', async () => {
    await emit(['fcea', ...FCE, '--cbu', GALICIA]);

    expect(sentAccounts()).toEqual([{ alias: 'alias.galicia', cbu: GALICIA }]);
  });

  it('lo mismo con "cbu" en --cargar, sin "aliasCbu"', async () => {
    await emit(['fcea', ...cargar({ ...ITEM, cbu: GALICIA })]);

    expect(sentAccounts()).toEqual([{ alias: 'alias.galicia', cbu: GALICIA }]);
  });

  it('con --alias va el del flag', async () => {
    await emit(['fcea', ...FCE, '--cbu', GALICIA, '--alias', 'otro.alias']);

    expect(sentAccounts()).toEqual([{ alias: 'otro.alias', cbu: GALICIA }]);
  });

  it('una cuenta guardada sin alias: no va el de la predeterminada', async () => {
    await emit(['fcea', ...FCE, '--cbu', SIN_ALIAS]);

    expect(sentAccounts()).toEqual([{ cbu: SIN_ALIAS }]);
  });

  it('un CBU que no está guardado: va solo, sin alias', async () => {
    await emit(['fcea', ...FCE, '--cbu', AJENO]);

    expect(sentAccounts()).toEqual([{ cbu: AJENO }]);
  });

  // `--cbu` es un CBU: el nombre de una cuenta no lo elige (para eso está `--cuenta`), es un CBU inválido.
  it.each([
    ['`--cbu galicia`', () => ['fcea', ...FCE, '--cbu', 'galicia', '--emitir']],
    ['`--cbu Galicia`', () => ['fcea', ...FCE, '--cbu', 'Galicia', '--emitir']],
    ['"cbu": "galicia" en --cargar', () => ['fcea', ...cargar({ ...ITEM, cbu: 'galicia' }), '--emitir']],
  ])('%s con una cuenta galicia guardada: el error del CBU inválido, no esa cuenta', async (_name, argv) => {
    const error = await runError(argv());

    expect(error.codigo).toBe('INPUT_VALIDATION_ERROR');
    expect(error.detalles).toEqual([
      { mensaje: 'El CBU no es válido: debe tener 22 dígitos. Revisá que esté bien escrito.', ruta: ['cbu'] },
    ]);
    expect(sdk.wsfe.createVoucher).not.toHaveBeenCalled();
  });
});

describe('--cuenta donde no va una cuenta: el mismo error que --cbu', () => {
  const associated = (shortcut: string) => ['--ac', shortcut, '--apv', '3', '--ar', '12'];

  /** El error con `--cbu`, con el nombre del flag cambiado: así se compara el texto entero. */
  async function cbuErrorAsCuenta(args: readonly string[]): Promise<Record<string, unknown>> {
    const error = await runError([...args, '--cbu', GALICIA, '--emitir']);

    return { ...error, error: String(error.error).replaceAll('`--cbu`', '`--cuenta`') };
  }

  it.each([
    ['nota de crédito FCE', ['ncea', ...FCE, ...associated('fcea')]],
    ['nota de débito FCE', ['ndea', ...FCE, ...associated('fcea')]],
    ['factura A', ['fa', ...FCE]],
    ['recibo C', ['rc', '-m', '1000', '--cs', '--cfinal']],
    ['factura con el atajo largo', ['factura', 'b', '-m', '1000', '--cs', '--cfinal']],
  ])('%s', async (_name, args) => {
    const expected = await cbuErrorAsCuenta(args);

    expect(expected.codigo).toBe('INPUT_VALIDATION_ERROR');
    expect(await runError([...args, '--cuenta', 'galicia', '--emitir'])).toEqual(expected);
    expect(sdk.wsfe.createVoucher).not.toHaveBeenCalled();
  });

  it.each([
    ['nota de crédito FCE', ['ncea', ...FCE, ...associated('fcea')]],
    ['factura A', ['fa', ...FCE]],
  ])('%s, con una cuenta que no está guardada: primero, que no la lleva', async (_name, args) => {
    const error = await runError([...args, '--cuenta', 'bna', '--emitir']);

    expect(error.codigo).toBe('INPUT_VALIDATION_ERROR');
    expect(error.error).toContain('`--cuenta`');
    expect(error.error).not.toContain('No hay una cuenta guardada');
  });

  it.each([
    ['factura A, por flags', ['fa', ...FCE, '--cuenta', 'galicia', '--cbu', GALICIA], 'solo aplica'],
    ['factura A, en --cargar', ['fa', ...FCE], 'solo aplica', { cbu: GALICIA, cuenta: 'galicia' }],
    [
      'nota FCE, por flags',
      ['ncea', ...FCE, ...associated('fcea'), '--cuenta', 'galicia', '--cbu', GALICIA],
      'no lleva',
    ],
    ['nota FCE, en --cargar', ['ncea', ...FCE, ...associated('fcea')], 'no lleva', { cbu: GALICIA, cuenta: 'galicia' }],
  ])(
    '%s: con la cuenta y el CBU juntos, primero que no los lleva',
    async (_name, args, expected, file?: Record<string, unknown>) => {
      const error = await runError([...args, ...(file ? cargar(file) : []), '--emitir']);

      expect(error.codigo).toBe('INPUT_VALIDATION_ERROR');
      expect(error.error).toContain(expected);
      expect(error.error).toContain('`--cbu`');
      expect(error.error).toContain('`--cuenta`');
    },
  );

  it('`factura e` la saltea con el mismo aviso que `--cbu`', async () => {
    const args = ['factura', 'e', '--receptor-nombre', 'ACME LLC', '--receptor-domicilio', '123 Main St'];
    const withItem = [...args, '--pais-destino', '212', '--item', '001|Servicios|1|1500|unidad'];
    const warnings = async (flag: readonly string[]) => {
      const before = profile.stdout.length;

      await forgetIssued(profile.configDirectory, PROFILE_CUIT);
      await emit([...withItem, ...flag]);

      return (JSON.parse(profile.stdout.slice(before)) as { avisos?: unknown }).avisos;
    };

    expect(await warnings(['--cbu', GALICIA])).toEqual(['`--cbu` no aplica a Factura de exportación E y se salteó.']);
    expect(await warnings(['--cuenta', 'galicia'])).toEqual([
      '`--cuenta` no aplica a Factura de exportación E y se salteó.',
    ]);
  });

  it('en la E no existe, igual que `--cbu`', async () => {
    const args = ['fe', '--cliente', 'ACME LLC', '--domicilio-cliente', '123 Main St', '--pais-destino', '212'];
    const withItem = [...args, '--item', '001|Servicios|1|1500|unidad'];

    expect(await runError([...withItem, '--cbu', GALICIA])).toMatchObject({
      error: expect.stringContaining('opción desconocida `--cbu`'),
    });
    expect(await runError([...withItem, '--cuenta', 'galicia'])).toMatchObject({
      error: expect.stringContaining('opción desconocida `--cuenta`'),
    });
  });
});
