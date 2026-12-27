import { Separator } from '@inquirer/core';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AppError } from '../../../lib/errors/app-error';
import { quoteShellArgument } from '../../../lib/shell/shell-argument';
import { BACK } from '../../../modules/interactive/wizard';
import type { IssuedVoucher } from '../../../modules/vouchers/voucher-history';
import { NO_SALES_POINTS } from '../../../testing/arca-gateways';
import { stripAnsi } from '../../../ui';
import { loadLocalRuntime } from '../../arca-runtime';
import {
  exportVoucher,
  facturasA,
  neighbors,
  outFolder,
  run,
  seed,
  seedClient,
  seedLastNumber,
  useVatBookCommand,
  voucher,
} from '../../commands/__tests__/libro-iva.fixture';
import { dataDirectory } from '../../data-directory';
import { LOCAL_RECORDS_BUSY_TEXT } from '../../local-records';
import type { Choice } from '../prompts';
import { runQueriesMenu } from '../queries.flow';
import type { InteractiveSession } from '../session';

import { resetSpinners, spinnerTexts } from './fake-ora';
import { createScript, onlyChoices, rejecting, type ScriptedAnswer } from './script';

/*
 * Consultas > "Comprobantes de un período": lo mismo que `arcli comprobantes`, sin escribir el comando. Corre
 * `runQueriesMenu` de verdad, con la config y la base de SQLite de verdad del fixture de `arcli libro-iva` (15/12/2026,
 * producción). Se reemplazan las preguntas, por un guion, y el gateway de ARCA, que no se llama nunca de verdad.
 */

vi.mock('../../version', () => ({ CLI_VERSION: '2.9.0' }));
vi.mock('ora', async () => (await import('./fake-ora')).fakeOra());

const exportGateway = vi.hoisted(() => ({ getLastVoucherNumber: vi.fn(), getVoucher: vi.fn() }));

vi.mock('../../../services/arca/arca-client.factory', () => ({
  ArcaClientFactory: class {
    public createExportGateway() {
      return exportGateway;
    }

    public create(): never {
      throw new Error('No se va a ARCA de verdad en un test.');
    }
  },
}));

/** Con `records` o `clients`, esa base contesta como tomada por otro ARCLI: avisa que espera y tarda. */
const busy = vi.hoisted(() => ({ clients: false, records: false }));
/** La base de comprobantes se lee y no deja escribir. */
const readOnly = vi.hoisted(() => ({ records: false }));

vi.mock('../../../services/data', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../services/data')>();
  const slow = <T extends object>(store: T, base: keyof typeof busy, onWaiting?: () => void): T =>
    new Proxy(store, {
      get: (target, property) => {
        const method = Reflect.get(target, property) as (...args: unknown[]) => Promise<unknown>;

        return async (...args: unknown[]) => {
          if (base === 'records' && readOnly.records && /^(record|save)/.test(String(property))) {
            const { LocalDataError } = await import('../../../modules/local-data/local-data-error');

            throw new LocalDataError('read-only', 'La base es de solo lectura.');
          }

          if (busy[base]) {
            onWaiting?.();
            await new Promise((resolve) => setTimeout(resolve, 5));
          }

          return method.apply(target, args);
        };
      },
    });

  return {
    ...original,
    openSqliteClientStore: (options: Parameters<typeof original.openSqliteClientStore>[0]) =>
      slow(original.openSqliteClientStore(options), 'clients', options.onWaiting),
    openSqliteVoucherRecordStore: (options: Parameters<typeof original.openSqliteVoucherRecordStore>[0]) =>
      slow(original.openSqliteVoucherRecordStore(options), 'records', options.onWaiting),
  };
});

/** Lo que pasa justo después de contestar una pregunta. */
let afterAnswer: ((answer: unknown) => void) | undefined;
let script = createScript([]);

vi.mock('../prompts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../prompts')>();

  return {
    ...original,
    askTextStep: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
    chooseOne: async (...args: Parameters<typeof script.chooseStep>) => {
      const answer = await script.chooseStep(...args);

      afterAnswer?.(answer);

      return answer;
    },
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
const KEEP = /seguimos/i;

const OPEN = 'Comprobantes de un período';

useVatBookCommand();

const getLastNumber = vi.fn<(pointOfSale: number, type: number) => Promise<number>>();
const getVoucher = vi.fn<(number: number, pointOfSale: number, type: number) => Promise<IssuedVoucher | undefined>>();

beforeEach(() => {
  getLastNumber.mockReset();
  getVoucher.mockReset();
  exportGateway.getLastVoucherNumber.mockReset();
  exportGateway.getVoucher.mockReset();
  afterAnswer = undefined;
  Object.assign(busy, { clients: false, records: false });
  readOnly.records = false;
  resetSpinners();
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

/** Lo que devolvería ARCA para una Factura E. */
const fromArcaExport = (number: number, date: string) => ({
  arcaType: 19,
  cae: String(77_000_000_000_000 + number),
  currencyCode: 'DOL',
  date,
  destinationCountry: 203,
  exchangeRate: 1000,
  clientName: 'Acme Inc',
  clientAddress: 'Calle 1',
  number,
  pointOfSale: 4,
  total: 100,
});

/** Los archivos de la base de comprobantes, para romperla en el medio. */
const databases = () =>
  (readdirSync(dataDirectory(), { recursive: true }) as string[])
    .filter((file) => /comprobantes[^/\\]*\.db$/.test(file))
    .map((file) => join(dataDirectory(), file));

/** Dónde empieza el último panel de totales; falla si no hay ninguno. */
function lastTotals(out: string): number {
  const at = out.lastIndexOf('TOTALES');

  expect(at, out).toBeGreaterThan(-1);

  return at;
}

const fromLastTotals = (out: string) => out.slice(lastTotals(out));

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
  { terminal = false, testing = false }: { readonly terminal?: boolean; readonly testing?: boolean } = {},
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
  const { isTTY } = process.stderr;

  process.stdout.columns = 0;
  // El spinner solo se muestra con stderr en una terminal con ancho.
  Object.assign(process.stderr, terminal ? { columns: 200, isTTY: true } : { columns: 0 });
  script = createScript(steps);

  try {
    await runQueriesMenu(createSession(testing));
  } catch (caught) {
    error = caught;
  } finally {
    [process.stdout.columns, process.stderr.columns] = saved;
    process.stderr.isTTY = isTTY;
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

/**
 * El asistente muestra lo que el comando: las mismas filas y los mismos totales. Los avisos cambian, porque el asistente
 * no manda a escribir comandos.
 */
function expectSameResult(screen: string, shown: string): void {
  const facts = shown.split('\n').filter((line) => /\d{2}\/\d{2}\/\d{4}|Cantidad|Total|No hay comprobantes/.test(line));

  expect(facts.length).toBeGreaterThan(0);

  for (const line of facts) {
    expect(screen).toContain(line);
  }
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

/** Sin los íconos de los botones. */
const actionsAsked = () => choicesOf(NEXT).map((name) => name.replace(/^\W+ /, ''));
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

describe('el menú y el período', () => {
  it('Consultas lo ofrece junto a los comprobantes emitidos, con la marca (nuevo)', async () => {
    await assistant([[MENU, BACK]]);

    const names = choicesOf(MENU);

    expect(names[1]).toBe(`${OPEN} (nuevo)`);
    expect(names[0]).toBe('Mis comprobantes');
  });

  it('pregunta el período con "Este mes" marcado', async () => {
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

  it.each([
    ['Hoy', ['--periodo', 'hoy']],
    ['Ayer', ['--periodo', 'ayer']],
    ['Esta semana', ['--periodo', 'semana']],
    ['Este mes', ['--periodo', 'mes']],
    ['Mes anterior', ['--periodo', '11/2026']],
    ['Este año', ['--periodo', 'anio']],
  ])('%s: muestra enseguida lo mismo que el comando y su equivalente', async (answer, flags) => {
    await seedSample();

    const screen = await assistant([[MENU, OPEN], [PERIOD, answer], ...leave]);
    const expected = await command(...flags);

    expect(screen.error).toBeUndefined();
    expectSameResult(screen.out, expected);
    expect(equivalentArgs(screen.out)).toEqual(flags);
  });

  it('Otro mes valida el mes al escribirlo', async () => {
    await seedSample();

    const screen = await assistant([
      [MENU, OPEN],
      [PERIOD, 'Otro mes'],
      [MONTH, rejecting('03/2026', ['13/2026', /mes/i], ['marzo', /mes/i])],
      ...leave,
    ]);

    expectSameResult(screen.out, await command('--periodo', '03/2026'));
    expect(equivalentArgs(screen.out)).toEqual(['--periodo', '03/2026']);
  });

  it('Entre dos fechas valida cada una y que no estén al revés', async () => {
    await seedSample();

    const screen = await assistant([
      [MENU, OPEN],
      [PERIOD, 'Entre dos fechas'],
      [FROM, rejecting('01/11/2026', ['31/02/2026', /fecha/i])],
      [TO, rejecting('03/12/2026', ['31/10/2026', /anterior/i])],
      ...leave,
    ]);
    const flags = ['--desde', '01/11/2026', '--hasta', '03/12/2026'];

    expectSameResult(screen.out, await command(...flags));
    expect(equivalentArgs(screen.out)).toEqual(flags);
  });

  it('Esc vuelve un paso', async () => {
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

  it('el comando lleva el entorno cuando no es el de la config', async () => {
    const screen = await assistant([...month, ...leave], { testing: true });

    expect(equivalentArgs(screen.out)).toEqual(['--periodo', 'mes', '--testing']);
    expectSameResult(screen.out, await command('--periodo', 'mes', '--testing'));
  });
});

describe('sin nada guardado', () => {
  it('lo explica y ofrece cambiar el período, sin exportar ni traer', async () => {
    const screen = await assistant([...month, [NEXT, 'Cambiar el período'], [PERIOD, BACK], ...leave]);

    expect(flat(screen.out)).toContain('No hay comprobantes guardados');
    expect(actionsAsked()).toEqual(['Cambiar el período']);
    expect(getVoucher).not.toHaveBeenCalled();
  });
});

describe('filtros', () => {
  it('se combinan, van al comando equivalente y se pueden sacar', async () => {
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
    expectSameResult(screen.out, await command(...flags));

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

  it('por cliente: un documento que no está guardado', async () => {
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
    expectSameResult(screen.out, await command(...flags));
  });
});

describe('más filtros', () => {
  it('un cliente guardado se elige de la lista y va por su alias', async () => {
    await seedSample();
    await seedClient({
      alias: 'acme',
      ivaCondition: 'responsable-inscripto',
      nombre: 'ACME S.A.',
      numeroDocumento: '30712222227',
      tipoDocumento: 80,
    } as never);

    const screen = await assistant([...month, [NEXT, 'Filtrar'], [FILTER, 'Cliente'], [CLIENT, 'ACME'], ...leave]);

    expect(equivalentArgs(screen.out)).toEqual(['--periodo', 'mes', '--cliente', 'acme']);
    expectSameResult(screen.out, await command('--periodo', 'mes', '--cliente', 'acme'));
  });

  it('Esc vuelve de un filtro a la lista de filtros y de ahí al resultado', async () => {
    await seedSample();
    await assistant([...month, [NEXT, 'Filtrar'], [FILTER, 'Tipo'], [KIND, BACK], [FILTER, BACK], ...leave]);

    expect(script.remaining()).toBe(0);
  });
});

describe('exportar', () => {
  it.each([
    ['xlsx', 'Excel (.xlsx)'],
    ['csv', 'CSV'],
    ['json', 'JSON'],
  ] as const)('en %s escribe lo mismo que el comando y muestra cómo repetirlo', async (format, choice) => {
    await seedSample();

    const screen = await assistant([...month, [NEXT, 'Exportar'], [FORMAT, choice], [FOLDER, outFolder()], ...leave]);
    const file = join(outFolder(), `comprobantes-2026-12-01-a-2026-12-31.${format}`);

    expect(screen.error).toBeUndefined();
    expect(existsSync(file)).toBe(true);

    const written = readFileSync(file, 'utf8');

    // En Windows la carpeta temporal puede llevar `~`, que va entre comillas.
    expect(equivalentArgs(screen.out)).toEqual([
      '--periodo',
      'mes',
      '--exportar',
      quoteShellArgument(file, process.platform),
    ]);

    await command('--periodo', 'mes', '--exportar', file, '--reemplazar');

    expect(readFileSync(file, 'utf8')).toBe(written);
  });

  it('si ya existe, pregunta si reemplazarlo', async () => {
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

  it('no se ofrece si no falta ninguno', async () => {
    await seed([...facturasA(101, 102), ...neighbors({ ...series, hasta: 102 })]);
    await assistant([...NOVEMBER, ...leave]);

    expect(actionsAsked()).toEqual(['Filtrar', 'Exportar', 'Cambiar el período']);
  });

  it('dice cuántos va a pedir, los trae y vuelve a mostrar los totales', async () => {
    await seedGap();
    getVoucher.mockImplementation(async (number) => fromArca(number));

    const screen = await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave]);

    expect(flat(screen.out)).toContain('Vamos a pedirle a ARCA como mucho 2 comprobantes');
    expect(getVoucher.mock.calls.map(([number]) => number).toSorted()).toEqual([103, 104]);
    expectSameResult(screen.out, await command('--periodo', '11/2026'));
    // En el resultado nuevo ya no falta ninguno.
    expect(flat(screen.out.slice(screen.out.indexOf('Vamos a pedirle')))).not.toContain('Pueden faltar');
  });

  it('uno que ARCA dice que no existe no frena a los demás', async () => {
    await seedGap();
    getVoucher.mockImplementation(async (number) => (number === 103 ? undefined : fromArca(number)));

    const screen = await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave]);

    expect(screen.error).toBeUndefined();
    expect(flat(screen.out)).toContain('ARCA no tiene');
    expect(await command('--periodo', '11/2026', '--json')).toContain('"numero": 104');
  });

  it('uno de otro período se guarda y no cuenta en el total', async () => {
    await seedGap();
    getVoucher.mockImplementation(async (number) => fromArca(number, number === 104 ? '20261202' : '20261104'));

    await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave]);

    expect(await command('--periodo', '11/2026', '--json')).not.toContain('"numero": 104');
    expect(await command('--periodo', '12/2026', '--json')).toContain('"numero": 104');
  });

  it('sin saber hasta cuál, le pide a ARCA el último', async () => {
    await seed([...facturasA(101, 102), ...neighbors({ ...series, hasta: 102 }, 'siguiente')]);
    getLastNumber.mockResolvedValue(104);
    getVoucher.mockImplementation(async (number) => fromArca(number));

    const screen = await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave]);

    expect(getLastNumber).toHaveBeenCalledWith(3, 1);
    expect(getVoucher.mock.calls.map(([number]) => number).toSorted()).toEqual([103, 104]);
    expect(flat(screen.out)).toContain('Vamos a pedirle a ARCA como mucho 2 comprobantes');
    // Con el último anotado, no vuelve a avisar.
    expect(await command('--periodo', '11/2026', '--json')).toContain('"faltantes": []');
  });

  it('con más de 50, avisa que puede tardar y pregunta', async () => {
    await seed([...facturasA(101), ...neighbors({ ...series, hasta: 101 }, 'siguiente')]);
    getLastNumber.mockResolvedValue(160);
    getVoucher.mockImplementation(async (number) => fromArca(number));

    const screen = await assistant([...NOVEMBER, [NEXT, 'Traer'], [FETCH, 'No'], ...leave]);

    expect(flat(screen.out)).toContain('Vamos a pedirle a ARCA como mucho 59 comprobantes');
    expect(flat(screen.out)).toContain('puede tardar');
    expect(getVoucher).not.toHaveBeenCalled();
    expect(asked().filter((message) => FETCH.test(message))).toHaveLength(1);
  });

  it('con más de 50 y la confirmación, los trae todos', async () => {
    await seed([...facturasA(101), ...neighbors({ ...series, hasta: 101 }, 'siguiente')]);
    getLastNumber.mockResolvedValue(160);
    getVoucher.mockImplementation(async (number) => fromArca(number));

    await assistant([...NOVEMBER, [NEXT, 'Traer'], [FETCH, 'Sí'], ...leave]);

    expect(getVoucher).toHaveBeenCalledTimes(59);
  });

  it('también una factura E, por WSFEX', async () => {
    const facturaE = (numero: number, fecha: string) => exportVoucher({ fecha, numero, puntoVenta: 4, tipo: 19 });

    await seed([
      facturaE(31, '2026-11-05'),
      facturaE(33, '2026-11-20'),
      ...neighbors({ desde: 31, hasta: 33, puntoVenta: 4, tipo: 19 }),
    ]);
    exportGateway.getVoucher.mockResolvedValue(null);

    const screen = await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave]);

    expect(exportGateway.getVoucher).toHaveBeenCalledWith({ arcaType: 19, number: 32, pointOfSale: 4 });
    expect(flat(screen.out)).toContain('ARCA no tiene');
    expect(getVoucher).not.toHaveBeenCalled();
  });

  it('cortado con Ctrl+C, no pierde lo ya guardado', async () => {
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

describe('traer de ARCA: el principio del período sin ninguno anterior', () => {
  /** Guardadas del 101 al 102 y la siguiente: hacia atrás no hay ninguna. */
  const seedOpenStart = (from = 101) =>
    seed([
      ...facturasA(from, from + 1),
      ...neighbors({ desde: from, hasta: from + 1, puntoVenta: 3, tipo: 1 }, 'anterior'),
    ]);
  const askedNumbers = () => getVoucher.mock.calls.map(([number]) => number).toSorted((a, b) => a - b);
  const lastResult = (out: string) => flat(fromLastTotals(out));

  it('con un solo "Traer" sigue hacia atrás hasta uno anterior al período', async () => {
    await seedOpenStart();
    getVoucher.mockImplementation(async (number) => fromArca(number, number < 95 ? '20261030' : '20261102'));

    const screen = await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave]);

    expect(flat(screen.out)).toContain(
      'Vamos a pedirle a ARCA como mucho 100 comprobantes: se frena al salir del período',
    );
    expect(Math.max(...askedNumbers())).toBe(100);
    expect(Math.min(...askedNumbers())).toBeGreaterThanOrEqual(91);
    expect(lastResult(screen.out)).not.toContain('Pueden faltar');
  });

  it('para en uno que ARCA no tiene', async () => {
    await seedOpenStart();
    getVoucher.mockImplementation(async (number) => (number < 99 ? undefined : fromArca(number, '20261102')));

    const screen = await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave]);

    expect(askedNumbers()).toEqual([97, 98, 99, 100]);
    expect(flat(screen.out)).toContain('ARCA no tiene: facturas A 97 a 98 del pv 3');
  });

  it('para en el número 1', async () => {
    await seedOpenStart(3);
    getVoucher.mockImplementation(async (number) => fromArca(number, '20261102'));

    const screen = await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave]);

    expect(askedNumbers()).toEqual([1, 2]);
    expect(lastResult(screen.out)).not.toContain('Pueden faltar');
  });

  it('a los 50 frena y pregunta si seguir', async () => {
    await seedOpenStart(201);
    getVoucher.mockImplementation(async (number) => fromArca(number, number < 121 ? '20261030' : '20261102'));

    await assistant([...NOVEMBER, [NEXT, 'Traer'], [KEEP, 'No'], ...leave]);

    expect(askedNumbers()).toHaveLength(50);

    getVoucher.mockClear();

    // Al traer otra vez sigue desde el 150 hasta el primero de octubre: son menos de 50, no vuelve a preguntar.
    const screen = await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave]);

    expect(Math.max(...askedNumbers())).toBe(150);
    expect(askedNumbers().length).toBeGreaterThan(29);
    expect(lastResult(screen.out)).not.toContain('Pueden faltar');
  });

  it('en la E sigue hasta uno que ya no puede cruzar el período', async () => {
    const facturaE = (numero: number, fecha: string) => exportVoucher({ fecha, numero, puntoVenta: 4, tipo: 19 });

    await seed([
      facturaE(31, '2026-11-05'),
      ...neighbors({ desde: 31, hasta: 31, puntoVenta: 4, tipo: 19 }, 'anterior'),
    ]);
    // El 29 es anterior a noviembre, pero cerca: todavía puede haber uno de noviembre antes.
    exportGateway.getVoucher.mockImplementation(async ({ number }: { number: number }) =>
      fromArcaExport(number, number > 29 ? '20261102' : number > 26 ? '20261028' : '20261001'),
    );

    await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave]);

    const numbers = exportGateway.getVoucher.mock.calls.map(([query]) => (query as { number: number }).number);

    expect(numbers).toContain(26);
    expect(Math.min(...numbers)).toBeGreaterThanOrEqual(23);
  });
});

describe('traer de ARCA: el final del período', () => {
  const seedOpenEnd = () =>
    seed([...facturasA(101), ...neighbors({ desde: 101, hasta: 101, puntoVenta: 3, tipo: 1 }, 'siguiente')]);

  it('pide en orden y para en el primero de una fecha posterior', async () => {
    await seedOpenEnd();
    getLastNumber.mockResolvedValue(130);
    getVoucher.mockImplementation(async (number) => fromArca(number, number > 104 ? '20261202' : '20261120'));

    const screen = await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave]);

    expect(screen.error).toBeUndefined();
    expect(getVoucher.mock.calls.map(([number]) => number).toSorted()).toEqual([102, 103, 104, 105]);
    expect(flat(fromLastTotals(screen.out))).not.toContain('Pueden faltar');
  });
});

describe('traer de ARCA: lo que no se pudo guardar', () => {
  const series = { desde: 101, hasta: 110, puntoVenta: 3, tipo: 1 };
  const seedGap = () => seed([...facturasA(101, 102, 111), ...neighbors({ ...series, hasta: 111 })]);
  it('con la base que no se puede leer, no pregunta nada a ARCA y dice que no se guardó', async () => {
    await seedGap();
    getVoucher.mockImplementation(async (number) => fromArca(number));
    afterAnswer = (answer) => {
      if (answer === 'traer') {
        for (const file of databases()) {
          writeFileSync(file, 'esto no es una base');
        }
      }
    };

    const screen = await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave]);

    expect(screen.error).toBeUndefined();
    expect(getVoucher).not.toHaveBeenCalled();
    expect(getLastNumber).not.toHaveBeenCalled();
    expect(flat(screen.out)).toContain('No se pidió nada a ARCA ni se guardó nada');
  });

  it('avisa cuáles no guarda por no tener CAE y que van a seguir figurando', async () => {
    await seed([...facturasA(101, 102, 105), ...neighbors({ ...series, hasta: 105 })]);
    getVoucher.mockImplementation(async (number) => ({
      ...fromArca(number),
      emissionType: number === 103 ? 'CAEA' : undefined,
    }));

    const screen = await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave]);

    expect(flat(screen.out)).toContain('ARCLI no los guarda');
    expect(flat(screen.out)).toContain('facturas A 103 a 104 del pv 3');
    expect(flat(screen.out)).toContain('van a seguir figurando');
  });

  it('con ARCA caída a la mitad, el error va debajo del resultado nuevo y dice cuántos se guardaron', async () => {
    await seedGap();
    getVoucher.mockImplementation(async (number) => {
      if (number > 106) {
        throw new Error('read ECONNRESET');
      }

      return fromArca(number);
    });

    const screen = await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave]);

    expect(screen.error).toBeUndefined();
    expect(screen.out.indexOf('ECONNRESET')).toBeGreaterThan(lastTotals(screen.out));
    expect(flat(screen.out)).toContain('se llegaron a guardar 4 comprobantes');
  });

  it('si falla WSFEX, sigue con los de WSFEv1', async () => {
    const facturaE = (numero: number, fecha: string) => exportVoucher({ fecha, numero, puntoVenta: 1, tipo: 19 });

    await seed([
      facturaE(31, '2026-11-05'),
      facturaE(33, '2026-11-20'),
      ...neighbors({ desde: 31, hasta: 33, puntoVenta: 1, tipo: 19 }),
      ...facturasA(101, 103),
      ...neighbors({ ...series, hasta: 103 }),
    ]);
    exportGateway.getVoucher.mockRejectedValue(new Error('connect ETIMEDOUT 200.1.2.3:443'));
    getVoucher.mockImplementation(async (number) => fromArca(number));

    const screen = await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave]);

    expect(getVoucher).toHaveBeenCalledWith(102, 3, 1);
    expect(flat(screen.out)).toContain('ETIMEDOUT');
    expect(flat(screen.out)).toContain('se llegó a guardar 1 comprobante');
  });
});

describe('traer de ARCA: cuando no se puede', () => {
  it('si ARCA no contesta cuál es el último, lo dice debajo y el resultado queda', async () => {
    await seed([...facturasA(101), ...neighbors({ desde: 101, hasta: 101, puntoVenta: 3, tipo: 1 }, 'siguiente')]);
    getLastNumber.mockRejectedValue(new Error('connect ECONNREFUSED 200.1.2.3:443'));

    const screen = await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave]);

    expect(screen.error).toBeUndefined();
    expect(screen.out.indexOf('ECONNREFUSED')).toBeGreaterThan(lastTotals(screen.out));
    expect(flat(screen.out)).toContain('no se llegó a guardar ninguno');
    expect(getVoucher).not.toHaveBeenCalled();
  });

  it('si al volver a leer la base ya no se puede, queda el resultado que estaba', async () => {
    await seedSample();
    afterAnswer = (answer) => {
      if (answer === 'filtrar') {
        for (const file of databases()) {
          writeFileSync(file, 'esto no es una base');
        }
      }
    };

    const screen = await assistant([
      ...month,
      [NEXT, 'Filtrar'],
      [FILTER, 'Tipo'],
      [KIND, 'Factura A'],
      [NEXT, BACK],
      [MENU, BACK],
    ]);

    expect(screen.error).toBeUndefined();
    expect(script.remaining()).toBe(0);
    expect(equivalentArgs(screen.out)).toEqual(['--periodo', 'mes']);
  });
});

describe('las esperas', () => {
  it('el progreso dice cuántos van', async () => {
    await seed([...facturasA(101, 102, 105), ...neighbors({ desde: 101, hasta: 105, puntoVenta: 3, tipo: 1 })]);
    getVoucher.mockImplementation(async (number) => {
      await new Promise((resolve) => setTimeout(resolve, 5));

      return fromArca(number);
    });

    await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave], { terminal: true });

    expect(spinnerTexts()).toContain('Trayendo de ARCA: 0 de como mucho 2...');
    expect(spinnerTexts()).toContain('Trayendo de ARCA: 2 de como mucho 2...');
  });

  it('con la base tomada al traer, el spinner lo dice', async () => {
    await seed([...facturasA(101, 102, 105), ...neighbors({ desde: 101, hasta: 105, puntoVenta: 3, tipo: 1 })]);
    getVoucher.mockImplementation(async (number) => fromArca(number));
    afterAnswer = (answer) => {
      if (answer === 'traer') {
        resetSpinners();
        busy.records = true;
      }
    };

    await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave], { terminal: true });

    const texts = spinnerTexts();
    const fetching = texts.slice(
      texts.indexOf('Trayendo de ARCA: 0 de como mucho 2...'),
      texts.indexOf('Trayendo de ARCA: 2 de como mucho 2...'),
    );

    // Mientras guarda lo traído, no solo al volver a leer.
    expect(fetching).toContain(LOCAL_RECORDS_BUSY_TEXT);
  });

  it('con la base de clientes tomada, el spinner lo dice', async () => {
    await seedSample();
    afterAnswer = (answer) => {
      if (answer === 'filtrar') {
        resetSpinners();
        busy.clients = true;
      }
    };

    await assistant([...month, [NEXT, 'Filtrar'], [FILTER, 'Cliente'], [CLIENT, ''], ...leave], { terminal: true });

    expect(spinnerTexts()).toContain(LOCAL_RECORDS_BUSY_TEXT);
  });
});

describe('la pantalla', () => {
  const series = { desde: 101, hasta: 105, puntoVenta: 3, tipo: 1 };

  it('Esc en "Cambiar el período" vuelve al resultado que estaba, con sus filtros', async () => {
    await seedSample();

    const screen = await assistant([
      ...month,
      [NEXT, 'Filtrar'],
      [FILTER, 'Tipo'],
      [KIND, 'Factura A'],
      [NEXT, 'Cambiar el período'],
      [PERIOD, BACK],
      [NEXT, 'Cambiar el período'],
      [PERIOD, 'Este año'],
      ...leave,
    ]);

    expect(screen.error).toBeUndefined();
    expect(script.remaining()).toBe(0);
    expect(equivalentArgs(screen.out)).toEqual(['fa', '--periodo', 'anio']);
  });

  it('el aviso de faltantes no manda a escribir comandos', async () => {
    await seed([...facturasA(101, 102, 105), ...neighbors(series)]);

    const screen = await assistant([...NOVEMBER, ...leave]);
    const text = flat(screen.out);

    expect(text).toContain('Pueden faltar');
    expect(text).toContain('facturas A 103 a 104 del pv 3');
    expect(text).toContain('Se traen con "Traer de ARCA los que faltan"');
    expect(text).not.toContain('arcli comprobantes importar');
    expect(text).not.toMatch(/arcli consultar fa 10/);
    expect(await command('--periodo', '11/2026')).toContain('arcli comprobantes importar');
  });

  it('el filtro de tipo se encuentra por el atajo y el JSON dice para qué es', async () => {
    await seedSample();
    await assistant([
      ...month,
      [NEXT, 'Filtrar'],
      [FILTER, 'Tipo'],
      [KIND, BACK],
      [FILTER, BACK],
      [NEXT, 'Exportar'],
      [FORMAT, BACK],
      ...leave,
    ]);

    const call = script.chooseStep.mock.calls.find(([message]) => KIND.test(message));
    const kinds = onlyChoices(call?.[1] as never) as ReadonlyArray<Choice<unknown>>;

    expect(kinds.find((choice) => choice.value === 1)?.keywords).toBe('fa 1');

    const formats = script.chooseStep.mock.calls.find(([message]) => FORMAT.test(message));

    expect(onlyChoices(formats?.[1] as never).at(-1)?.description).toBe('Para usar en otro programa');
  });

  it('para reemplazar un archivo, el panel de atención con su título', async () => {
    await seedSample();
    writeFileSync(join(outFolder(), 'comprobantes-2026-12-01-a-2026-12-31.csv'), 'no me pises');

    const screen = await assistant([
      ...month,
      [NEXT, 'Exportar'],
      [FORMAT, 'CSV'],
      [FOLDER, outFolder()],
      [REPLACE, 'No'],
      ...leave,
    ]);

    expect(flat(screen.out)).toContain('REEMPLAZAR ARCHIVO');
    expect(flat(screen.out)).toContain('No se reemplazó nada: el archivo sigue como estaba.');
  });

  it('si no se puede escribir el archivo, lo dice y el resultado sigue a mano', async () => {
    await seedSample();

    const notAFolder = join(outFolder(), 'un-archivo');

    writeFileSync(notAFolder, 'no soy una carpeta');

    const screen = await assistant([...month, [NEXT, 'Exportar'], [FORMAT, 'CSV'], [FOLDER, notAFolder], ...leave]);

    expect(screen.error).toBeUndefined();
    expect(script.remaining()).toBe(0);
    expect(screen.out).toMatch(/ENOTDIR|EEXIST|No se pudo/);
    expect(equivalentArgs(screen.out)).toEqual(['--periodo', 'mes']);
  });

  const platforms = [
    ['linux', `'o'\\''brien y hnos'`, `mis exportados de 'Lucas'`],
    ['win32', `'o''brien y hnos'`, `mis exportados de 'Lucas'`],
  ] as const;

  // Una ruta de Windows leída como en Linux pierde sus barras: ahí ese caso no existe.
  it.each(platforms.filter(([platform]) => platform === 'win32' || process.platform !== 'win32'))(
    'en %s, el alias y la carpeta con espacios y comillas van entre comillas',
    async (platform, alias, dir) => {
      await seed([
        voucher({
          fecha: '2026-11-02',
          numero: 101,
          receptorNumeroDocumento: '30712222227',
          receptorTipoDocumento: 80,
        }),
      ]);
      await seedClient({
        alias: "o'brien y hnos",
        ivaCondition: 'responsable-inscripto',
        nombre: "O'Brien y Hnos",
        numeroDocumento: '30712222227',
        tipoDocumento: 80,
      } as never);

      const folder = join(outFolder(), dir);
      const original = process.platform;

      mkdirSync(folder, { recursive: true });
      Object.defineProperty(process, 'platform', { value: platform });

      try {
        const screen = await assistant([
          ...NOVEMBER,
          [NEXT, 'Filtrar'],
          [FILTER, 'Cliente'],
          [CLIENT, "O'Brien"],
          [NEXT, 'Exportar'],
          [FORMAT, 'CSV'],
          [FOLDER, folder],
          ...leave,
        ]);
        const file = join(folder, 'comprobantes-2026-11-01-a-2026-11-30.csv');
        const quoted = quoteShellArgument(file, platform);

        expect(screen.error).toBeUndefined();
        expect(screen.out).toContain(`--cliente ${alias} --exportar ${quoted}`);
        expect(quoted.startsWith("'")).toBe(true);
      } finally {
        Object.defineProperty(process, 'platform', { value: original });
      }
    },
  );
});

describe('traer de ARCA: una serie que falla no frena a las demás', () => {
  const series = { desde: 101, hasta: 101, puntoVenta: 1, tipo: 1 };
  const seedTwo = () =>
    seed([
      voucher({ fecha: '2026-11-03', numero: 101, puntoVenta: 1, tipo: 1 }),
      ...neighbors(series, 'siguiente'),
      ...facturasA(101),
      ...neighbors({ ...series, puntoVenta: 3 }, 'siguiente'),
    ]);
  const disabled = () =>
    new AppError('ARCA devolvió un error al pedir el último comprobante del punto de venta 1: 11002 dado de baja', {
      code: 'ARCA_LAST_VOUCHER_ERROR',
    });

  it('un punto de venta que ARCA rechaza se saltea y se nombra con su motivo', async () => {
    await seedTwo();
    getLastNumber.mockImplementation(async (pointOfSale) => {
      if (pointOfSale === 1) {
        throw disabled();
      }

      return 102;
    });
    getVoucher.mockImplementation(async (number) => fromArca(number));

    const screen = await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave]);

    expect(getVoucher).toHaveBeenCalledWith(102, 3, 1);
    expect(flat(fromLastTotals(screen.out))).toContain('No se pudieron traer las facturas A del pv 1');
    expect(flat(fromLastTotals(screen.out))).toContain('11002');
  });

  it('un número que ARCA siempre contesta con error no deja afuera a las otras series', async () => {
    await seedTwo();
    getLastNumber.mockResolvedValue(102);
    getVoucher.mockImplementation(async (number, pointOfSale) => {
      if (pointOfSale === 1) {
        throw new Error('ARCA contestó 500 al consultar ese número');
      }

      return fromArca(number);
    });

    const screen = await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave]);

    expect(getVoucher).toHaveBeenCalledWith(102, 3, 1);
    expect(flat(fromLastTotals(screen.out))).toContain('No se pudieron traer las facturas A del pv 1');
    expect(flat(fromLastTotals(screen.out))).toContain('contestó 500');
  });

  it('sin autorización, no se sigue con ese servicio y se dice qué quedó sin pedir', async () => {
    await seedTwo();
    getLastNumber.mockRejectedValue(
      new AppError('El certificado no está autorizado para facturar (servicio wsfe).', {
        code: 'WSFE_SERVICE_NOT_AUTHORIZED',
      }),
    );

    const screen = await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave]);

    expect(getLastNumber).toHaveBeenCalledTimes(1);
    expect(flat(fromLastTotals(screen.out))).toContain(
      'Por eso no se pidieron: facturas A del pv 1, facturas A del pv 3',
    );
  });

  it('con la conexión caída a la mitad de preguntar, lo ya resuelto se nombra y no se pide', async () => {
    await seedTwo();
    getLastNumber.mockImplementation(async (pointOfSale) => {
      if (pointOfSale === 3) {
        throw new Error('connect ECONNREFUSED 200.1.2.3:443');
      }

      return 102;
    });

    const screen = await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave]);

    expect(getVoucher).not.toHaveBeenCalled();
    expect(flat(screen.out)).not.toContain('Vamos a pedirle');
    expect(flat(fromLastTotals(screen.out))).toContain(
      'Por eso no se pidieron: facturas A del pv 1, facturas A del pv 3',
    );
  });

  it('si no se puede anotar el último, no se pregunta ni se pide nada más', async () => {
    await seedTwo();
    getLastNumber.mockResolvedValue(160);
    afterAnswer = (answer) => {
      if (answer === 'traer') {
        readOnly.records = true;
      }
    };

    const screen = await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave]);

    expect(screen.error).toBeUndefined();
    expect(getLastNumber).toHaveBeenCalledTimes(1);
    expect(getVoucher).not.toHaveBeenCalled();
    expect(flat(screen.out)).not.toContain('Vamos a pedirle');
    expect(flat(fromLastTotals(screen.out))).toContain('La base no deja guardar');
  });
});

describe('traer de ARCA: hacia atrás', () => {
  const askedOf = (pointOfSale: number) =>
    getVoucher.mock.calls.filter(([, pv]) => pv === pointOfSale).map(([number]) => number);
  const from = (numero: number, puntoVenta = 3) => voucher({ fecha: '2026-11-03', numero, puntoVenta, tipo: 1 });

  it('los 50 se cuentan entre todas las series y el aviso dice cuántos van', async () => {
    await seed([
      from(201, 1),
      ...neighbors({ desde: 201, hasta: 201, puntoVenta: 1, tipo: 1 }, 'anterior'),
      from(201),
      ...neighbors({ desde: 201, hasta: 201, puntoVenta: 3, tipo: 1 }, 'anterior'),
    ]);
    // Cada serie termina a los 40: la primera pregunta llega en la segunda.
    getVoucher.mockImplementation(async (number) => fromArca(number, number <= 161 ? '20261030' : '20261102'));

    const screen = await assistant([...NOVEMBER, [NEXT, 'Traer'], [KEEP, 'No'], ...leave]);

    expect(getVoucher).toHaveBeenCalledTimes(50);
    expect(askedOf(1)).toHaveLength(40);
    expect(askedOf(3)).toHaveLength(10);
    expect(flat(screen.out)).toContain('Ya se pidieron 50 hacia atrás');
  });

  it('en la segunda pregunta dice el total de la corrida', async () => {
    await seed([from(201), ...neighbors({ desde: 201, hasta: 201, puntoVenta: 3, tipo: 1 }, 'anterior')]);
    getVoucher.mockImplementation(async (number) => fromArca(number, '20261102'));

    const screen = await assistant([...NOVEMBER, [NEXT, 'Traer'], [KEEP, 'Sí'], [KEEP, 'No'], ...leave]);

    expect(flat(screen.out)).toContain('Ya se pidieron 100 hacia atrás');
  });

  it('con un anterior guardado muy viejo, pide desde el primero del período y para al salir', async () => {
    await seed([voucher({ fecha: '2026-01-10', numero: 10, tipo: 1 }), from(1000)]);
    await seed([voucher({ fecha: '2026-12-01', numero: 1001, tipo: 1 })]);
    getVoucher.mockImplementation(async (number) => fromArca(number, number < 995 ? '20261030' : '20261102'));

    const screen = await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave]);

    expect(Math.max(...askedOf(3))).toBe(999);
    expect(Math.min(...askedOf(3))).toBeGreaterThanOrEqual(991);
    expect(flat(fromLastTotals(screen.out))).not.toContain('Pueden faltar');
  });

  it('si llega antes al que ya está guardado, para ahí', async () => {
    await seed([voucher({ fecha: '2026-10-30', numero: 990, tipo: 1 }), from(1000)]);
    await seed([voucher({ fecha: '2026-12-01', numero: 1001, tipo: 1 })]);
    getVoucher.mockImplementation(async (number) => fromArca(number, '20261102'));

    await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave]);

    expect(askedOf(3).toSorted((a, b) => a - b)).toEqual([991, 992, 993, 994, 995, 996, 997, 998, 999]);
  });

  it('sabiendo solo el último número, se busca desde ahí hacia atrás', async () => {
    await seedLastNumber({ numero: 500, puntoVenta: 3, tipo: 1 }, '2026-11-01T12:00:00.000Z');
    getLastNumber.mockResolvedValue(500);
    getVoucher.mockImplementation(async (number) => fromArca(number, number < 495 ? '20261030' : '20261102'));

    await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave]);

    expect(Math.max(...askedOf(3))).toBe(500);
    expect(Math.min(...askedOf(3))).toBeGreaterThanOrEqual(493);
  });
});

describe('traer de ARCA: dónde corta hacia adelante', () => {
  it('uno del último día del período no corta', async () => {
    await seed([...facturasA(101), ...neighbors({ desde: 101, hasta: 101, puntoVenta: 3, tipo: 1 }, 'siguiente')]);
    getLastNumber.mockResolvedValue(110);
    getVoucher.mockImplementation(async (number) => fromArca(number, number > 108 ? '20261201' : '20261130'));

    await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave]);

    // El 109 es de diciembre: ahí corta, y los de fin de mes no habían cortado.
    expect(getVoucher).toHaveBeenCalledTimes(8);
  });

  it('la E no corta en la primera fecha posterior, sino cuando ya no puede cruzar', async () => {
    const facturaE = (numero: number, fecha: string) => exportVoucher({ fecha, numero, puntoVenta: 4, tipo: 19 });

    await seed([
      facturaE(31, '2026-11-05'),
      ...neighbors({ desde: 31, hasta: 31, puntoVenta: 4, tipo: 19 }, 'siguiente'),
    ]);
    exportGateway.getLastVoucherNumber.mockResolvedValue(60);
    // Del 32 al 35 son de diciembre pero cerca; desde el 36, lejos.
    exportGateway.getVoucher.mockImplementation(async ({ number }: { number: number }) =>
      fromArcaExport(number, number < 36 ? '20261204' : '20261220'),
    );

    await assistant([...NOVEMBER, [NEXT, 'Traer'], ...leave]);

    const numbers = exportGateway.getVoucher.mock.calls.map(([query]) => (query as { number: number }).number);

    expect(Math.max(...numbers)).toBe(39);
  });
});

describe('la leyenda en el asistente', () => {
  it('dice dónde ver el detalle sin mandar a escribir un comando', async () => {
    await seedSample();

    const screen = await assistant([...month, ...leave]);

    expect(flat(screen.out)).toContain('El detalle de uno, con su CAE: "Mis comprobantes", en Consultas.');
    expect(screen.out).not.toContain('arcli consultar');
    expect(await command('--periodo', 'mes')).toContain('arcli consultar <tipo>');
  });
});
