import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { BACK } from '../../../modules/interactive/wizard';
import { stripAnsi } from '../../../ui';
import { runClientsMenu } from '../clients.flow';

import { approvingSession, EMIT, emitted, NO_EMIT, recordRequests } from './emission-edit.harness';
import {
  ACME,
  emittedRecord,
  EXENTO_SIN_DOC,
  JUAN,
  removeLocalData,
  savedClient,
  seedClients,
} from './saved-clients.fixture';
import { createScreens, withoutTerminal } from './screens';
import { NOW } from './screens.fixtures';
import type { ScriptedAnswer } from './script';

/*
 * Revisión de #367 (9): "Emitir una factura a este cliente" desde la ficha del menú Clientes, de punta a punta, con el
 * flujo de factura de verdad: solo las letras que admiten su documento, la regla de la condición guardada, lo emitido
 * con el vínculo y el comando equivalente con `--cliente`. La E desde la ficha está en saved-clients.export.test.ts.
 */

const originalTimeZone = process.env.TZ;

process.env.TZ = 'America/Argentina/Buenos_Aires';

let screens = createScreens([]);
const session = vi.hoisted(() => ({ current: undefined as unknown }));

vi.mock('../../version', () => ({ CLI_VERSION: '2.7.0' }));

vi.mock('../../../lib/shell/shell-argument', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/shell/shell-argument')>();

  return { ...actual, formatShellCommand: (args: readonly string[]) => actual.formatShellCommand(args, 'linux') };
});

vi.mock('../prompts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../prompts')>()),
  askText: async () => '',
  askTextStep: (...args: Parameters<typeof screens.prompts.askTextStep>) => screens.prompts.askTextStep(...args),
  chooseFromFilterList: (...args: Parameters<typeof screens.prompts.chooseFromFilterList>) =>
    screens.prompts.chooseFromFilterList(...args),
  chooseManyStep: (...args: Parameters<typeof screens.prompts.chooseManyStep>) =>
    screens.prompts.chooseManyStep(...args),
  chooseOrTypeStep: (...args: Parameters<typeof screens.prompts.chooseOrTypeStep>) =>
    screens.prompts.chooseOrTypeStep(...args),
  chooseOne: (...args: Parameters<typeof screens.prompts.chooseOne>) => screens.prompts.chooseOne(...args),
  chooseStep: (...args: Parameters<typeof screens.prompts.chooseStep>) => screens.prompts.chooseStep(...args),
  chooseStepWhileLoading: (...args: Parameters<typeof screens.prompts.chooseStepWhileLoading>) =>
    screens.prompts.chooseStepWhileLoading(...args),
  confirm: (...args: Parameters<typeof screens.prompts.confirm>) => screens.prompts.confirm(...args),
  editRowsStep: (...args: Parameters<typeof screens.prompts.editRowsStep>) => screens.prompts.editRowsStep(...args),
  eraseLastAnswer: () => undefined,
  fitPageSize: () => 12,
  isPromptCancellation: () => false,
}));

// El PDF no se genera.
vi.mock('../pdf.flow', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../pdf.flow')>()),
  offerPdf: vi.fn(async () => undefined),
}));

vi.mock('../session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../session')>()),
  createInteractiveSession: () => session.current,
}));

vi.mock('../../../modules/config/config.service', () => ({
  ConfigService: class {
    public close() {}
    public changeValues() {}
    public getConfig() {
      return (session.current as ReturnType<typeof approvingSession>).runtime.config;
    }
  },
}));

type Steps = ReadonlyArray<readonly [RegExp, ScriptedAnswer]>;

const CAE = '86400940834693';
const MENU = /^¿Qué querés hacer con tus clientes\?/;
const LIST = /^¿Qué cliente\?/;
const KIND = /^¿Qué comprobante querés emitir\?/;

async function walk(steps: Steps) {
  screens = createScreens(steps);

  const requests = await recordRequests(screens, () => runClientsMenu({}));

  expect(screens.remaining(), 'quedaron respuestas del guion sin preguntar').toBe(0);

  return requests;
}

/** Las opciones de la pregunta del comprobante, sin color. */
function kindOptions(): string[] {
  const call = screens.script.chooseStep.mock.calls.find(([message]) => KIND.test(message));

  return (call?.[1] ?? []).flatMap((choice) =>
    'name' in choice && typeof choice.name === 'string' ? [stripAnsi(choice.name)] : [],
  );
}

const lastCommand = (shortcut: string) =>
  screens
    .transcript()
    .split('\n')
    .flatMap((line) => {
      const start = line.indexOf(`arcli ${shortcut} `);

      return start < 0 ? [] : [line.slice(start).trimEnd()];
    })
    .at(-1) ?? '';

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
  removeLocalData();
  session.current = approvingSession();
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('"Emitir una factura a este cliente" desde la ficha (revisión de #367)', () => {
  it('con DNI: sin la A ni las FCE; emite la C con el vínculo, el último uso y --cliente', async () => {
    const [juan] = await seedClients(JUAN);

    await walk([
      [MENU, 'Buscar'],
      [LIST, 'Juan Pérez'],
      [/^¿Qué hacemos con Juan Pérez\?/, 'Emitir una factura a este cliente'],
      [KIND, 'Factura C'],
      [/Qué estás facturando/, 'Servicios'],
      [/Monto total/, '1.000'],
      [/Agregamos/, []],
      EMIT,
    ]);

    // Ni la A ni las FCE: "Factura A…" al principio, o "crédito electrónica" en cualquier parte.
    expect(kindOptions().some((name) => name.startsWith('Factura A') || name.includes('crédito electrónica'))).toBe(
      false,
    );
    expect(kindOptions()).toEqual(expect.arrayContaining([expect.stringMatching(/^Factura B/)]));
    expect(emitted(session.current as ReturnType<typeof approvingSession>)).toEqual([
      expect.objectContaining({ CondicionIVAReceptorId: 5, DocNro: 12345678, DocTipo: 96 }),
    ]);
    expect(lastCommand('fc')).toMatch(/ --cliente juan( |$)/);
    expect((await emittedRecord(CAE))?.clienteId).toBe(juan?.id);
    expect((await savedClient('juan'))?.lastUsedAt).toBeDefined();
  });

  it('una letra donde su condición no va: la regla, y vuelve a elegir el comprobante', async () => {
    await seedClients(ACME);

    const requests = await walk([
      [MENU, 'Buscar'],
      [LIST, 'ACME S.A.'],
      [/^¿Qué hacemos con ACME S\.A\.\?/, 'Emitir una factura a este cliente'],
      [KIND, 'Factura B'],
      [KIND, 'Factura A'],
      [/Qué estás facturando/, 'Servicios'],
      [/Monto total/, '1.210'],
      [/Agregamos/, []],
      NO_EMIT,
    ]);

    expect(stripAnsi(screens.transcript()).replace(/\s+/g, ' ')).toMatch(
      /ACME S\.A\.\)? es responsable inscripto: no va en una factura B/,
    );
    expect(requests.at(-1)).toMatchObject({ CondicionIVAReceptorId: 1, DocNro: 30712222227 });
    expect(lastCommand('fa')).toMatch(/ --cliente acme( |$)/);
  });

  it('sin documento y una condición que no es consumidor final: lo dice una vez, sin letras, y vuelve a la ficha', async () => {
    await seedClients(EXENTO_SIN_DOC);

    const requests = await walk([
      [MENU, 'Buscar'],
      [LIST, 'Asociación Exenta'],
      [/^¿Qué hacemos con Asociación Exenta\?/, 'Emitir una factura a este cliente'],
      [/^¿Qué hacemos con Asociación Exenta\?/, BACK],
      [LIST, BACK],
      [MENU, BACK],
    ]);
    const transcript = stripAnsi(screens.transcript()).replace(/\s+/g, ' ');

    expect(screens.asked.some((message) => KIND.test(message))).toBe(false);
    expect(transcript.match(/no tiene documento/g)).toHaveLength(1);
    expect(transcript).toContain('`--cliente exento --ir-cf`');
    expect(transcript).not.toContain('--cuit <numero>');
    expect(requests).toEqual([]);
  });

  it('sin documento, con un alias con espacios: el `--cliente` sugerido lo lleva entre comillas', async () => {
    await seedClients({ ...EXENTO_SIN_DOC, alias: 'asociacion exenta' });

    await walk([
      [MENU, 'Buscar'],
      [LIST, 'Asociación Exenta'],
      [/^¿Qué hacemos con Asociación Exenta\?/, 'Emitir una factura a este cliente'],
      [/^¿Qué hacemos con Asociación Exenta\?/, BACK],
      [LIST, BACK],
      [MENU, BACK],
    ]);

    expect(stripAnsi(screens.transcript()).replace(/\s+/g, ' ')).toContain("`--cliente 'asociacion exenta' --ir-cf`");
  });
});
