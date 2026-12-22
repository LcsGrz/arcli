import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BACK } from '../../../modules/interactive/wizard';
import { readPendingRows } from '../../../testing/pending-database';
import { stripAnsi } from '../../../ui';
import { PROFILE_CUIT } from '../../__tests__/arca-profile.fixture';
import { answerAssociated, CLIENT_CUIT, sdk } from '../../__tests__/clock.fixture';
import { dataDirectory } from '../../data-directory';
import { runInteractiveMode } from '../interactive-mode';

import {
  EMIT,
  expectFinished,
  FA_STEPS,
  FC_STEPS,
  FE_STEPS,
  NO_OPTIONALS,
  NOTE_E_STEPS,
  over,
  runAssistant,
  TO_INVOICE,
  useOnePathFixture,
} from './one-path.fixture';
import { ctrlC, type Steps } from './one-path.prompts';
import type { ScriptedAnswer } from './script';

/**
 * Dejar pendiente lo que no se llegó a mandar, desde el menú del asistente: la misma pregunta en cada flujo que emite, y
 * de vuelta al menú. Lo que se guarda y cuándo se ofrece, en pending-unsent.command.test.ts. Un flujo que pregunte
 * cuando no corresponde rompe el guion de los demás tests del asistente (pending-emission.assistant.test.ts tiene el que
 * queda sin confirmar).
 */
vi.mock('@arcasdk/core', async (original) =>
  (await import('../../__tests__/clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);
vi.mock('../prompts', async (original) =>
  (await import('./one-path.prompts')).scriptedPrompts(await original<typeof import('../prompts')>()),
);
vi.mock('ora', async () => (await import('./fake-ora')).fakeOra());
vi.mock('../../../modules/parameters/health', () => ({ checkArcaHealth: vi.fn(async () => 'funcionando') }));
vi.mock('../../../modules/update-check/update-check.service', () => ({ checkForUpdate: vi.fn(async () => null) }));
// La vista del lote marca los dos primeros.
vi.mock('../batch-review', () => ({
  reviewBatch: vi.fn(async () => [1, 2]),
  reviewBatchResult: vi.fn(async () => undefined),
}));

const profile = useOnePathFixture();

const MENU = /Qué querés hacer/;
const LEAVE_ONE = /^¿Lo dejamos pendiente\?$/;
const LEAVE_TWO = /^¿Dejamos pendientes los 2 que faltan\?$/;
const EXIT: Steps[number] = [MENU, 'Salir'];
const YES: Steps[number] = [LEAVE_ONE, 'Sí, dejarlo pendiente'];
const CBU = '0110599520000012345678';
const BATCH_FILE = fileURLToPath(new URL('../../../../ejemplos/lote-facturas.json', import.meta.url));

let directory = '';

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'arcli-asistente-'));
});

afterEach(() => {
  rmSync(directory, { force: true, recursive: true });
});

function inputFile(content: unknown): string {
  const path = join(directory, 'entrada.json');

  writeFileSync(path, JSON.stringify(content), 'utf8');

  return path;
}

const fileSteps = (path: string): Steps => [
  [MENU, 'Cargar un archivo'],
  [/Qué comprobante querés emitir/, 'Facturas'],
  [/Qué factura/, 'Factura C'],
  [/archivo/, path],
];

/** ARCA deja de contestar cuando el asistente llega a esa pregunta: antes contesta, y el flujo arma el comprobante. */
interface Outage {
  readonly at: RegExp;
  readonly stop: () => void;
}

const hangsUp = async (): Promise<never> => {
  throw new Error('socket hang up');
};
/** A, B y C: el último número se pide después de "¿Emitimos?". */
const WITHOUT_NUMBER: Outage = { at: /Emitimos/, stop: () => sdk.wsfe.getLastVoucher.mockImplementation(hangsUp) };
/** La E lo pide en la vista previa. */
const WITHOUT_EXPORT_NUMBER: Outage = {
  at: /Agregamos/,
  stop: () => sdk.wsfex.getLastCmp.mockImplementation(hangsUp),
};

const rows = () => readPendingRows({ cuit: PROFILE_CUIT, dataDirectory: dataDirectory() });

/** Corre el menú con esas preguntas; `interruptAt`, la que se corta con Ctrl+C. */
async function runMenu(
  steps: Steps,
  outage: Outage,
  { interruptAt, prepare }: { readonly interruptAt?: RegExp; readonly prepare?: () => void } = {},
) {
  /** Todas, también la que se corta. */
  const questions: string[] = [];
  const run = await runAssistant(() => runInteractiveMode({}), {
    onAsk: (message) => {
      questions.push(message);

      if (outage.at.test(message)) {
        outage.stop();
      }

      if (interruptAt?.test(message)) {
        throw ctrlC();
      }
    },
    prepare,
    steps,
  });
  const text = stripAnsi([...run.before, ...run.after].join('') + profile.stderr).replace(/[│┃║╏╎┊▎\s]+/g, ' ');

  return { ...run, questions, text };
}

interface Flow {
  readonly atajo: string;
  readonly entrada: Record<string, unknown>;
  readonly outage: Outage;
  readonly prepare?: () => void;
  readonly steps: () => Steps;
}

const FLOWS: ReadonlyArray<readonly [string, Flow]> = [
  [
    'Factura C',
    {
      atajo: 'fc',
      entrada: { concepto: 'servicios', montoTotal: 1000 },
      outage: WITHOUT_NUMBER,
      steps: () => [[MENU, 'Emitir factura'], ...FC_STEPS, EMIT],
    },
  ],
  [
    'FCE A',
    {
      atajo: 'fcea',
      entrada: { cbu: CBU, montoTotal: 5_000_000, numeroDocumento: CLIENT_CUIT },
      outage: WITHOUT_NUMBER,
      steps: () => [
        [MENU, 'Emitir factura'],
        [/comprobante/, 'Factura de crédito electrónica A'],
        ...FA_STEPS.slice(1, 5),
        [/Monto total/, '5000000'],
        [/^CBU/, CBU],
        [/Alias del CBU/, ''],
        NO_OPTIONALS,
        EMIT,
      ],
    },
  ],
  [
    'Recibo C',
    {
      atajo: 'rc',
      entrada: { montoTotal: 1000 },
      outage: WITHOUT_NUMBER,
      steps: () => [
        [MENU, 'Emitir recibo'],
        [/Qué recibo/, 'Recibo C'],
        [/A quién le hacés el recibo/, 'Consumidor final'],
        [/Qué estás cobrando/, 'Servicios'],
        [/Monto total/, '1000'],
        NO_OPTIONALS,
        EMIT,
      ],
    },
  ],
  [
    'Nota de crédito C',
    {
      atajo: 'ncc',
      entrada: { comprobanteAsociado: { numero: 41, puntoVenta: 3 }, montoTotal: 5000 },
      outage: WITHOUT_NUMBER,
      steps: () => [
        [MENU, 'Emitir nota de crédito'],
        ...over('Factura C', TO_INVOICE),
        [/Total o parcial/, 'Anular el total'],
        NO_OPTIONALS,
        EMIT,
      ],
    },
  ],
  [
    'Nota de débito C',
    {
      atajo: 'ndc',
      entrada: { comprobanteAsociado: { numero: 41, puntoVenta: 3 }, montoTotal: 100 },
      outage: WITHOUT_NUMBER,
      steps: () => [
        [MENU, 'Emitir nota de débito'],
        ...over('Factura C', TO_INVOICE),
        [/Monto de la nota de débito/, '100'],
        NO_OPTIONALS,
        EMIT,
      ],
    },
  ],
  [
    'Repetir una factura C',
    {
      atajo: 'fc',
      entrada: { montoTotal: 5000 },
      outage: WITHOUT_NUMBER,
      prepare: () => answerAssociated(),
      steps: () => [
        [MENU, 'Repetir un comprobante'],
        [/Qué comprobante querés repetir/, 'Factura C'],
        [/Cuál repetimos/, '00003-00000041'],
        [/Mismo monto/, 'Sí'],
        [/Período del servicio/, 'Un solo día'],
        NO_OPTIONALS,
        EMIT,
      ],
    },
  ],
  [
    'Cargar un archivo con uno solo',
    {
      atajo: 'fc',
      entrada: { montoTotal: 1500 },
      outage: WITHOUT_NUMBER,
      steps: () => [
        ...fileSteps(
          inputFile({
            concepto: 'servicios',
            ivaReceptor: 'consumidor-final',
            montoTotal: 1500,
            tipoDocumento: 'consumidor-final',
          }),
        ),
        EMIT,
      ],
    },
  ],
  [
    'Factura E, en la vista previa',
    {
      atajo: 'fe',
      entrada: { paisDestino: expect.stringMatching(/^(212|ESTADOS UNIDOS)$/), receptorNombre: 'ACME LLC' },
      outage: WITHOUT_EXPORT_NUMBER,
      steps: () => [[MENU, 'Emitir factura'], ...FE_STEPS],
    },
  ],
  [
    'Nota de crédito E, en la vista previa',
    {
      atajo: 'nce',
      entrada: { comprobanteAsociado: { numero: 1, puntoVenta: 3 } },
      outage: WITHOUT_EXPORT_NUMBER,
      steps: () => [[MENU, 'Emitir nota de crédito'], ...NOTE_E_STEPS],
    },
  ],
];

describe('ARCA deja de contestar antes de mandarlo', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(FLOWS)('%s: pregunta, lo guarda y vuelve al menú', async (_name, flow) => {
    const steps: Steps = [...flow.steps(), YES, EXIT];
    const run = await runMenu(steps, flow.outage, { prepare: flow.prepare });

    expect(run.questions.slice(-2)).toEqual([expect.stringMatching(LEAVE_ONE), expect.stringMatching(MENU)]);
    expectFinished(run, steps);
    expect(rows()).toMatchObject([
      { atajo: flow.atajo, entrada: flow.entrada, estado: 'sin-enviar', numero: null, origen: 'cola' },
    ]);
    expect(run.requests).toEqual([]);
    expect(run.text.match(/socket hang up/g)).toHaveLength(1);
    expect(run.text).toContain(rows()[0]?.id.slice(0, 8));
    expect(run.text).toContain('arcli pendientes');
  });

  const [[, INVOICE], EXPORT_INVOICE] = [FLOWS[0]!, FLOWS.find(([, { atajo }]) => atajo === 'fe')![1]];

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each([
    ['Factura C, "No"', INVOICE, 'No'],
    ['Factura C, Esc', INVOICE, BACK],
    ['Factura C, Ctrl+C', INVOICE, undefined],
    ['Factura E, "No"', EXPORT_INVOICE, 'No'],
  ])('%s: no guarda nada y vuelve al menú con el error de siempre', async (_name, flow, answer) => {
    // Cortada con Ctrl+C, la pregunta no gasta su paso del guion.
    const answered: Steps = answer === undefined ? [] : [[LEAVE_ONE, answer as ScriptedAnswer]];
    const steps: Steps = [...flow.steps(), ...answered, EXIT];
    const run = await runMenu(steps, flow.outage, answer === undefined ? { interruptAt: LEAVE_ONE } : {});

    expect(run.questions.slice(-2)).toEqual([expect.stringMatching(LEAVE_ONE), expect.stringMatching(MENU)]);
    expectFinished(run, steps);
    expect(rows()).toEqual([]);
    expect(run.text.match(/socket hang up/g)).toHaveLength(1);
  });
});

describe('un lote de "Cargar un archivo"', () => {
  const YES_BOTH: Steps[number] = [LEAVE_TWO, 'Sí, dejarlos pendientes'];

  // Tests primero: pasa a it() al implementarlo.
  it.fails('quedan los elegidos en la vista, no el que se sacó', async () => {
    const steps: Steps = [...fileSteps(BATCH_FILE), EMIT, YES_BOTH, EXIT];
    const run = await runMenu(steps, WITHOUT_NUMBER);

    expect(run.questions.slice(-2)).toEqual([expect.stringMatching(LEAVE_TWO), expect.stringMatching(MENU)]);
    expectFinished(run, steps);
    expect(rows()).toMatchObject([
      { entrada: { montoTotal: 1000 }, estado: 'sin-enviar', lote_orden: 1 },
      { entrada: { montoTotal: 2500 }, estado: 'sin-enviar', lote_orden: 2 },
    ]);
    expect(new Set(rows().map(({ lote_id: id }) => id)).size).toBe(1);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('si falla al leerlo, en la vista previa, también', async () => {
    const dollars = {
      codigoMoneda: 'DOL',
      concepto: 'servicios',
      ivaReceptor: 'consumidor-final',
      montoTotal: 100,
      tipoDocumento: 'consumidor-final',
    };
    const steps: Steps = [...fileSteps(inputFile([dollars, dollars])), YES_BOTH, EXIT];
    const run = await runMenu(steps, {
      at: /archivo/,
      stop: () => sdk.wsfe.getQuotation.mockImplementation(hangsUp),
    });

    expect(run.questions.slice(-2)).toEqual([expect.stringMatching(LEAVE_TWO), expect.stringMatching(MENU)]);
    expectFinished(run, steps);
    expect(rows().map(({ estado }) => estado)).toEqual(['sin-enviar', 'sin-enviar']);
  });
});
