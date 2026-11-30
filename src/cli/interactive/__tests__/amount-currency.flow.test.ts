import type { Separator } from '@inquirer/core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RowActionsListRow } from '../../../ui';
import { stripAnsi } from '../../../ui';
import { runInvoiceFlow } from '../invoice.flow';
import { runNoteFlow } from '../note.flow';
import type { Choice, ChooseOrTypeStepOptions, EditRowsOptions, FilterListRow, TextStepOptions } from '../prompts';
import { runRepeatFlow } from '../repeat.flow';

import { approvingSession, emitted } from './emission-edit.harness';
import { withoutTerminal } from './screens';
import { NOW } from './screens.fixtures';
import { createScript, type ScriptedAnswer } from './script';

/*
 * TUI-50, tests primero: con la config en pesos y la moneda extranjera elegida en los opcionales, el monto se pregunta
 * una sola vez mas, ya en esa moneda, y el asistente sigue a la vista previa sin volver a preguntar los opcionales ni
 * lo ya respondido. Al editar "Monto total" con la moneda ya elegida, se pregunta una vez y en esa moneda.
 *
 * El guion no es estricto en el orden (el arreglo puede volver al monto antes o despues del documento del consumidor
 * final): cada pregunta se responde con la primera regla que coincide, y los tests miran cuantas veces aparece cada una,
 * en que orden van las que importan y lo que recibe ARCA al emitir.
 */

const originalTimeZone = process.env.TZ;

process.env.TZ = 'America/Argentina/Buenos_Aires';

/** Una respuesta distinta cada vez que aparece la pregunta; despues de la ultima, se repite la ultima. */
interface Turns {
  readonly turns: readonly ScriptedAnswer[];
}

type Rule = readonly [RegExp, ScriptedAnswer | Turns];

const turns = (...answers: ScriptedAnswer[]): Turns => ({ turns: answers });

const isTurns = (answer: ScriptedAnswer | Turns): answer is Turns =>
  typeof answer === 'object' && answer !== null && 'turns' in answer;

/** Mas preguntas que esto es que el asistente no termina (vuelve una y otra vez al mismo lugar). */
const MAX_QUESTIONS = 80;

/**
 * Responde cada pregunta con la primera regla que coincide, con las mismas reglas que `createScript` (las opciones
 * tienen que existir y no estar deshabilitadas, lo tipeado tiene que pasar el validador), y graba lo preguntado.
 */
function createAnswerer(rules: readonly Rule[]) {
  const asked: string[] = [];
  const typed: Array<readonly [string, string | undefined]> = [];
  const used = new Map<number, number>();

  function scriptFor(message: string) {
    asked.push(message);

    if (asked.length > MAX_QUESTIONS) {
      throw new Error(`El asistente no termina: ${asked.slice(-12).join(' | ')}`);
    }

    const index = rules.findIndex(([question]) => question.test(message));

    if (index < 0) {
      throw new Error(`Pregunta sin respuesta en las reglas: "${message}"`);
    }

    const [question, answer] = rules[index] as Rule;
    const time = used.get(index) ?? 0;

    used.set(index, time + 1);

    const value = isTurns(answer) ? (answer.turns[Math.min(time, answer.turns.length - 1)] as ScriptedAnswer) : answer;

    return createScript([[question, value]]);
  }

  const chooseStep = <T>(message: string, choices: ReadonlyArray<Choice<T> | Separator>, defaultValue?: T) =>
    scriptFor(message).chooseStep(message, choices, defaultValue);

  return {
    asked,
    prompts: {
      askTextStep: (message: string, options: TextStepOptions = {}) => {
        typed.push([message, options.previousAnswer]);

        return scriptFor(message).askTextStep(message, options);
      },
      chooseFromFilterList: <T>(
        message: string,
        rows: ReadonlyArray<FilterListRow<T>>,
        options?: { readonly defaultValue?: T },
      ) => scriptFor(message).chooseFromFilterList(message, rows, options),
      chooseManyStep: <T>(message: string, choices: ReadonlyArray<Choice<T>>, selected?: readonly T[]) =>
        scriptFor(message).chooseManyStep(message, choices, selected),
      chooseOne: chooseStep,
      chooseOrTypeStep: <T>(
        message: string,
        rows: ReadonlyArray<FilterListRow<T>>,
        options: ChooseOrTypeStepOptions<T>,
      ) => scriptFor(message).chooseOrTypeStep(message, rows, options),
      chooseStep,
      chooseStepWhileLoading: async <T, L>(
        _message: string,
        _choices: ReadonlyArray<Choice<T> | Separator>,
        _defaultValue: T | undefined,
        _pageSize: number,
        loading: Promise<L>,
      ) => ({ loaded: await loading }),
      confirm: (message: string, yesLabel: string, noLabel = 'Cancelar') =>
        chooseStep(message, [
          { name: yesLabel, value: true },
          { name: noLabel, value: false },
        ]),
      editRowsStep: (message: string, rows: ReadonlyArray<Omit<RowActionsListRow, 'mark'>>, options: EditRowsOptions) =>
        scriptFor(message).editRowsStep(message, rows, options),
    },
    /** Con que arranco escrita cada vez la pregunta de texto que coincide. */
    typedAt: (question: RegExp) => typed.filter(([message]) => question.test(message)).map(([, previous]) => previous),
  };
}

let answerer = createAnswerer([]);

vi.mock('../../version', () => ({ CLI_VERSION: '2.6.0' }));

// El comando equivalente sale con las comillas de la shell del SO: POSIX fijo para que el CI en Windows espere lo mismo.
vi.mock('../../../lib/shell/shell-argument', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/shell/shell-argument')>();

  return { ...actual, formatShellCommand: (args: readonly string[]) => actual.formatShellCommand(args, 'linux') };
});

vi.mock('../prompts', () => ({
  askText: async () => '',
  askTextStep: (...args: Parameters<typeof answerer.prompts.askTextStep>) => answerer.prompts.askTextStep(...args),
  chooseFromFilterList: (...args: Parameters<typeof answerer.prompts.chooseFromFilterList>) =>
    answerer.prompts.chooseFromFilterList(...args),
  chooseManyStep: (...args: Parameters<typeof answerer.prompts.chooseManyStep>) =>
    answerer.prompts.chooseManyStep(...args),
  chooseOrTypeStep: (...args: Parameters<typeof answerer.prompts.chooseOrTypeStep>) =>
    answerer.prompts.chooseOrTypeStep(...args),
  chooseOne: (...args: Parameters<typeof answerer.prompts.chooseOne>) => answerer.prompts.chooseOne(...args),
  chooseStep: (...args: Parameters<typeof answerer.prompts.chooseStep>) => answerer.prompts.chooseStep(...args),
  chooseStepWhileLoading: (...args: Parameters<typeof answerer.prompts.chooseStepWhileLoading>) =>
    answerer.prompts.chooseStepWhileLoading(...args),
  confirm: (...args: Parameters<typeof answerer.prompts.confirm>) => answerer.prompts.confirm(...args),
  editRowsStep: (...args: Parameters<typeof answerer.prompts.editRowsStep>) => answerer.prompts.editRowsStep(...args),
  eraseLastAnswer: () => undefined,
  fitPageSize: () => 12,
  isPromptCancellation: () => false,
}));

vi.mock('../../../modules/config/config.service', () => ({
  ConfigService: class {
    public close() {}
    public changeValues() {}
    public setValue() {}
  },
}));

let restoreTerminal: () => void;

beforeAll(() => {
  restoreTerminal = withoutTerminal();
});

afterAll(() => {
  restoreTerminal();

  if (originalTimeZone === undefined) {
    delete process.env.TZ;
  } else {
    process.env.TZ = originalTimeZone;
  }
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const EMITIMOS = /^¿Emitimos/;
const WHAT_TO_EDIT = /^¿Qué datos cambiamos\?/;
const OPTIONALS = /^¿Agregamos/;

/** Corre el flujo con las reglas. */
async function walk(rules: readonly Rule[], run: () => Promise<unknown>): Promise<void> {
  answerer = createAnswerer(rules);

  await run();
}

/** Cuantas veces se pregunto lo que coincide. */
const count = (question: RegExp): number => answerer.asked.filter((message) => question.test(message)).length;

/** La posicion de la primera pregunta que coincide (desde `from`), o -1. */
const firstAt = (question: RegExp, from = 0): number =>
  answerer.asked.findIndex((message, index) => index >= from && question.test(message));

/** Las preguntas desde la primera "¿Qué datos cambiamos?" (incluida). */
const askedFromEdit = (): string[] => answerer.asked.slice(firstAt(WHAT_TO_EDIT));

/** Los comandos equivalentes que se mostraron, en orden. */
function commands(): string[] {
  return stripAnsi(
    vi
      .mocked(process.stdout.write)
      .mock.calls.map(([chunk]) => String(chunk))
      .join(''),
  )
    .split('\n')
    .flatMap((line) => line.match(/arcli [a-z]+ -m .*/) ?? [])
    .map((line) => line.trim());
}

/** La moneda extranjera cobrada en pesos con la cotizacion acordada. */
const usdInPesos = (rate: string): Rule[] => [
  [OPTIONALS, ['Moneda extranjera']],
  [/^Moneda del comprobante/, '(USD)'],
  [/^¿Cómo te pagan/, 'En pesos'],
  [/^Cotización de USD/, rate],
];

describe('el monto en la moneda de los opcionales, avanzando (TUI-50, criterio 1)', () => {
  // El caso reproducido en #330: B a consumidor final, el documento pedido al final porque en dolares llega al tope.
  const facturaB = (amount: string, usdAmount: string): Rule[] => [
    [/^¿Qué comprobante querés emitir/, 'Factura B'],
    [/A quién/, 'Consumidor final'],
    [/Qué estás facturando/, 'Servicios'],
    [/^Monto total:/, amount],
    [/^Monto total en USD:/, usdAmount],
    ...usdInPesos('1.420'),
    [/^Documento del consumidor final/, 'DNI'],
    [/^DNI del consumidor final/, '30.123.456'],
    [EMITIMOS, 'Sí, emitir ahora'],
  ];

  // Tests primero (TUI-50): pasa a it() al implementarlo.

  it.fails(
    'B a consumidor final, 10.000 USD a 1.420: el monto una vez en pesos y una en USD, los opcionales y el documento una vez',
    async () => {
      const session = approvingSession();

      await walk(facturaB('10.000', '10.000'), () => runInvoiceFlow(session));

      expect(count(/^Monto total:/)).toBe(1);
      expect(count(/^Monto total en USD:/)).toBe(1);
      expect(count(OPTIONALS)).toBe(1);
      expect(count(/^Moneda del comprobante/)).toBe(1);
      expect(count(/^¿Cómo te pagan/)).toBe(1);
      expect(count(/^Cotización de USD/)).toBe(1);
      expect(count(/^Documento del consumidor final/)).toBe(1);
      expect(count(/^DNI del consumidor final/)).toBe(1);
      expect(count(EMITIMOS)).toBe(1);
    },
  );

  it('la pregunta en USD va después de elegir la moneda y arranca con lo escrito', async () => {
    await walk(facturaB('10.000', '10.000'), () => runInvoiceFlow(approvingSession()));

    expect(firstAt(/^Monto total en USD:/)).toBeGreaterThan(firstAt(/^Cotización de USD/));
    expect(firstAt(EMITIMOS)).toBeGreaterThan(firstAt(/^Monto total en USD:/));
    expect(answerer.typedAt(/^Monto total en USD:/)).toEqual(['10000']);
  });

  it('criterio 5: ARCA recibe el monto en USD con la cotización elegida, y el comando lo dice', async () => {
    const session = approvingSession();

    await walk(facturaB('10.000', '10.000'), () => runInvoiceFlow(session));

    expect(emitted(session)).toHaveLength(1);
    expect(emitted(session)[0]).toMatchObject({
      CanMisMonExt: 'N',
      DocNro: 30123456,
      DocTipo: 96,
      ImpTotal: 10000,
      MonCotiz: 1420,
      MonId: 'DOL',
    });
    expect(commands().at(-1)).toMatch(/^arcli fb -m 10000 .*--dni 30123456 .*--moneda USD --cm 1420/);
  });

  // Tests primero (TUI-50): pasa a it() al implementarlo.

  it.fails(
    'el monto nuevo en USD que recién llega al tope pide el documento una sola vez, después del monto',
    async () => {
      const session = approvingSession();

      // 5.000 × 1.420 no llega a $ 10.000.000; 8.000 × 1.420, sí.
      await walk(facturaB('5.000', '8.000'), () => runInvoiceFlow(session));

      expect(count(/^Monto total en USD:/)).toBe(1);
      expect(count(OPTIONALS)).toBe(1);
      expect(count(/^Documento del consumidor final/)).toBe(1);
      expect(firstAt(/^Documento del consumidor final/)).toBeGreaterThan(firstAt(/^Monto total en USD:/));
      expect(emitted(session)[0]).toMatchObject({ DocNro: 30123456, DocTipo: 96, ImpTotal: 8000, MonCotiz: 1420 });
    },
  );

  // Tests primero (TUI-50): pasa a it() al implementarlo.

  it.fails('por debajo del tope antes y después no pide el documento', async () => {
    const session = approvingSession();

    await walk(facturaB('1.000', '1.000'), () => runInvoiceFlow(session));

    expect(count(/^Monto total en USD:/)).toBe(1);
    expect(count(OPTIONALS)).toBe(1);
    expect(count(/^Documento del consumidor final/)).toBe(0);
    expect(emitted(session)[0]).toMatchObject({ DocNro: 0, DocTipo: 99, ImpTotal: 1000, MonId: 'DOL' });
  });
});

describe('editar "Monto total" con la moneda de los opcionales (TUI-50, criterio 2)', () => {
  const facturaC: Rule[] = [
    [/^¿Qué comprobante querés emitir/, 'Factura C'],
    [/A quién/, 'Consumidor final'],
    [/Qué estás facturando/, 'Servicios'],
  ];

  // Tests primero (TUI-50): pasa a it() al implementarlo.

  it.fails('pregunta el monto una sola vez, en USD y con lo escrito, y vuelve a "¿Emitimos?"', async () => {
    const session = approvingSession();

    await walk(
      [
        ...facturaC,
        [/^Monto total:/, '1.000'],
        [/^Monto total en USD:/, turns('1.000', '2.000')],
        ...usdInPesos('1.420'),
        [EMITIMOS, turns('No, editar datos', 'Sí, emitir ahora')],
        [WHAT_TO_EDIT, ['Monto total']],
      ],
      () => runInvoiceFlow(session),
    );

    expect(askedFromEdit()).toEqual([
      expect.stringMatching(WHAT_TO_EDIT),
      expect.stringMatching(/^Monto total en USD:/),
      expect.stringMatching(EMITIMOS),
    ]);
    expect(answerer.typedAt(/^Monto total en USD:/).at(-1)).toBe('1000');
  });

  it('criterio 5: emite el monto nuevo en USD con la cotización elegida', async () => {
    const session = approvingSession();

    await walk(
      [
        ...facturaC,
        [/^Monto total:/, '1.000'],
        [/^Monto total en USD:/, turns('1.000', '2.000')],
        ...usdInPesos('1.420'),
        [EMITIMOS, turns('No, editar datos', 'Sí, emitir ahora')],
        [WHAT_TO_EDIT, ['Monto total']],
      ],
      () => runInvoiceFlow(session),
    );

    expect(emitted(session)).toHaveLength(1);
    expect(emitted(session)[0]).toMatchObject({ ImpTotal: 2000, MonCotiz: 1420, MonId: 'DOL' });
    expect(commands().at(-1)).toMatch(/^arcli fc -m 2000 .*--moneda USD --cm 1420/);
  });
});

describe('con `monedaPorDefecto: USD` en la config, como hoy (TUI-50, criterio 3)', () => {
  const facturaC: Rule[] = [
    [/^¿Qué comprobante querés emitir/, 'Factura C'],
    [/A quién/, 'Consumidor final'],
    [/Qué estás facturando/, 'Servicios'],
    [/^Monto total en USD:/, turns('1.000', '2.000')],
    ...usdInPesos('1.420'),
  ];

  it('avanzando: el monto una vez, en USD, y los opcionales una vez', async () => {
    const session = approvingSession({ monedaPorDefecto: 'USD' });

    await walk([...facturaC, [EMITIMOS, 'Sí, emitir ahora']], () => runInvoiceFlow(session));

    expect(count(/^Monto total:/)).toBe(0);
    expect(count(/^Monto total en USD:/)).toBe(1);
    expect(count(OPTIONALS)).toBe(1);
    expect(emitted(session)[0]).toMatchObject({ ImpTotal: 1000, MonCotiz: 1420, MonId: 'DOL' });
  });

  it('editando "Monto total": una vez, en USD', async () => {
    const session = approvingSession({ monedaPorDefecto: 'USD' });

    await walk(
      [...facturaC, [EMITIMOS, turns('No, editar datos', 'Sí, emitir ahora')], [WHAT_TO_EDIT, ['Monto total']]],
      () => runInvoiceFlow(session),
    );

    expect(askedFromEdit()).toEqual([
      expect.stringMatching(WHAT_TO_EDIT),
      expect.stringMatching(/^Monto total en USD:/),
      expect.stringMatching(EMITIMOS),
    ]);
    expect(emitted(session)[0]).toMatchObject({ ImpTotal: 2000, MonCotiz: 1420, MonId: 'DOL' });
  });
});

describe('lo mismo en recibos, notas por período y Repetir (TUI-50, criterio 4)', () => {
  const reciboC: Rule[] = [
    [/Qué recibo/, 'Recibo C'],
    [/A quién le hacés el recibo/, 'Consumidor final'],
    [/Qué estás cobrando/, 'Servicios'],
    [/^Monto total:/, '1.000'],
    [/^Monto total en USD:/, turns('1.000', '2.000')],
    ...usdInPesos('1.420'),
  ];

  // Tests primero (TUI-50): pasa a it() al implementarlo.

  it.fails(
    'recibo C, avanzando: el monto en USD una vez y los opcionales una vez; ARCA recibe USD a 1.420',
    async () => {
      const session = approvingSession();

      await walk([...reciboC, [EMITIMOS, 'Sí, emitir ahora']], () => runInvoiceFlow(session, true));

      expect(count(/^Monto total:/)).toBe(1);
      expect(count(/^Monto total en USD:/)).toBe(1);
      expect(count(OPTIONALS)).toBe(1);
      expect(emitted(session)[0]).toMatchObject({ ImpTotal: 1000, MonCotiz: 1420, MonId: 'DOL' });
    },
  );

  // Tests primero (TUI-50): pasa a it() al implementarlo.

  it.fails('recibo C, editando "Monto total": una vez, en USD', async () => {
    const session = approvingSession();

    await walk(
      [...reciboC, [EMITIMOS, turns('No, editar datos', 'Sí, emitir ahora')], [WHAT_TO_EDIT, ['Monto total']]],
      () => runInvoiceFlow(session, true),
    );

    expect(askedFromEdit()).toEqual([
      expect.stringMatching(WHAT_TO_EDIT),
      expect.stringMatching(/^Monto total en USD:/),
      expect.stringMatching(EMITIMOS),
    ]);
    expect(emitted(session)[0]).toMatchObject({ ImpTotal: 2000, MonCotiz: 1420, MonId: 'DOL' });
  });

  // La moneda de una nota sobre una factura sale de la factura: solo la de un período la elige en los opcionales.
  const ncPorPeriodo: Rule[] = [
    [/Sobre qué comprobante/, 'Facturas'],
    [/Qué factura\?/, 'Factura C'],
    [/A qué la asociamos/, 'A un período'],
    [/Período desde/, '01/10/2026'],
    [/Período hasta/, '31/10/2026'],
    [/A quién va la nota/, 'Consumidor final'],
    [/Qué concepto ajusta la nota/, 'Servicios'],
    [/^Monto de la nota de crédito:/, '1.000'],
    [/^Monto de la nota de crédito en USD:/, turns('1.000', '2.000')],
    ...usdInPesos('1.420'),
  ];

  // Tests primero (TUI-50): pasa a it() al implementarlo.

  it.fails('nota de crédito por período, avanzando: el monto en USD una vez y los opcionales una vez', async () => {
    const session = approvingSession();

    await walk([...ncPorPeriodo, [EMITIMOS, 'Sí, emitir ahora']], () => runNoteFlow(session, 'credito'));

    expect(count(/^Monto de la nota de crédito:/)).toBe(1);
    expect(count(/^Monto de la nota de crédito en USD:/)).toBe(1);
    expect(count(OPTIONALS)).toBe(1);
    expect(count(/^Período desde/)).toBe(1);
    expect(emitted(session)[0]).toMatchObject({ ImpTotal: 1000, MonCotiz: 1420, MonId: 'DOL' });
  });

  // Tests primero (TUI-50): pasa a it() al implementarlo.

  it.fails('nota de crédito por período, editando el monto: una vez, en USD', async () => {
    const session = approvingSession();

    await walk(
      [
        ...ncPorPeriodo,
        [EMITIMOS, turns('No, editar datos', 'Sí, emitir ahora')],
        [WHAT_TO_EDIT, ['Monto de la nota de crédito']],
      ],
      () => runNoteFlow(session, 'credito'),
    );

    expect(askedFromEdit()).toEqual([
      expect.stringMatching(WHAT_TO_EDIT),
      expect.stringMatching(/^Monto de la nota de crédito en USD:/),
      expect.stringMatching(EMITIMOS),
    ]);
    expect(emitted(session)[0]).toMatchObject({ ImpTotal: 2000, MonCotiz: 1420, MonId: 'DOL' });
  });

  // Con un original en pesos y "¿Mismo monto? No", la moneda no esta trabada y se elige en los opcionales (REV-73).
  const repetirC: Rule[] = [
    [/Qué comprobante querés repetir/, 'Factura C'],
    [/Cuál repetimos/, '00003-00000014'],
    [/Mismo monto/, 'No'],
    [/^Monto total:/, '1.000'],
    [/^Monto total en USD:/, turns('1.000', '2.000')],
    [/Período del servicio/, 'Este mes'],
    ...usdInPesos('1.420'),
  ];

  // Tests primero (TUI-50): pasa a it() al implementarlo.

  it.fails(
    'Repetir C en pesos con otro monto, avanzando: el monto en USD una vez, y el período y los opcionales una vez',
    async () => {
      const session = approvingSession();

      await walk([...repetirC, [EMITIMOS, 'Sí, emitir ahora']], () => runRepeatFlow(session));

      expect(count(/^Monto total:/)).toBe(1);
      expect(count(/^Monto total en USD:/)).toBe(1);
      expect(count(/Período del servicio/)).toBe(1);
      expect(count(OPTIONALS)).toBe(1);
      expect(emitted(session)[0]).toMatchObject({ ImpTotal: 1000, MonCotiz: 1420, MonId: 'DOL' });
    },
  );

  // Tests primero (TUI-50): pasa a it() al implementarlo.

  it.fails('Repetir C en pesos con otro monto, editando "Monto total": una vez, en USD', async () => {
    const session = approvingSession();

    await walk(
      [...repetirC, [EMITIMOS, turns('No, editar datos', 'Sí, emitir ahora')], [WHAT_TO_EDIT, ['Monto total']]],
      () => runRepeatFlow(session),
    );

    // En Repetir, "Monto total" es "¿Mismo monto?" y el monto: un solo dato (TUI-29 PR 2b).
    expect(askedFromEdit()).toEqual([
      expect.stringMatching(WHAT_TO_EDIT),
      expect.stringMatching(/^¿Mismo monto\?/),
      expect.stringMatching(/^Monto total en USD:/),
      expect.stringMatching(EMITIMOS),
    ]);
    expect(emitted(session)[0]).toMatchObject({ ImpTotal: 2000, MonCotiz: 1420, MonId: 'DOL' });
  });
});
