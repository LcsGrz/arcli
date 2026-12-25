import { describe, expect, it, vi } from 'vitest';

import { BACK } from '../../../modules/interactive/wizard';
import { readPendingRows } from '../../../testing/pending-database';
import { stripAnsi } from '../../../ui';
import { PROFILE_CUIT } from '../../__tests__/arca-profile.fixture';
import { sdk } from '../../__tests__/clock.fixture';
import { dataDirectory } from '../../data-directory';
import { runInteractiveMode } from '../interactive-mode';

import { EMIT, expectFinished, runAssistant, useOnePathFixture } from './one-path.fixture';
import { ctrlC, type Steps } from './one-path.prompts';
import {
  BATCH_FILE,
  EXIT,
  fileSteps,
  FLOWS,
  hangsUp,
  inputFile,
  MENU,
  type Outage,
  useInputFiles,
  WITHOUT_NUMBER,
} from './pending-flows.fixture';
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

useInputFiles();

const LEAVE_ONE = /^¿Lo dejamos pendiente\?$/;
const LEAVE_TWO = /^¿Dejamos pendientes los 2 que faltan\?$/;
const YES: Steps[number] = [LEAVE_ONE, 'Sí, dejarlo pendiente'];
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

describe('ARCA deja de contestar antes de mandarlo', () => {
  it.each(FLOWS)('%s: pregunta, lo guarda y vuelve al menú', async (_name, flow) => {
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

  it.each([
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

  it('quedan los elegidos en la vista, no el que se sacó', async () => {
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

  it('si falla al leerlo, en la vista previa, también', async () => {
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
