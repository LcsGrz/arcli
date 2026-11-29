import fc from 'fast-check';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { stripAnsi } from '../../../ui';
import { runInvoiceFlow } from '../invoice.flow';
import { runNoteFlow } from '../note.flow';
import { runRepeatFlow } from '../repeat.flow';
import type { InteractiveSession } from '../session';

import { createRandomAssistant, describeEvents, PromptLimitReached, type TextAnswers } from './random-assistant';
import { withoutTerminal } from './screens';
import { createBillingSession, NOW } from './screens.fixtures';

/*
 * TUI-29 PR 2b, criterio 15 (tests primero, minimo): el asistente al azar de `random-assistant.ts` elige "No, editar
 * datos" en "¿Emitimos?" (`edits`: 25 %, como mucho 2 veces por corrida) y en "¿Qué datos cambiamos?" marca un
 * subconjunto, a veces nada o Esc. Aca se fija que la accion se ejercita en los flujos de A, B y C (factura, recibo,
 * notas y Repetir) y que, editando, la vista previa nunca rechaza lo que aceptaron las preguntas (invariante 1 de
 * `navigator.property.test.ts`).
 *
 * Falta, y va con la implementacion: prender `edits` en `navigator.property.test.ts` y extender `finalPath` para que
 * entienda un paso de edicion (cada pregunta editada reemplaza la ultima del mismo mensaje; Esc en la primera descarta
 * el paso entero y vuelve a lo de antes; lo que deja de aplicar se saca). Con eso, la invariante 5 (la solicitud es la
 * del ultimo recorrido) cubre "emitir con datos viejos".
 */

const originalTimeZone = process.env.TZ;

process.env.TZ = 'America/Argentina/Buenos_Aires';

let assistant: ReturnType<typeof createRandomAssistant> | undefined;

const current = () => {
  if (!assistant) {
    throw new Error('El asistente al azar no esta armado');
  }

  return assistant.prompts;
};

vi.mock('../prompts', () => ({
  askText: () => current().askText(),
  askTextStep: (...args: Parameters<ReturnType<typeof current>['askTextStep']>) => current().askTextStep(...args),
  chooseFromFilterList: (...args: Parameters<ReturnType<typeof current>['chooseFromFilterList']>) =>
    current().chooseFromFilterList(...args),
  chooseManyStep: (...args: Parameters<ReturnType<typeof current>['chooseManyStep']>) =>
    current().chooseManyStep(...args),
  chooseOrTypeStep: (...args: Parameters<ReturnType<typeof current>['chooseOrTypeStep']>) =>
    current().chooseOrTypeStep(...args),
  chooseOne: (...args: Parameters<ReturnType<typeof current>['chooseOne']>) => current().chooseOne(...args),
  chooseStep: (...args: Parameters<ReturnType<typeof current>['chooseStep']>) => current().chooseStep(...args),
  chooseStepWhileLoading: (...args: Parameters<ReturnType<typeof current>['chooseStepWhileLoading']>) =>
    current().chooseStepWhileLoading(...args),
  confirm: (message: string) => current().confirm(message),
  editRowsStep: (...args: Parameters<ReturnType<typeof current>['editRowsStep']>) => current().editRowsStep(...args),
  eraseLastAnswer: () => undefined,
  fitPageSize: () => 12,
  isPromptCancellation: () => false,
}));

vi.mock('../../../modules/config/config.service', () => ({
  ConfigService: class {
    public close() {}
    public setValue() {}
  },
}));

/** Lo que escribe el asistente al azar en las preguntas de texto de A, B y C (como `navigator.property.test.ts`). */
const ANSWERS: TextAnswers = [
  [/^Punto de venta/, fc.constant('3')],
  [/^Número de la/, fc.constant('14')],
  [/^Monto/, fc.constantFrom('1', '100', '1.000', '1.500,50', '60,50', '50.000', '12.000.000')],
  [/^Parte (exenta|no gravada)/, fc.constantFrom('', '0', '10', '300')],
  [
    /^(Fecha del comprobante|Servicio desde|Servicio hasta|Vencimiento del pago|Período desde|Período hasta)/,
    fc.constantFrom('18/11/2026', '15/11/2026', '01/11/2026', 'hoy'),
  ],
  [/^Fecha (de la|del) .+ \d{5}-\d{8}:/, fc.constant('10/11/2026')],
  [/^Cotización de/, fc.constantFrom('1.000', '1.420,50')],
  [/^CUIT del receptor/, fc.constantFrom('30-70996581-2', '20-20179706-4')],
  [/^DNI /, fc.constant('30.123.456')],
  [/^CUIL /, fc.constant('20-30123456-3')],
  [/^CUIT del consumidor/, fc.constant('20-20179706-4')],
  [/^CBU del emisor/, fc.constant('0170099220000067797370')],
  [/^Alias del CBU/, fc.constantFrom('', 'emisor.prueba.cbu')],
];

const FLOWS: ReadonlyArray<readonly [string, (session: InteractiveSession) => Promise<unknown>]> = [
  ['factura A, B, C y FCE', (session) => runInvoiceFlow(session)],
  ['recibo', (session) => runInvoiceFlow(session, true)],
  ['nota de crédito', (session) => runNoteFlow(session, 'credito')],
  ['Repetir', runRepeatFlow],
];

/** El aviso del cierre cuando la vista previa rechaza la entrada y vuelve a la ultima pregunta. */
const REJECTED = /No se emitió nada\. Volvemos a la última pregunta/;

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
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('el asistente al azar con "No, editar datos" (TUI-29 PR 2b, criterio 15)', () => {
  // Tests primero (TUI-29): pasa a it() al implementarlo.
  it.fails(
    'edita en los flujos de A, B y C y la vista previa nunca rechaza lo que aceptaron las preguntas',
    async () => {
      let edited = 0;

      await fc.assert(
        fc.asyncProperty(fc.gen(), fc.constantFrom(...FLOWS), async (g, [, run]) => {
          assistant = createRandomAssistant(g, {
            answers: ANSWERS,
            backPercent: 10,
            edits: { max: 2, percent: 25 },
            excludeChoices: /exportación/,
            maxPrompts: 90,
          });

          const printed: string[] = [];

          vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
            printed.push(String(chunk));

            return true;
          });

          const error = await run(createBillingSession()).then(
            () => undefined,
            (thrown: unknown) => thrown,
          );

          vi.mocked(process.stdout.write).mockRestore();

          if (error instanceof PromptLimitReached) {
            return;
          }

          const events = assistant.events;

          if (events.some((event) => /^¿Qué datos cambiamos/.test(event.message))) {
            edited += 1;
          }

          const context = `\n--- preguntas y respuestas ---\n${describeEvents(events)}`;

          expect(error, context).toBeUndefined();
          expect(stripAnsi(printed.join('')), context).not.toMatch(REJECTED);
        }),
        { endOnFailure: true, numRuns: 60, seed: 20261129 },
      );

      // Sin esto la propiedad pasaria sin editar nunca: hoy ningun flujo ofrece la opcion.
      expect(edited).toBeGreaterThan(0);
    },
  );
});
