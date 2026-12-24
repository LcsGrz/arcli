import { Separator } from '@inquirer/core';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BACK } from '../../../modules/interactive/wizard';
import { NO_SALES_POINTS } from '../../../testing/arca-gateways';
import { stripAnsi } from '../../../ui';
import { runCli } from '../../__tests__/config-keys.fixture';
import { loadLocalRuntime } from '../../arca-runtime';
import {
  ALICUOTAS_FILE,
  arcaCalls,
  bookFolder,
  bookFolderName,
  CBTE_FILE,
  EXPECTED_ALICUOTAS,
  EXPECTED_CBTE,
  facturasA,
  hashOf,
  libroIva,
  neighbors,
  outFolder,
  type Run,
  seed,
  seedCompleteNovember,
  seen,
  useVatBookCommand,
  voucher,
  writtenEntries,
  writtenFile,
} from '../../commands/__tests__/libro-iva.fixture';
import type { Choice, FilterListRow } from '../prompts';
import { runQueriesMenu } from '../queries.flow';
import type { InteractiveSession } from '../session';

import { createScript, onlyChoices, RETURN_TO_QUERIES, type ScriptedAnswer } from './script';

/**
 * Tests primero del Libro IVA en el asistente: Consultas > "Libro IVA (nuevo)" pide el mes (el anterior marcado) y la
 * carpeta (la del comando, la actual, por defecto) y muestra lo mismo que `arcli libro-iva`: los dos TXT con los mismos
 * bytes y el mismo resumen; si falta algo, la lista con sus comandos y nada escrito; con monotributo, la misma negativa;
 * con el libro ya escrito, pregunta si reemplazarlo (arranca en No) en vez de cortar.
 *
 * Corre `runQueriesMenu` de verdad, con la carpeta de config del test y la base de SQLite de verdad (la del fixture de
 * `arcli libro-iva`); solo se reemplazan las preguntas (`prompts`) por un guion en orden. Las preguntas nuevas se
 * reconocen por una parte de su texto: el mes por "¿De qué mes", la carpeta por "carpeta" y el reemplazo por
 * "reemplaz". El mes puede ser una lista (`chooseOne`/`chooseStep`) o una lista que deja escribir (`chooseOrTypeStep`);
 * la carpeta, una pregunta de texto (`askTextStep`); el reemplazo, `confirm` o una lista.
 */

vi.mock('../../version', () => ({ CLI_VERSION: '2.8.0' }));

// La carpeta personal, para la ruta con `~`: la real por defecto; un test la cambia por la carpeta de salida.
const homedir = vi.hoisted(() => ({ override: undefined as string | undefined }));

vi.mock('node:os', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:os')>();
  const patched = { ...original, homedir: () => homedir.override ?? original.homedir() };

  return { ...patched, default: patched };
});

vi.mock('../../../services/arca/arca-client.factory', async () => {
  const { arcaCalls: calls } = await import('../../commands/__tests__/libro-iva.fixture');

  return {
    ArcaClientFactory: class {
      public create(): never {
        calls.count += 1;

        throw new Error('El Libro IVA no va a ARCA.');
      }
    },
  };
});

let script = createScript([]);

/** Las opciones de cada `confirm`, por su pregunta: para ver `compactTop` debajo de la caja. */
const confirmOptions = vi.hoisted(() => new Map<string, unknown>());

vi.mock('../prompts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../prompts')>();

  return {
    ...original,
    askTextStep: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
    chooseOne: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args),
    chooseOrTypeStep: (...args: Parameters<typeof script.chooseOrTypeStep>) => script.chooseOrTypeStep(...args),
    chooseStep: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args),
    confirm: (
      message: string,
      yesLabel: string,
      noLabel = 'Cancelar',
      _live?: unknown,
      options: { readonly compactTop?: boolean; readonly defaultAnswer?: boolean } = {},
    ) =>
      confirmOptions.set(message, options) &&
      script.chooseStep(
        message,
        [
          { name: yesLabel, value: true },
          { name: noLabel, value: false },
        ],
        options.defaultAnswer,
      ),
  };
});

const MENU = /consultar/;
const MONTH = /^¿De qué mes/;
const FOLDER = /carpeta/i;
const REPLACE = /reemplaz/i;

/** El mes del libro como opción de la lista: "Noviembre de 2026". */
const NOVEMBER = 'Noviembre de 2026';

useVatBookCommand();

/** La sesión del asistente con la config del test (CUIT y producción): sin certificado, como el comando. */
function createSession(): InteractiveSession {
  const runtime = loadLocalRuntime({});

  return {
    arca: {} as never,
    billingGateway: { createVoucher: vi.fn(), getNextVoucherNumber: vi.fn(), getQuotation: vi.fn() },
    historyGateway: { getLastNumber: vi.fn(), getVoucher: vi.fn() },
    runtime: { ...runtime, certificateNotices: [], context: { cuit: runtime.cuit } } as never,
    salesPoints: NO_SALES_POINTS,
    service: {} as never,
  };
}

/** Lo que ve quien usa el asistente: stdout y stderr, sin terminal (como `run` del fixture del comando). */
async function runAssistant(steps: ReadonlyArray<readonly [RegExp, ScriptedAnswer]>): Promise<Run> {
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
  const saved = [process.stdout.columns, process.stderr.columns] as const;

  process.stdout.columns = 0;
  process.stderr.columns = 0;
  script = createScript(steps);

  try {
    await runQueriesMenu(createSession());
  } catch (caught) {
    error = caught;
  } finally {
    [process.stdout.columns, process.stderr.columns] = saved;
    spies.forEach((spy) => spy.mockRestore());
  }

  return { code: error === undefined ? 0 : 1, error, stderr, stdout };
}

/** Elige el Libro IVA, noviembre de 2026 y la carpeta del test. */
const OPEN_BOOK = (): ReadonlyArray<readonly [RegExp, ScriptedAnswer]> => [
  [MENU, 'Libro IVA'],
  [MONTH, NOVEMBER],
  [FOLDER, outFolder()],
];

/** Las opciones de una lista preguntada con ese texto, y cuál arrancó marcada (sin valor por defecto, la primera). */
function listAsked(question: RegExp): { readonly marked?: string; readonly names: string[] } {
  const listCall = script.chooseStep.mock.calls.find(([message]) => question.test(message));

  if (listCall) {
    const [, allChoices, defaultValue] = listCall;
    const choices = onlyChoices(allChoices as ReadonlyArray<Choice<unknown> | Separator>);
    const marked =
      defaultValue === undefined ? choices[0] : choices.find((choice) => isDeepStrictEqual(choice.value, defaultValue));

    return { marked: marked && stripAnsi(marked.name), names: choices.map((choice) => stripAnsi(choice.name)) };
  }

  const typeCall = script.chooseOrTypeStep.mock.calls.find(([message]) => question.test(message));

  if (typeCall) {
    const [, rows, options] = typeCall as [string, ReadonlyArray<FilterListRow<unknown>>, { previous?: unknown }];
    const marked =
      options.previous === undefined ? rows[0] : rows.find((row) => isDeepStrictEqual(row.value, options.previous));

    return { marked: marked && stripAnsi(marked.label), names: rows.map((row) => stripAnsi(row.label)) };
  }

  throw new Error(`No se preguntó ${question}: ${script.asked.join(' | ')}`);
}

beforeEach(() => {
  // Sin certificado en la config del test: el libro no va a ARCA.
  arcaCalls.count = 0;
});

afterEach(() => {
  expect(script.remaining(), `quedaron preguntas sin hacer; se preguntó: ${script.asked.join(' | ')}`).toBe(0);
});

describe('asistente, Consultas > Libro IVA: la opción y las preguntas', () => {
  it('Consultas muestra "Libro IVA (nuevo)"', async () => {
    await runAssistant([[MENU, BACK]]);

    const { names } = listAsked(MENU);

    expect(names).toContain('Libro IVA (nuevo)');
  });

  it('pide el mes con el anterior marcado (el 15/12/2026, noviembre) y sin el mes en curso', async () => {
    await runAssistant([
      [MENU, 'Libro IVA'],
      [MONTH, BACK],
      [MENU, BACK],
    ]);

    const { marked, names } = listAsked(MONTH);

    expect(marked).toContain(NOVEMBER);
    expect(names.some((name) => /diciembre de 2026/i.test(name))).toBe(false);
  });

  it('ofrece los 12 últimos meses cerrados, del anterior hacia atrás', async () => {
    await runAssistant([
      [MENU, 'Libro IVA'],
      [MONTH, BACK],
      [MENU, BACK],
    ]);

    expect(listAsked(MONTH).names).toEqual([
      'Noviembre de 2026',
      'Octubre de 2026',
      'Septiembre de 2026',
      'Agosto de 2026',
      'Julio de 2026',
      'Junio de 2026',
      'Mayo de 2026',
      'Abril de 2026',
      'Marzo de 2026',
      'Febrero de 2026',
      'Enero de 2026',
      'Diciembre de 2025',
    ]);
  });

  it('después del mes pide la carpeta, con la del comando (la actual) por defecto', async () => {
    await runAssistant([
      [MENU, 'Libro IVA'],
      [MONTH, NOVEMBER],
      [FOLDER, BACK],
      [MONTH, BACK],
      [MENU, BACK],
    ]);

    const call = script.askTextStep.mock.calls.find(([message]) => FOLDER.test(message));
    const options = call?.[1] ?? {};
    const initial = options.defaultValue ?? options.previousAnswer;

    expect(initial, `la pregunta de la carpeta no arranca con ninguna: ${String(call?.[0])}`).toBeDefined();
    expect(resolve(initial ?? '')).toBe(process.cwd());
  });

  it('volver desde el mes vuelve a Consultas sin escribir nada', async () => {
    await seedCompleteNovember();

    const result = await runAssistant([
      [MENU, 'Libro IVA'],
      [MONTH, BACK],
      [MENU, BACK],
    ]);

    expect(result.error).toBeUndefined();
    expect(writtenEntries()).toEqual([]);
  });
});

describe('asistente, Consultas > Libro IVA: el mes entero', () => {
  it('escribe los dos TXT con los mismos bytes que el comando y muestra el mismo resumen', async () => {
    await seedCompleteNovember();

    const command = await libroIva('--periodo', '11/2026');

    expect(command.code, seen(command)).toBe(0);

    const fromCommand = [writtenFile(CBTE_FILE), writtenFile(ALICUOTAS_FILE)];

    rmSync(bookFolder(), { force: true, recursive: true });

    const result = await runAssistant([...OPEN_BOOK(), RETURN_TO_QUERIES, [MENU, BACK]]);

    expect(result.error).toBeUndefined();
    expect(writtenEntries()).toEqual([bookFolderName()]);
    expect(writtenFile(CBTE_FILE).equals(fromCommand[0] as Buffer)).toBe(true);
    expect(writtenFile(ALICUOTAS_FILE).equals(fromCommand[1] as Buffer)).toBe(true);
    expect(seen(result)).toContain(seen(command).trim());
    expect(arcaCalls.count).toBe(0);
  });
});

describe('asistente, Consultas > Libro IVA: la carpeta escrita o arrastrada', () => {
  afterEach(() => {
    homedir.override = undefined;
  });

  it('una carpeta arrastrada entre comillas se usa sin las comillas', async () => {
    await seedCompleteNovember();

    const result = await runAssistant([
      [MENU, 'Libro IVA'],
      [MONTH, NOVEMBER],
      [FOLDER, `'${outFolder()}'`],
      RETURN_TO_QUERIES,
      [MENU, BACK],
    ]);

    expect(result.error).toBeUndefined();
    expect(writtenEntries()).toEqual([bookFolderName()]);
  });

  it('una carpeta con ~ va adentro de la carpeta personal', async () => {
    await seedCompleteNovember();
    homedir.override = outFolder();
    mkdirSync(join(outFolder(), 'libros'));

    const result = await runAssistant([
      [MENU, 'Libro IVA'],
      [MONTH, NOVEMBER],
      [FOLDER, '~/libros'],
      RETURN_TO_QUERIES,
      [MENU, BACK],
    ]);

    expect(result.error).toBeUndefined();
    expect(readdirSync(join(outFolder(), 'libros'))).toEqual([bookFolderName()]);
  });
});

describe('asistente, Consultas > Libro IVA: si falta algo', () => {
  it('con un hueco y uno sin detalle no escribe nada, lista lo que falta con sus comandos y vuelve a Consultas', async () => {
    await seed([
      // fa 101 y 103: falta la 102. fb 201 sin el detalle completo.
      ...facturasA(101, 103),
      ...neighbors({ desde: 101, hasta: 103, puntoVenta: 3, tipo: 1 }),
      voucher({ detalleCompleto: false, fecha: '2026-11-05', numero: 201, tipo: 6 }),
      ...neighbors({ desde: 201, hasta: 201, puntoVenta: 3, tipo: 6 }),
    ]);

    const command = await libroIva('--periodo', '11/2026');

    // Lo que dice el comando, para comparar: los dos comandos que completan el mes.
    expect(command.code).toBe(1);
    expect(seen(command)).toContain('arcli consultar fa 102 --pv 3');
    expect(seen(command)).toContain('arcli consultar fb 201 --pv 3 --arca');

    const result = await runAssistant([...OPEN_BOOK(), RETURN_TO_QUERIES, [MENU, BACK]]);

    expect(result.error).toBeUndefined();
    expect(seen(result)).toContain('arcli consultar fa 102 --pv 3');
    expect(seen(result)).toContain('arcli consultar fb 201 --pv 3 --arca');
    expect(writtenEntries()).toEqual([]);
  });
});

describe('asistente, Consultas > Libro IVA: monotributo', () => {
  it('se niega antes de preguntar el mes, con la explicación del comando (RG 4597 y arcli monotributo)', async () => {
    await seedCompleteNovember();
    expect((await runCli('config', 'establecer', 'emisor.condicionIva', 'responsable-monotributo')).code).toBe(0);

    const command = await libroIva('--periodo', '11/2026');

    expect(seen(command)).toContain('RG 4597');

    // Con la condición en la config, se niega apenas se elige: no pregunta el mes ni la carpeta.
    const result = await runAssistant([[MENU, 'Libro IVA'], RETURN_TO_QUERIES, [MENU, BACK]]);

    expect(result.error).toBeUndefined();
    expect(seen(result)).toContain('RG 4597');
    expect(seen(result)).toContain('arcli monotributo');
    expect(writtenEntries()).toEqual([]);
  });
});

describe('asistente, Consultas > Libro IVA: sujeto exento', () => {
  it('se niega antes de preguntar el mes, con el texto del comando', async () => {
    await seedCompleteNovember();
    expect((await runCli('config', 'establecer', 'emisor.condicionIva', 'sujeto-exento')).code).toBe(0);

    const command = await libroIva('--periodo', '11/2026');
    const refusal = 'ARCLI todavía no arma el Libro IVA de los sujetos exentos';

    expect(seen(command)).toContain(refusal);

    const result = await runAssistant([[MENU, 'Libro IVA'], RETURN_TO_QUERIES, [MENU, BACK]]);

    expect(result.error).toBeUndefined();
    expect(seen(result)).toContain(refusal);
    expect(writtenEntries()).toEqual([]);
  });
});

describe('asistente, Consultas > Libro IVA: el libro ya escrito', () => {
  /** El libro de noviembre ya en la carpeta, con otro contenido; devuelve sus hashes. */
  function writeOldBook(): string[] {
    mkdirSync(bookFolder());
    writeFileSync(join(bookFolder(), CBTE_FILE), 'el de antes');
    writeFileSync(join(bookFolder(), ALICUOTAS_FILE), 'el de antes');

    return [hashOf(join(bookFolder(), CBTE_FILE)), hashOf(join(bookFolder(), ALICUOTAS_FILE))];
  }

  it('pregunta si reemplazarlo, arranca en No y, con No, no lo toca y vuelve a Consultas', async () => {
    await seedCompleteNovember();
    const before = writeOldBook();

    const result = await runAssistant([...OPEN_BOOK(), [REPLACE, 'No'], RETURN_TO_QUERIES, [MENU, BACK]]);

    expect(result.error).toBeUndefined();
    expect(seen(result)).toContain('REEMPLAZAR LIBRO');
    // La caja nombra el mes y la carpeta, con el texto de `VAT_BOOK_REPLACE_CONFIRMATION`.
    expect(seen(result).replace(/\s+/g, ' ')).toContain('Ya hay un libro de 11/2026 en');
    expect(seen(result).replace(/[\s│╏]+/g, '')).toContain(bookFolder().replace(/\s+/g, ''));
    expect(script.asked.find((question) => REPLACE.test(question))).toBe('¿Lo reemplazamos?');
    expect(listAsked(REPLACE).names).toEqual(['Sí, reemplazar', 'No, dejar el que está']);
    expect(listAsked(REPLACE).marked).toMatch(/^No\b/);
    // Una sola línea en blanco entre la caja y la pregunta, como las otras confirmaciones del asistente.
    expect(confirmOptions.get('¿Lo reemplazamos?')).toMatchObject({ compactTop: true, defaultAnswer: false });
    expect(seen(result)).toContain('No se reemplazó nada: los archivos siguen como estaban.');
    expect([hashOf(join(bookFolder(), CBTE_FILE)), hashOf(join(bookFolder(), ALICUOTAS_FILE))]).toEqual(before);
  });

  it('con "Sí, reemplazar" lo vuelve a escribir, como el comando con --reemplazar', async () => {
    await seedCompleteNovember();
    writeOldBook();

    const result = await runAssistant([...OPEN_BOOK(), [REPLACE, 'Sí, reemplazar'], RETURN_TO_QUERIES, [MENU, BACK]]);

    expect(result.error).toBeUndefined();
    expect(writtenFile(CBTE_FILE).length).toBe(EXPECTED_CBTE.length);
    expect(writtenFile(ALICUOTAS_FILE).length).toBe(EXPECTED_ALICUOTAS.length);
  });
});
