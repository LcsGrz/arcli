import * as fc from 'fast-check';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { stripAnsi } from '../../../ui';
import { runExportFlow } from '../export.flow';
import { runExportNoteFlow } from '../export-note.flow';
import { runExportRepeatFlow } from '../export-repeat.flow';
import { runInvoiceFlow } from '../invoice.flow';
import { runNoteFlow } from '../note.flow';
import { runRepeatFlow } from '../repeat.flow';
import type { InteractiveSession } from '../session';

import { createRandomAssistant, describeEvents, PromptLimitReached, type TextAnswers } from './random-assistant';
import { withoutTerminal } from './screens';
import { createBillingSession, createExportGateway, NOW } from './screens.fixtures';

/*
 * TUI-29 PR 2b, criterio 15 (tests primero, minimo): el asistente al azar de `random-assistant.ts` elige "No, editar
 * datos" en "¿Emitimos?" (`edits`: 25 %, como mucho 2 veces por corrida) y en "¿Qué datos cambiamos?" marca un
 * subconjunto, a veces nada o Esc. Aca se fija que la accion se ejercita en los flujos de A, B y C (factura, recibo,
 * notas y Repetir) y que, editando, la vista previa nunca rechaza lo que aceptaron las preguntas (invariante 1 de
 * `navigator.property.test.ts`).
 *
 * Las invariantes 1, 2 y 5 de `navigator.property.test.ts` tambien corren editando (`FORWARD`), con `finalPath` que
 * entiende el paso de edicion: la 5 (la entrada lleva lo respondido en el camino final) es la que ve "emitir con datos
 * viejos". Las 3 y 4 no editan: cuentan con que Esc vuelve a la pregunta anterior.
 *
 * TUI-29 PR 3, criterio 12: lo mismo en la factura E, sus notas y Repetir E.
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

const exportGateway = createExportGateway();

vi.mock('../../../services/arca/arca-client.factory', () => ({
  ArcaClientFactory: class {
    public createExportGateway() {
      return exportGateway;
    }
  },
}));

// El selector guarda lo que trae de ARCA también en testing (LIBRO-1 PR 3b): en memoria, sin abrir SQLite en cada corrida.
vi.mock('../../../services/data', async (original) =>
  (await import('./local-first.fixture')).withLocalData(await original()),
);
vi.mock('../../../modules/config/config.service', () => ({
  ConfigService: class {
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
  [/^Pasaporte /, fc.constantFrom('123456', '12345678901')],
  [/^Nombre o razón social del receptor/, fc.constantFrom('', 'Hans Ficticio', "D'Angelo, Eva")],
  [/^CUIL /, fc.constant('20-30123456-3')],
  [/^CUIT del consumidor/, fc.constant('20-20179706-4')],
  [/^CBU del emisor/, fc.constant('0170099220000067797370')],
  [/^Alias del CBU/, fc.constantFrom('', 'emisor.prueba.cbu')],
];

type Flows = ReadonlyArray<readonly [string, (session: InteractiveSession) => Promise<unknown>]>;

const FLOWS: Flows = [
  ['factura A, B, C y FCE', (session) => runInvoiceFlow(session)],
  ['recibo', (session) => runInvoiceFlow(session, true)],
  ['nota de crédito', (session) => runNoteFlow(session, 'credito')],
  ['Repetir', runRepeatFlow],
];

/** Lo que escribe en las preguntas de texto de la E (como `navigator.property.test.ts`). */
const EXPORT_ANSWERS: TextAnswers = [
  [/^Punto de venta/, fc.constant('3')],
  [/^Número de la/, fc.constant('7')],
  [/^Fecha (del comprobante|de pago)/, fc.constantFrom('', '18/11/2026', 'hoy')],
  [/^Cotización de/, fc.constantFrom('1.000', '1.180', '1.420,50')],
  [/cliente del exterior/, fc.constantFrom('ACME LLC', "O'Brien & Peña")],
  [/^Domicilio/, fc.constant('123 Main St')],
  [/^País de destino/, fc.constantFrom('ESTADOS UNIDOS', 'BRASIL', '212')],
  [/^(ARCA no tiene un CUIT publicado|CUIT del país)/, fc.constantFrom('', '55000002126')],
  [/^ID impositivo/, fc.constantFrom('', '12-3456789')],
  [/^Descripción del ítem 1:/, fc.constantFrom('', 'Consultoría', 'Jugo de naranja')],
  [/^Descripción del ítem \d+ \(Enter para terminar\)/, fc.constantFrom('', '', '', 'Flete')],
  [/^Descripción del ítem \d+:/, fc.constantFrom('', 'Seguro')],
  [/^Cantidad:/, fc.constantFrom('', '1', '2', '0,5')],
  [/^(Importe|Precio unitario)( en [A-Z]{3})?:/, fc.constantFrom('1', '100', '1.500,50', '60,50')],
  [/^Descripción del incoterm/, fc.constantFrom('', 'FOB Buenos Aires')],
  [/^Forma de pago/, fc.constant('')],
  [/Actividad de WSFEX/, fc.constantFrom('', '620100')],
  [/^Permisos de embarque/, fc.constant('')],
  [/^Observaciones/, fc.constantFrom('', 'Texto de prueba')],
];

const EXPORT_FLOWS: Flows = [
  ['factura E', runExportFlow],
  ['nota de crédito E', (session) => runExportNoteFlow(session, 'credito')],
  ['nota de débito E', (session) => runExportNoteFlow(session, 'debito')],
  ['Repetir E', (session) => runExportRepeatFlow(session, 3)],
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

/**
 * Corre la propiedad con el asistente al azar editando en `flows`: ni errores ni vistas previas que rechacen lo que
 * aceptaron las preguntas. Devuelve cuantas corridas abrieron "¿Qué datos cambiamos?".
 */
async function editingAtRandom(
  flows: Flows,
  answers: TextAnswers,
  options: { readonly excludeChoices?: RegExp; readonly seed: number },
): Promise<number> {
  let edited = 0;

  await fc.assert(
    fc.property(fc.gen(), fc.constantFrom(...flows), async (g, [, run]) => {
      assistant = createRandomAssistant(g, {
        answers,
        backPercent: 10,
        edits: { max: 2, percent: 25 },
        excludeChoices: options.excludeChoices,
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
    { endOnFailure: true, numRuns: 60, seed: options.seed },
  );

  return edited;
}

describe('el asistente al azar con "No, editar datos" (TUI-29 PR 2b, criterio 15)', () => {
  it('edita en los flujos de A, B y C y la vista previa nunca rechaza lo que aceptaron las preguntas', async () => {
    // Sin esto la propiedad pasaria sin editar nunca.
    expect(await editingAtRandom(FLOWS, ANSWERS, { excludeChoices: /exportación/, seed: 20261129 })).toBeGreaterThan(0);
  });

  it('PR 3, criterio 12: edita en la factura E, sus notas y Repetir E, y la vista previa nunca rechaza lo que aceptaron las preguntas', async () => {
    expect(await editingAtRandom(EXPORT_FLOWS, EXPORT_ANSWERS, { seed: 20261130 })).toBeGreaterThan(0);
  });
});
