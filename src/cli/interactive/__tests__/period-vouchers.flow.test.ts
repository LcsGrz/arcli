import { Separator } from '@inquirer/core';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BACK } from '../../../modules/interactive/wizard';
import type { IssuedVoucher } from '../../../modules/vouchers/voucher-history';
import { NO_SALES_POINTS } from '../../../testing/arca-gateways';
import { stripAnsi } from '../../../ui';
import { loadLocalRuntime } from '../../arca-runtime';
import {
  facturasA,
  neighbors,
  outFolder,
  run,
  seed,
  useVatBookCommand,
  voucher,
} from '../../commands/__tests__/libro-iva.fixture';
import type { Choice } from '../prompts';
import { runQueriesMenu } from '../queries.flow';
import type { InteractiveSession } from '../session';

import { createScript, onlyChoices, rejecting, type ScriptedAnswer } from './script';

/*
 * Consultas > "Comprobantes de un período": lo mismo que `arcli comprobantes`, sin escribir el comando. Corre
 * `runQueriesMenu` de verdad, con la config y la base de SQLite de verdad del fixture de `arcli libro-iva` (15/12/2026,
 * producción). Se reemplazan las preguntas, por un guion, y el gateway de ARCA, que no se llama nunca de verdad.
 */

vi.mock('../../version', () => ({ CLI_VERSION: '2.9.0' }));
vi.mock('ora', async () => (await import('./fake-ora')).fakeOra());

vi.mock('../../../services/arca/arca-client.factory', () => ({
  ArcaClientFactory: class {
    public create(): never {
      throw new Error('No se va a ARCA de verdad en un test.');
    }
  },
}));

let script = createScript([]);

vi.mock('../prompts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../prompts')>();

  return {
    ...original,
    askTextStep: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
    chooseOne: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args),
    chooseOrTypeStep: (...args: Parameters<typeof script.chooseOrTypeStep>) => script.chooseOrTypeStep(...args),
    chooseStep: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args),
    confirm: (message: string, yesLabel: string, noLabel = 'Cancelar') =>
      script.chooseStep(message, [
        { name: yesLabel, value: true },
        { name: noLabel, value: false },
      ]),
  };
});

const MENU = /consultar/;
const PERIOD = /^¿De qué período/;
const MONTH = /^¿Qué mes/;
const FROM = /^¿Desde qué fecha/;
const TO = /^¿Hasta qué fecha/;
const NEXT = /^¿Y ahora/;
const FILTER = /^¿Qué filtramos/;
const KIND = /^¿Qué comprobantes/;
const POS = /punto de venta/i;
const CLIENT = /cliente/i;
const FORMAT = /formato/i;
const FOLDER = /carpeta/i;
const REPLACE = /reemplaz/i;
const FETCH = /traemos/i;

const OPEN = 'Comprobantes de un período';

useVatBookCommand();

const getLastNumber = vi.fn<(pointOfSale: number, type: number) => Promise<number>>();
const getVoucher = vi.fn<(number: number, pointOfSale: number, type: number) => Promise<IssuedVoucher | undefined>>();

beforeEach(() => {
  getLastNumber.mockReset();
  getVoucher.mockReset();
});

/** Lo que devolvería ARCA para una Factura A. */
const fromArca = (number: number, date = '20261115'): IssuedVoucher => ({
  cae: String(88_000_000_000_000 + number),
  concept: 1,
  currency: 'PES',
  date,
  documentNumber: 30712222227,
  documentTypeCode: 80,
  emissionType: 'CAE',
  exchangeRate: 1,
  ivaAmount: 210,
  netAmount: 1000,
  number,
  total: 1210,
});

function createSession(testing = false): InteractiveSession {
  const runtime = loadLocalRuntime(testing ? { testing: true } : {});

  return {
    arca: {} as never,
    billingGateway: { createVoucher: vi.fn(), getNextVoucherNumber: vi.fn(), getQuotation: vi.fn() },
    historyGateway: { getLastNumber, getVoucher },
    runtime: { ...runtime, certificateNotices: [], context: { cuit: runtime.cuit } } as never,
    salesPoints: NO_SALES_POINTS,
    service: {} as never,
  };
}

interface Screen {
  readonly error?: unknown;
  readonly out: string;
}

async function assistant(
  steps: ReadonlyArray<readonly [RegExp, ScriptedAnswer]>,
  { testing = false }: { readonly testing?: boolean } = {},
): Promise<Screen> {
  let out = '';
  let error: unknown;
  const spies = [process.stdout, process.stderr].map((stream) =>
    vi.spyOn(stream, 'write').mockImplementation((chunk) => {
      out += String(chunk);

      return true;
    }),
  );
  const saved = [process.stdout.columns, process.stderr.columns] as const;

  process.stdout.columns = 0;
  process.stderr.columns = 0;
  script = createScript(steps);

  try {
    await runQueriesMenu(createSession(testing));
  } catch (caught) {
    error = caught;
  } finally {
    [process.stdout.columns, process.stderr.columns] = saved;
    spies.forEach((spy) => spy.mockRestore());
  }

  return { error, out: stripAnsi(out) };
}

/** Sin bordes ni saltos, para buscar frases que la caja parte. */
const flat = (text: string) => text.replace(/[│┃║╏╎┊▎─┌┐└┘╭╮╰╯|\s]+/g, ' ');

/** Lo que muestra el comando, sin color. */
async function command(...args: readonly string[]): Promise<string> {
  const result = await run(['comprobantes', ...args]);

  expect(result.code, result.stderr).toBe(0);

  return stripAnsi(result.stdout).trim();
}

/** El comando equivalente que quedó en pantalla, como argumentos (ninguno de los de estos tests tiene espacios). */
function equivalentArgs(out: string): string[] {
  const commands = [...out.matchAll(/arcli comprobantes(?: [^\s│]+)*/g)]
    .map(([line]) => line)
    .filter((line) => / --(periodo|desde) /.test(line));
  const last = commands.at(-1);

  expect(last, `sin comando equivalente en:\n${out}`).toBeDefined();

  return (last ?? '').split(' ').slice(2);
}

const asked = () => script.chooseStep.mock.calls.map(([message]) => message);
const choicesOf = (question: RegExp, call = 0) => {
  const calls = script.chooseStep.mock.calls.filter(([message]) => question.test(message));
  const choices = calls.at(call)?.[1] as ReadonlyArray<Choice<unknown> | Separator> | undefined;

  return onlyChoices(choices ?? []).map(({ name }) => stripAnsi(name));
};

const month = [
  [MENU, OPEN],
  [PERIOD, 'Este mes'],
] as const;
const leave = [
  [NEXT, BACK],
  [MENU, BACK],
] as const;

const NOVEMBER = [
  [MENU, OPEN],
  [PERIOD, 'Mes anterior'],
] as const;

async function seedSample(): Promise<void> {
  await seed([
    voucher({ fecha: '2026-12-15', numero: 1, puntoVenta: 3, tipo: 6, receptorNombre: 'De hoy' }),
    voucher({ fecha: '2026-12-14', numero: 1, puntoVenta: 4, tipo: 1, receptorNombre: 'De ayer' }),
    voucher({ fecha: '2026-12-02', numero: 1, puntoVenta: 3, tipo: 3, receptorNombre: 'Una nota' }),
    voucher({ fecha: '2026-11-10', numero: 2, puntoVenta: 3, tipo: 11, receptorNombre: 'De noviembre' }),
    voucher({ fecha: '2026-03-05', numero: 3, puntoVenta: 3, tipo: 11, receptorNombre: 'De marzo' }),
  ]);
}

// Tests primero: con `it.fails` hasta que el flujo exista.
describe('el menú y el período', () => {
  it.fails('Consultas lo ofrece junto a los comprobantes emitidos, con la marca (nuevo)', async () => {
    await assistant([[MENU, BACK]]);

    const names = choicesOf(MENU);

    expect(names[1]).toBe(`${OPEN} (nuevo)`);
    expect(names[0]).toBe('Mis comprobantes');
  });

  it.fails('pregunta el período con "Este mes" marcado', async () => {
    await assistant([
      [MENU, OPEN],
      [PERIOD, BACK],
      [MENU, BACK],
    ]);

    expect(choicesOf(PERIOD)).toEqual([
      'Hoy',
      'Ayer',
      'Esta semana',
      'Este mes',
      'Mes anterior',
      'Este año',
      'Otro mes',
      'Entre dos fechas',
    ]);

    const call = script.chooseStep.mock.calls.find(([message]) => PERIOD.test(message));
    const marked = onlyChoices(call?.[1] as never).find((choice) => choice.value === call?.[2]);

    expect(marked?.name).toBe('Este mes');
  });

  it.fails.each([
    ['Hoy', ['--periodo', 'hoy']],
    ['Ayer', ['--periodo', 'ayer']],
    ['Esta semana', ['--periodo', 'semana']],
    ['Este mes', ['--periodo', 'mes']],
    ['Mes anterior', ['--periodo', '11/2026']],
    ['Este año', ['--periodo', 'año']],
  ])('%s: muestra enseguida lo mismo que el comando y su equivalente', async (answer, flags) => {
    await seedSample();

    const screen = await assistant([[MENU, OPEN], [PERIOD, answer], ...leave]);
    const expected = await command(...flags);

    expect(screen.error).toBeUndefined();
    expect(screen.out).toContain(expected);
    expect(equivalentArgs(screen.out)).toEqual(flags);
  });

  it.fails('Otro mes valida el mes al escribirlo', async () => {
    await seedSample();

    const screen = await assistant([
      [MENU, OPEN],
      [PERIOD, 'Otro mes'],
      [MONTH, rejecting('03/2026', ['13/2026', /mes/i], ['marzo', /mes/i])],
      ...leave,
    ]);

    expect(screen.out).toContain(await command('--periodo', '03/2026'));
    expect(equivalentArgs(screen.out)).toEqual(['--periodo', '03/2026']);
  });

  it.fails('Entre dos fechas valida cada una y que no estén al revés', async () => {
    await seedSample();

    const screen = await assistant([
      [MENU, OPEN],
      [PERIOD, 'Entre dos fechas'],
      [FROM, rejecting('01/11/2026', ['31/02/2026', /fecha/i])],
      [TO, rejecting('03/12/2026', ['31/10/2026', /anterior/i])],
      ...leave,
    ]);
    const flags = ['--desde', '01/11/2026', '--hasta', '03/12/2026'];

    expect(screen.out).toContain(await command(...flags));
    expect(equivalentArgs(screen.out)).toEqual(flags);
  });

  it.fails('Esc vuelve un paso', async () => {
    await assistant([
      [MENU, OPEN],
      [PERIOD, 'Entre dos fechas'],
      [FROM, '01/11/2026'],
      [TO, BACK],
      [FROM, BACK],
      [PERIOD, 'Otro mes'],
      [MONTH, BACK],
      [PERIOD, BACK],
      [MENU, BACK],
    ]);

    expect(script.remaining()).toBe(0);
  });

  it.fails('el comando lleva el entorno cuando no es el de la config', async () => {
    const screen = await assistant([...month, ...leave], { testing: true });

    expect(equivalentArgs(screen.out)).toEqual(['--periodo', 'mes', '--testing']);
    expect(screen.out).toContain(await command('--periodo', 'mes', '--testing'));
  });
});

describe('sin nada guardado', () => {
  it.fails('lo explica y ofrece cambiar el período, sin exportar ni traer', async () => {
    const screen = await assistant([...month, [NEXT, 'Cambiar el período'], [PERIOD, BACK], [MENU, BACK]]);

    expect(flat(screen.out)).toContain('No hay comprobantes guardados');
    expect(choicesOf(NEXT)).toEqual(['Cambiar el período']);
    expect(getVoucher).not.toHaveBeenCalled();
  });
});

describe('filtros', () => {
  it.fails('se combinan, van al comando equivalente y se pueden sacar', async () => {
    await seedSample();

    const screen = await assistant([
      ...month,
      [NEXT, 'Filtrar'],
      [FILTER, 'Tipo'],
      [KIND, 'Factura A'],
      [NEXT, 'Filtrar'],
      [FILTER, 'Punto de venta'],
      [POS, '4'],
      ...leave,
    ]);
    const flags = ['fa', '--periodo', 'mes', '--pv', '4'];

    expect(equivalentArgs(screen.out)).toEqual(flags);
    expect(screen.out).toContain(await command(...flags));

    const removed = await assistant([
      ...month,
      [NEXT, 'Filtrar'],
      [FILTER, 'Tipo'],
      [KIND, 'Factura A'],
      [NEXT, 'Filtrar'],
      [FILTER, 'Tipo'],
      [KIND, 'Todos'],
      ...leave,
    ]);

    expect(equivalentArgs(removed.out)).toEqual(['--periodo', 'mes']);
  });

  it.fails('por cliente: un documento que no está guardado', async () => {
    await seedSample();

    const screen = await assistant([
      ...month,
      [NEXT, 'Filtrar'],
      [FILTER, 'Cliente'],
      [CLIENT, rejecting('30-71222222-7', ['nadie', /CUIT|cliente/i])],
      ...leave,
    ]);
    const flags = ['--periodo', 'mes', '--cliente', '30712222227'];

    expect(equivalentArgs(screen.out)).toEqual(flags);
    expect(screen.out).toContain(await command(...flags));
  });
});

describe('exportar', () => {
  it.fails.each(['csv', 'json'])('en %s escribe lo mismo que el comando y muestra cómo repetirlo', async (format) => {
    await seedSample();

    const screen = await assistant([
      ...month,
      [NEXT, 'Exportar'],
      [FORMAT, format.toUpperCase()],
      [FOLDER, outFolder()],
      ...leave,
    ]);
    const file = join(outFolder(), `comprobantes-2026-12-01-a-2026-12-31.${format}`);

    expect(screen.error).toBeUndefined();
    expect(existsSync(file)).toBe(true);

    const written = readFileSync(file, 'utf8');
    const args = equivalentArgs(screen.out);

    expect(args).toEqual(['--periodo', 'mes', '--exportar', file]);

    await command(...args, '--reemplazar');

    expect(readFileSync(file, 'utf8')).toBe(written);
  });

  it.fails('si ya existe, pregunta si reemplazarlo', async () => {
    await seedSample();

    const file = join(outFolder(), 'comprobantes-2026-12-01-a-2026-12-31.csv');

    writeFileSync(file, 'no me pises');

    await assistant([...month, [NEXT, 'Exportar'], [FORMAT, 'CSV'], [FOLDER, outFolder()], [REPLACE, 'No'], ...leave]);

    expect(readFileSync(file, 'utf8')).toBe('no me pises');

    const replaced = await assistant([
      ...month,
      [NEXT, 'Exportar'],
      [FORMAT, 'CSV'],
      [FOLDER, outFolder()],
      [REPLACE, 'Sí'],
      ...leave,
    ]);

    expect(readFileSync(file, 'utf8')).toContain('Fecha;Tipo');
    expect(equivalentArgs(replaced.out)).toContain('--reemplazar');
  });
});

describe('traer de ARCA los que faltan', () => {
  const series = { desde: 101, hasta: 105, puntoVenta: 3, tipo: 1 };

  const seedGap = () => seed([...facturasA(101, 102, 105), ...neighbors(series)]);

  it.fails('no se ofrece si no falta ninguno', async () => {
    await seed([...facturasA(101, 102), ...neighbors({ ...series, hasta: 102 })]);
    await assistant([...NOVEMBER, ...leave]);

    expect(choicesOf(NEXT)).toContain('Cambiar el período');
    expect(choicesOf(NEXT).some((name) => name.startsWith('Traer'))).toBe(false);
  });

  it.fails('dice cuántos va a pedir, los trae y vuelve a mostrar los totales', async () => {
    await seedGap();
    getVoucher.mockImplementation(async (number) => fromArca(number));

    const screen = await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave]);

    expect(flat(screen.out)).toContain('Vamos a pedirle a ARCA 2 comprobantes');
    expect(getVoucher.mock.calls.map(([number]) => number).toSorted()).toEqual([103, 104]);
    expect(screen.out).toContain(await command('--periodo', '11/2026'));
    expect(flat(screen.out)).not.toContain('103: ');
  });

  it.fails('uno que ARCA dice que no existe no frena a los demás', async () => {
    await seedGap();
    getVoucher.mockImplementation(async (number) => (number === 103 ? undefined : fromArca(number)));

    const screen = await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave]);

    expect(screen.error).toBeUndefined();
    expect(flat(screen.out)).toContain('ARCA no tiene');
    expect(await command('--periodo', '11/2026', '--json')).toContain('"numero": 104');
  });

  it.fails('uno de otro período se guarda y no cuenta en el total', async () => {
    await seedGap();
    getVoucher.mockImplementation(async (number) => fromArca(number, number === 104 ? '20261202' : '20261104'));

    await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave]);

    expect(await command('--periodo', '11/2026', '--json')).not.toContain('"numero": 104');
    expect(await command('--periodo', '12/2026', '--json')).toContain('"numero": 104');
  });

  it.fails('sin saber hasta cuál, le pide a ARCA el último', async () => {
    await seed([...facturasA(101, 102), ...neighbors({ ...series, hasta: 102 }, 'siguiente')]);
    getLastNumber.mockResolvedValue(104);
    getVoucher.mockImplementation(async (number) => fromArca(number));

    const screen = await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave]);

    expect(getLastNumber).toHaveBeenCalledWith(3, 1);
    expect(getVoucher.mock.calls.map(([number]) => number).toSorted()).toEqual([103, 104]);
    expect(flat(screen.out)).toContain('Vamos a pedirle a ARCA 2 comprobantes');
    // Con el último anotado, no vuelve a avisar.
    expect(await command('--periodo', '11/2026', '--json')).toContain('"faltantes": []');
  });

  it.fails('con más de 50, avisa que puede tardar y pregunta', async () => {
    await seed([...facturasA(101), ...neighbors({ ...series, hasta: 101 }, 'siguiente')]);
    getLastNumber.mockResolvedValue(160);
    getVoucher.mockImplementation(async (number) => fromArca(number));

    const screen = await assistant([...NOVEMBER, [NEXT, 'Traer'], [FETCH, 'No'], ...leave]);

    expect(flat(screen.out)).toContain('Vamos a pedirle a ARCA 59 comprobantes');
    expect(flat(screen.out)).toContain('puede tardar');
    expect(getVoucher).not.toHaveBeenCalled();
    expect(asked().filter((message) => FETCH.test(message))).toHaveLength(1);
  });

  it.fails('cortado con Ctrl+C, no pierde lo ya guardado', async () => {
    await seed([...facturasA(101, 112), ...neighbors({ ...series, hasta: 112 })]);
    getVoucher.mockImplementation((number) => {
      if (number < 107) {
        return Promise.resolve(fromArca(number));
      }

      process.emit('SIGINT', 'SIGINT');

      return new Promise(() => undefined);
    });

    const screen = await assistant([...NOVEMBER, [NEXT, 'Traer']]);
    const saved = await command('--periodo', '11/2026', '--json');

    expect((screen.error as Error).name).toBe('ExitPromptError');
    expect(saved).toContain('"numero": 102');
    expect(saved).toContain('"numero": 105');
    expect(getVoucher.mock.calls.length).toBeLessThan(10);
  });
});
