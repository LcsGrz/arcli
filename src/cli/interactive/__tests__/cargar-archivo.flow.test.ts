import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { BillingPreviewItem } from '../../../modules/billing/billing.preview';
import { BACK } from '../../../modules/interactive/wizard';
import type { InvoicePdfData } from '../../../modules/pdf/pdf.types';
import { readJsonFile } from '../../../services/files/read-json-file';
import { pdfRenderer } from '../../../services/pdf/pdf-renderer';
import { escapedLikeMacTerminal } from '../../../testing/dropped-paths';
import { type BatchOutcome, batchOutcomeMark, stripAnsi } from '../../../ui';
import { approveWsfe, CLIENT_CUIT, CLOCK_ASSISTANT_CONFIG, rejectWsfe, sdk } from '../../__tests__/clock.fixture';
import { CANCELLED_NOTICE, NOTHING_EMITTED_NOTICE } from '../../emission-texts';
import type { ReviewBatchOptions, ReviewBatchResultOptions } from '../batch-review';
import { runInteractiveMode } from '../interactive-mode';

import {
  DO_NOT_EMIT,
  EMIT,
  EMIT_WITH_PDF,
  invoiceFlow,
  NO_OPTIONALS,
  type OnePathRun,
  runAssistant,
  runCommand,
  useOnePathFixture,
} from './one-path.fixture';
import { ctrlC, type Steps } from './one-path.prompts';
import { editing, TAB } from './script';

/*
 * Tests primero de "Cargar un archivo" en el asistente: el lote navegable de `--cargar` (la vista del lote, un
 * comprobante por vez, sacar los que no se emiten) también en el asistente, que además deja editar uno.
 *
 * Corre el asistente de verdad (`runInteractiveMode`), con la config aislada, el SDK de ARCA falso y las preguntas
 * reemplazadas por un guion en orden (las de "un solo camino": `one-path.fixture`). La vista del lote
 * (`reviewBatch` y `reviewBatchResult` de `batch-review`, las mismas del comando) se reemplaza por respuestas
 * guionadas: sus teclas se prueban con la vista de verdad en `batch-review-prompt.edit.test.ts`, y el campo de la ruta,
 * en `path-input.test.ts`.
 *
 * Lo que no estaba decidido va como "Propuesta:" en el test que lo fija:
 * - Propuesta: "Cargar un archivo" va en el menú principal, después de "Emitir nota de débito" (cierra las opciones que
 *   emiten) y antes de "Consultas"; Ctrl+C ahí dice que no se emitió nada, como en las otras que emiten.
 * - Propuesta: primero el comprobante ("¿Qué comprobante …?", como "Emitir factura": el JSON no lo trae, igual que
 *   `arcli fc --cargar` lo toma del comando) y después el archivo (una pregunta que dice "archivo").
 * - Propuesta: la vista del lote del asistente es `reviewBatch` con `editable: true`. Editar (una tecla de la vista)
 *   la cierra con `{ edit: <lugar en el archivo>, kept: <los marcados> }`; el asistente pregunta "¿Qué datos
 *   cambiamos?" (la misma lista de "No, editar datos"), vuelve a validar solo ese y abre la vista de nuevo con
 *   `kept` (los mismos marcados) y `current` (parada en el editado).
 * - Propuesta: Esc en la vista sale como en el comando: "No se emitió nada." y vuelve al menú.
 * - Propuesta: "Esto equivale a:" muestra `arcli <tipo> --cargar <ruta> --testing` si se emite el archivo tal cual; si
 *   se editó uno, el archivo ya no dice lo mismo y no lo muestra.
 *
 * El campo de la ruta se reconoce por "archivo" en la pregunta. Puede ser `askTextStep` o una pregunta nueva
 * (Propuesta: `askPathStep` en `prompts`); si valida al escribir, el error se ve debajo del campo y se vuelve a
 * escribir, como en el de verdad: el guion lo simula y junta esos errores (`inlineErrors`).
 */

const reviewBatch = vi.hoisted(() => vi.fn<(options: ReviewBatchOptions) => Promise<unknown>>());
const reviewBatchResult = vi.hoisted(() => vi.fn<(options: ReviewBatchResultOptions) => Promise<void>>());
/** Lo que el campo de la ruta rechazó al escribir, y las opciones de cada menú principal que se mostró. */
const seen = vi.hoisted(() => ({
  /** Las teclas de cada "¿Emitimos?" (la c copia el comando equivalente). */
  emitKeys: [] as string[][],
  /** La salida con Tab que ofreció cada pregunta del monto total. */
  amountTabs: [] as Array<string | undefined>,
  /** Las filas de cada "¿Qué datos cambiamos?". */
  editRows: [] as string[][],
  inlineErrors: [] as string[],
  menus: [] as string[][],
  /** Las listas del menú de comprobantes: la pregunta, sus opciones y cuál arrancó marcada. */
  kindLists: [] as Array<{
    defaultName: string | undefined;
    keywords?: Array<string | undefined>;
    message: string;
    names: string[];
  }>,
}));

vi.mock('@arcasdk/core', async (original) =>
  (await import('../../__tests__/clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));
vi.mock('../../../modules/parameters/health', () => ({ checkArcaHealth: vi.fn(async () => 'funcionando') }));
vi.mock('../../../modules/update-check/update-check.service', () => ({ checkForUpdate: vi.fn(async () => null) }));
vi.mock('../batch-review', () => ({ reviewBatch, reviewBatchResult }));
vi.mock('../prompts', async (original) => {
  const actual = await original<typeof import('../prompts')>();
  const { BACK } = await import('../../../modules/interactive/wizard');
  const { scriptedPrompts } = await import('./one-path.prompts');
  const { resolveTypedPath } = await import('../path-input');
  const base = scriptedPrompts(actual);
  const isFileQuestion = (message: string) => /archivo/i.test(message);

  type TextOptions = Parameters<typeof actual.askTextStep>[1];

  // Como el campo de verdad: valida y devuelve la ruta absoluta, sin comillas ni escapes (`resolveTypedPath`), y lo
  // que `validate` rechaza se ve debajo y se vuelve a escribir (el siguiente del guion).
  const askPath = async (message: string, options: TextOptions = {}) => {
    for (;;) {
      const typed = await base.askTextStep(message, { ...options, validate: undefined });

      if (typed === BACK || typeof typed !== 'string') {
        return typed;
      }

      const answer = resolveTypedPath(typed);
      const valid = options.validate?.(answer) ?? true;

      if (valid === true) {
        return answer;
      }

      seen.inlineErrors.push(valid);
    }
  };

  return {
    ...base,
    askPathStep: askPath,
    askTextStep: (message: string, options?: TextOptions) => {
      if (/Monto total/.test(message)) {
        seen.amountTabs.push(options?.tab);
      }

      return isFileQuestion(message) ? askPath(message, options) : base.askTextStep(message, options);
    },
    chooseManyStep: (...args: Parameters<typeof actual.chooseManyStep>) => {
      seen.editRows.push(args[1].flatMap((choice) => ('name' in choice ? [String(choice.name)] : [])));

      return base.chooseManyStep(...args);
    },
    chooseStep: (...args: Parameters<typeof actual.chooseStep>) => {
      if (/Qué comprobante querés emitir|^¿Qué (factura|recibo|nota)/.test(args[0])) {
        const named = args[1].flatMap((choice) =>
          'value' in choice && typeof choice.name === 'string' ? [choice] : [],
        );

        seen.kindLists.push({
          defaultName: named.find((choice) => choice.value === args[2])?.name,
          keywords: named.map((choice) => (choice as { keywords?: string }).keywords),
          message: args[0],
          names: named.map((choice) => choice.name),
        });
      }

      return base.chooseStep(...args);
    },
    chooseOne: (...args: Parameters<typeof actual.chooseOne>) => {
      if (/Emitimos/.test(args[0])) {
        seen.emitKeys.push((args[3]?.keys ?? []).map(({ key }) => key));
      }

      if (/Qué querés hacer/.test(args[0])) {
        seen.menus.push(
          args[1].flatMap((choice) => ('value' in choice && typeof choice.name === 'string' ? [choice.name] : [])),
        );
      }

      return base.chooseOne(...args);
    },
  } as typeof actual;
});

const profile = useOnePathFixture();

const MENU = /Qué querés hacer/;
const OPEN = [MENU, 'Cargar un archivo'] as const;
/** El menú de los comprobantes va en dos pasos: la familia y, adentro, el comprobante. */
const FAMILIA_FACTURAS = [/Qué comprobante querés emitir/, 'Facturas'] as const;
const FACTURA = [/Qué factura/, 'Factura C'] as const;
const FACTURA_C_STEPS = [FAMILIA_FACTURAS, FACTURA] as const;
const FILE = /archivo/i;
const EXIT = [MENU, 'Salir'] as const;
const WHAT_TO_EDIT = /^¿Qué datos cambiamos\?/;

const example = (file: string) => fileURLToPath(new URL(`../../../../ejemplos/${file}`, import.meta.url));

let folder = '';

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'arcli-cargar-'));
  seen.amountTabs = [];
  seen.editRows = [];
  seen.inlineErrors = [];
  seen.menus = [];
  seen.kindLists = [];
  seen.emitKeys = [];
  reviewBatch.mockReset();
  reviewBatchResult.mockReset();
  reviewBatchResult.mockResolvedValue(undefined);
});

afterEach(() => {
  rmSync(folder, { force: true, recursive: true });
});

/** Una copia de un archivo de `ejemplos/` en la carpeta del test (sin espacios, salvo que `subfolder` los tenga). */
function copyOf(file: string, subfolder = ''): string {
  const target = join(folder, subfolder);

  mkdirSync(target, { recursive: true });
  copyFileSync(example(file), join(target, file));

  return join(target, file);
}

function writeJson(name: string, content: string): string {
  const path = join(folder, name);

  writeFileSync(path, content);

  return path;
}

/** Sin color, sin bordes de los recuadros y sin espacios: un texto se encuentra aunque el recuadro lo parta. */
const compact = (text: string) => stripAnsi(text).replace(/[│┃║╏╎┊▎─━╭╮╰╯┌┐└┘\s]+/g, '');

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** El asistente desde el menú, con el guion. */
function assistant(steps: Steps, onAsk?: (message: string) => void): Promise<OnePathRun> {
  return runAssistant(() => runInteractiveMode({}), { onAsk, steps });
}

/** Termina sin errores y con todo el guion preguntado. */
function expectRan(run: OnePathRun, steps: Steps): void {
  expect(run.error, `el asistente cortó con un error; se preguntó: ${run.asked.join(' | ')}`).toBeUndefined();
  expect(run.asked).toHaveLength(steps.length);
}

/** Lo que recibió ARCA para emitir: el total de cada uno. */
const amounts = (run: OnePathRun) => run.requests.map((request) => (request as { ImpTotal: number }).ImpTotal);

const optionsOf = (call: number) => reviewBatch.mock.calls[call]?.[0] as ReviewBatchOptions & Record<string, unknown>;
const itemsOf = (call: number): readonly BillingPreviewItem[] => optionsOf(call)?.items ?? [];

/** Todo lo que se vio: stdout, stderr y lo que el campo mostró debajo al rechazar. */
const shown = (run: OnePathRun) =>
  compact([...run.before, ...run.after, profile.stderr, ...seen.inlineErrors].join('\n'));

describe('Cargar un archivo: la opción del menú', () => {
  // Propuesta: después de "Emitir nota de débito" y antes de "Consultas".
  it('el menú principal la muestra con las opciones que emiten, después de "Emitir nota de débito"', async () => {
    const steps: Steps = [EXIT];
    const run = await assistant(steps);

    expectRan(run, steps);

    const names = (seen.menus[0] ?? []).map((name) => stripAnsi(name));
    const position = names.findIndex((name) => name.includes('Cargar un archivo'));

    expect(position, `opciones del menú: ${names.join(' | ')}`).toBeGreaterThan(-1);
    expect(names[position - 1]).toContain('Emitir nota de débito');
    expect(names[position + 1]).toContain('Consultas');
  });

  it('Ctrl+C al elegir el archivo dice que no se emitió nada, como las otras opciones que emiten', async () => {
    // La pregunta del archivo se corta antes de responderla: no usa una línea del guion.
    const steps: Steps = [OPEN, ...FACTURA_C_STEPS, EXIT];
    let cut = false;
    const run = await assistant(steps, (message) => {
      if (!cut && FILE.test(message)) {
        cut = true;
        throw ctrlC();
      }
    });

    expectRan(run, steps);
    expect(cut).toBe(true);
    expect(compact(run.after.join('\n'))).toContain(compact(CANCELLED_NOTICE));
    expect(sdk.wsfe.createVoucher).not.toHaveBeenCalled();
  });
});

describe('Cargar un archivo: un lote', () => {
  it('abre la vista del lote con cada comprobante del archivo, en orden, y su vista previa', async () => {
    reviewBatch.mockResolvedValue(false);

    const steps: Steps = [OPEN, ...FACTURA_C_STEPS, [FILE, copyOf('lote-facturas.json')], EXIT];
    const run = await assistant(steps);

    expectRan(run, steps);
    expect(reviewBatch).toHaveBeenCalledTimes(1);
    expect(optionsOf(0).environment).toBe('testing');
    expect(itemsOf(0).map(({ index }) => index)).toEqual([1, 2, 3]);
    expect(itemsOf(0).map(({ input }) => [input.shortcut, input.totalAmount])).toEqual([
      ['fc', 1000],
      ['fc', 2500],
      ['fc', 8000],
    ]);
    expect(itemsOf(0).every(({ preview }) => preview !== undefined)).toBe(true);
    // Propuesta: la del asistente deja editar; la del comando, no.
    expect(optionsOf(0).editable).toBe(true);
  });

  it('emite solo los que quedaron marcados, después de "¿Emitimos?"', async () => {
    reviewBatch.mockResolvedValue([1, 3]);

    const steps: Steps = [OPEN, ...FACTURA_C_STEPS, [FILE, copyOf('lote-facturas.json')], EMIT, EXIT];
    const run = await assistant(steps);

    expectRan(run, steps);
    expect(run.asked).toContainEqual(expect.stringContaining('¿Emitimos los 2 comprobantes en testing?'));
    expect(amounts(run)).toEqual([1000, 8000]);
  });

  it('no emite nada hasta confirmar: con "No, dejar sin emitir", ARCA no recibe ninguno', async () => {
    reviewBatch.mockResolvedValue([1, 2, 3]);

    let emittedBeforeConfirming = -1;
    const steps: Steps = [OPEN, ...FACTURA_C_STEPS, [FILE, copyOf('lote-facturas.json')], DO_NOT_EMIT, EXIT];
    const run = await assistant(steps, (message) => {
      if (/Emitimos/.test(message)) {
        emittedBeforeConfirming = sdk.wsfe.createVoucher.mock.calls.length;
      }
    });

    expectRan(run, steps);
    expect(emittedBeforeConfirming).toBe(0);
    expect(sdk.wsfe.createVoucher).not.toHaveBeenCalled();
  });

  // Propuesta: Esc en la vista sale como en el comando ("esc salir") y vuelve al menú.
  it('Esc en la vista no pregunta "¿Emitimos?", dice que no se emitió nada y vuelve al menú', async () => {
    reviewBatch.mockResolvedValue(false);

    const steps: Steps = [OPEN, ...FACTURA_C_STEPS, [FILE, copyOf('lote-facturas.json')], EXIT];
    const run = await assistant(steps);

    expectRan(run, steps);
    expect(run.asked.some((message) => /Emitimos/.test(message))).toBe(false);
    // Sin "¿Emitimos?", todo lo escrito queda en `run.after` (decisión del 11/12).
    expect(compact(run.after.join('\n'))).toContain(compact(NOTHING_EMITTED_NOTICE));
    expect(sdk.wsfe.createVoucher).not.toHaveBeenCalled();
  });

  it('el resultado del lote: el resumen con el ícono de cada estado y la vista del resultado', async () => {
    reviewBatch.mockResolvedValue([1, 2]);
    // El #1 sale bien y ARCA rechaza el #2; el #3 se sacó en la vista.
    sdk.wsfe.createVoucher.mockImplementationOnce(approveWsfe).mockImplementationOnce(rejectWsfe);

    const steps: Steps = [OPEN, ...FACTURA_C_STEPS, [FILE, copyOf('lote-facturas.json')], EMIT, EXIT];
    const run = await assistant(steps);
    const after = compact(run.after.join('\n'));
    const line = (outcome: BatchOutcome, text: string) => compact(`${batchOutcomeMark(outcome)} ${text}`);

    expectRan(run, steps);
    expect(amounts(run)).toEqual([1000, 2500]);
    // El mismo resumen que `arcli fc --cargar` (formatBatchResultSummary).
    // El título de la ficha va en mayúsculas, como en `arcli fc --cargar`.
    expect(after).toContain(compact('RESULTADO DEL LOTE'));
    expect(after).toContain(line('ok', '1 de 2 salieron bien.'));
    expect(after).toContain(line('problem', '1 tuvo problemas: #2.'));
    expect(after).toContain(line('excluded', '1 se sacó del lote: #3.'));
    // Y se recorre con la misma vista, que marca cómo salió cada uno.
    expect(reviewBatchResult).toHaveBeenCalledTimes(1);
    expect(reviewBatchResult.mock.lastCall?.[0].items).toEqual([
      expect.objectContaining({ index: 1, problem: false }),
      expect.objectContaining({ index: 2, problem: true }),
    ]);
  });

  // El comando que emite el mismo archivo, si se emiten todos tal cual. Con `--emitir`, como el de un comprobante
  // suelto: sin él, el comando con `emitirPorDefecto` o `"emitir": true` no haría lo mismo (decisión del 11/12).
  it('antes de "¿Emitimos?" muestra el comando equivalente, `arcli fc --cargar <ruta> --testing --emitir`', async () => {
    reviewBatch.mockResolvedValue([1, 2, 3]);

    const path = copyOf('lote-facturas.json');
    const steps: Steps = [OPEN, ...FACTURA_C_STEPS, [FILE, path], DO_NOT_EMIT, EXIT];
    const run = await assistant(steps);

    expectRan(run, steps);
    expect(compact(run.before.join('\n'))).toMatch(
      new RegExp(`arclifc--cargar['"]?${escapeRegExp(compact(path))}['"]?--testing--emitir`),
    );
  });

  it('el comando equivalente, pegado, emite los mismos comprobantes que el asistente', async () => {
    reviewBatch.mockResolvedValue([1, 2, 3]);

    const path = copyOf('lote-facturas.json');
    const steps: Steps = [OPEN, ...FACTURA_C_STEPS, [FILE, path], EMIT, EXIT];
    const run = await assistant(steps);

    expectRan(run, steps);
    expect(compact(run.before.join('\n'))).toContain('--testing--emitir');

    const command = await runCommand(['fc', '--cargar', path, '--testing', '--emitir'], { steps: [] });

    expect(command.error).toBeUndefined();
    expect(amounts(command)).toEqual(amounts(run));
  });

  it('con el comando arriba, "¿Emitimos?" lo copia con la tecla c; sin comando, no la ofrece', async () => {
    reviewBatch.mockResolvedValueOnce([1, 2, 3]).mockResolvedValueOnce([1, 3]);

    const path = copyOf('lote-facturas.json');
    const steps: Steps = [
      OPEN,
      ...FACTURA_C_STEPS,
      [FILE, path],
      DO_NOT_EMIT,
      OPEN,
      ...FACTURA_C_STEPS,
      [FILE, path],
      DO_NOT_EMIT,
      EXIT,
    ];
    const run = await assistant(steps);

    expectRan(run, steps);
    expect(seen.emitKeys).toEqual([['c'], []]);
  });

  it('con uno sacado no muestra comando equivalente: `--cargar` emitiría también el sacado', async () => {
    reviewBatch.mockResolvedValue([1, 3]);

    const steps: Steps = [OPEN, ...FACTURA_C_STEPS, [FILE, copyOf('lote-facturas.json')], DO_NOT_EMIT, EXIT];
    const run = await assistant(steps);

    expectRan(run, steps);
    expect(compact(run.before.join('\n'))).not.toContain('--cargar');
  });

  it('el banner de testing va una sola vez: la vista que vuelve de editar no lo repite', async () => {
    reviewBatch.mockResolvedValueOnce({ edit: 2, kept: [1, 2, 3] }).mockResolvedValueOnce(false);

    const steps: Steps = [
      OPEN,
      ...FACTURA_C_STEPS,
      [FILE, copyOf('lote-facturas.json')],
      [WHAT_TO_EDIT, ['Monto total']],
      [/Monto total/, '2600'],
      EXIT,
    ];
    const run = await assistant(steps);

    expectRan(run, steps);
    expect(optionsOf(0).banner).not.toBe(false);
    expect(optionsOf(1).banner).toBe(false);
  });

  it('con `emitirPorDefecto` en la config, igual pregunta "¿Emitimos?" antes de emitir', async () => {
    profile.writeConfig(
      profile.configWith(profile.healthy, {
        ...CLOCK_ASSISTANT_CONFIG,
        output: { brutoPorDefecto: false, emitirPorDefecto: true, jsonPorDefecto: false },
      }),
    );
    reviewBatch.mockResolvedValue([1, 2, 3]);

    const steps: Steps = [OPEN, ...FACTURA_C_STEPS, [FILE, copyOf('lote-facturas.json')], DO_NOT_EMIT, EXIT];
    const run = await assistant(steps);

    expectRan(run, steps);
    expect(run.asked).toContainEqual(expect.stringContaining('¿Emitimos los 3 comprobantes en testing?'));
    expect(sdk.wsfe.createVoucher).not.toHaveBeenCalled();
  });
});

describe('Cargar un archivo: editar uno del lote', () => {
  it('el aviso del tope del monotributo sale una vez, con la suma de todos, también después de editar', async () => {
    profile.writeConfig(
      profile.configWith(profile.healthy, {
        ...CLOCK_ASSISTANT_CONFIG,
        entornoPorDefecto: 'produccion',
        monotributo: { tope: 5000 },
      }),
    );
    // Los tres suman 11.500; con el #2 en 2.600, 11.600.
    reviewBatch.mockResolvedValueOnce({ edit: 2, kept: [1, 2, 3] }).mockResolvedValueOnce(false);

    const steps: Steps = [
      OPEN,
      ...FACTURA_C_STEPS,
      [FILE, copyOf('lote-facturas.json')],
      [WHAT_TO_EDIT, ['Monto total']],
      [/Monto total/, '2600'],
      EXIT,
    ];

    expectRan(await assistant(steps), steps);

    const limits = (call: number) =>
      itemsOf(call).map(({ warnings }) => warnings.filter((warning) => warning.includes('Pasa el tope')));

    expect(limits(0)).toEqual([[expect.stringMatching(/los 3 de este lote, \$\s11\.500\./)], [], []]);
    expect(limits(1)).toEqual([[expect.stringMatching(/los 3 de este lote, \$\s11\.600\./)], [], []]);
    expect(itemsOf(1)[0]?.preview.warnings).toEqual(itemsOf(1)[0]?.warnings);
  });

  it('edita el #2: vuelve a validar solo ese y abre la vista de nuevo, parada en él', async () => {
    // Se sacó el #3 y después se eligió editar el #2.
    reviewBatch.mockResolvedValueOnce({ edit: 2, kept: [1, 2] }).mockResolvedValueOnce([1, 2]);

    const steps: Steps = [
      OPEN,
      ...FACTURA_C_STEPS,
      [FILE, copyOf('lote-facturas.json')],
      [WHAT_TO_EDIT, ['Monto total']],
      [/Monto total/, '2600'],
      EMIT,
      EXIT,
    ];
    const run = await assistant(steps);

    expectRan(run, steps);
    expect(reviewBatch).toHaveBeenCalledTimes(2);

    const [before, after] = [itemsOf(0), itemsOf(1)];

    // El editado, con su vista previa nueva; los otros, como estaban.
    expect(after.map(({ index }) => index)).toEqual([1, 2, 3]);
    expect(after[1]?.input.totalAmount).toBe(2600);
    expect(JSON.stringify(after[1]?.preview)).toContain('2600');
    expect(after[0]).toStrictEqual(before[0]);
    expect(after[2]).toStrictEqual(before[2]);
    // Propuesta: la vista vuelve con los mismos marcados y parada en el editado.
    expect(optionsOf(1).kept).toEqual([1, 2]);
    expect(optionsOf(1).current).toBe(2);
    expect(amounts(run)).toEqual([1000, 2600]);
  });

  // Propuesta: editado, el archivo ya no dice lo mismo que lo que se emite.
  it('con uno editado no muestra `--cargar <ruta>` como comando equivalente', async () => {
    reviewBatch.mockResolvedValueOnce({ edit: 2, kept: [1, 2, 3] }).mockResolvedValueOnce([1, 2, 3]);

    const steps: Steps = [
      OPEN,
      ...FACTURA_C_STEPS,
      [FILE, copyOf('lote-facturas.json')],
      [WHAT_TO_EDIT, ['Monto total']],
      [/Monto total/, '2600'],
      DO_NOT_EMIT,
      EXIT,
    ];
    const run = await assistant(steps);

    expectRan(run, steps);
    expect(reviewBatch).toHaveBeenCalledTimes(2);
    expect(compact(run.before.join('\n'))).not.toContain('--cargar');
  });
});

describe('Cargar un archivo: un solo comprobante', () => {
  it('un objeto (no un array) muestra su vista previa sin paginador y emite al confirmar', async () => {
    const path = writeJson(
      'factura.json',
      JSON.stringify({
        concepto: 'servicios',
        ivaReceptor: 'consumidor-final',
        montoTotal: 1500,
        tipoDocumento: 'consumidor-final',
      }),
    );
    const steps: Steps = [OPEN, ...FACTURA_C_STEPS, [FILE, path], EMIT, EXIT];
    const run = await assistant(steps);
    const before = compact(run.before.join('\n'));

    expectRan(run, steps);
    expect(reviewBatch).not.toHaveBeenCalled();
    expect(before).toContain(compact('FACTURA C'));
    expect(before).not.toMatch(/·\d+DE\d+/i);
    expect(amounts(run)).toEqual([1500]);
  });

  it('"No, editar datos" cambia el monto, lo vuelve a validar y ya no muestra `--cargar`', async () => {
    const path = writeJson(
      'factura.json',
      JSON.stringify({ concepto: 'servicios', ivaReceptor: 'consumidor-final', montoTotal: 1500 }),
    );
    const steps: Steps = [
      OPEN,
      ...FACTURA_C_STEPS,
      [FILE, path],
      [/Emitimos/, 'No, editar datos'],
      [WHAT_TO_EDIT, ['Monto total']],
      [/Monto total/, '1800'],
      EMIT,
      EXIT,
    ];
    const run = await assistant(steps);
    const written = compact([...run.before, ...run.after].join('\n'));

    expectRan(run, steps);
    // Solo antes de editar: con el monto cambiado, el archivo ya no dice lo mismo.
    expect(written.match(/--cargar/g)).toHaveLength(1);
    expect(amounts(run)).toEqual([1800]);
  });

  it('una B con pasaporte sin nombre avisa, y el nombre se carga con "No, editar datos"', async () => {
    const path = writeJson(
      'factura.json',
      JSON.stringify({
        concepto: 'servicios',
        ivaReceptor: 'consumidor-final',
        montoTotal: 1500,
        numeroDocumento: 123456,
        tipoDocumento: 'pasaporte',
      }),
    );
    const steps: Steps = [
      OPEN,
      [/Qué comprobante querés emitir/, 'Facturas'],
      [/Qué factura/, 'Factura B'],
      [FILE, path],
      [/Emitimos/, 'No, editar datos'],
      [WHAT_TO_EDIT, ['Nombre del receptor']],
      [/^Nombre o razón social del receptor/, 'Hans Ficticio'],
      EMIT,
      EXIT,
    ];
    const run = await assistant(steps);
    const written = compact([...run.before, ...run.after].join('\n'));

    expectRan(run, steps);
    expect(written.match(/armarelLibroIVA/g)).toHaveLength(1);
    expect(written).not.toContain('--receptor-nombre');
    expect(written).toContain('HansFicticio');
  });

  it('con ítems, editar el monto abre el editor de ítems y el total es su suma', async () => {
    const path = writeJson(
      'factura.json',
      JSON.stringify({
        concepto: 'servicios',
        items: [{ cantidad: 2, descripcion: 'Remera', precioUnitario: 750 }],
        ivaReceptor: 'consumidor-final',
      }),
    );
    const steps: Steps = [
      OPEN,
      ...FACTURA_C_STEPS,
      [FILE, path],
      [/Emitimos/, 'No, editar datos'],
      [WHAT_TO_EDIT, ['Monto total']],
      [/Ítems de la factura C \(1\)/, editing({ edit: ['Remera'] })],
      [/Descripción del ítem 1/, 'Remera'],
      [/Cantidad/, '3'],
      [/^Unidad:/, ''],
      [/Importe|Precio unitario/, '750'],
      [/Importe total de la factura C: \$ 2\.250/, 'Confirmar'],
      EMIT,
      EXIT,
    ];
    const run = await assistant(steps);

    expectRan(run, steps);
    expect(seen.editRows.join()).toContain('Monto total');
    expect(amounts(run)).toEqual([2250]);
  });
});

describe('Cargar un archivo: el monto y los ítems', () => {
  it.each([
    ['sin importe exento, ofrece cargar ítems con Tab', {}, 'cargar ítems (cantidad y precio)'],
    ['con importe exento, no: con ítems va todo gravado', { importeExento: 100 }, undefined],
  ])('%s', async (_name, extra, tab) => {
    const path = writeJson(
      'factura.json',
      JSON.stringify({
        concepto: 'productos',
        ivaReceptor: 'responsable-inscripto',
        montoTotal: 1500,
        numeroDocumento: 30_709_965_812,
        tipoDocumento: 'cuit',
        ...extra,
      }),
    );
    const steps: Steps = [
      OPEN,
      FAMILIA_FACTURAS,
      [/Qué factura/, 'Factura A'],
      [FILE, path],
      [/Emitimos/, 'No, editar datos'],
      [WHAT_TO_EDIT, ['Monto total']],
      [/Monto total/, '1500'],
      DO_NOT_EMIT,
      EXIT,
    ];
    const run = await assistant(steps);

    expectRan(run, steps);
    expect(seen.amountTabs).toEqual([tab]);
  });

  it('en un lote, editar el que trae ítems cambia sus ítems y solo ese', async () => {
    reviewBatch.mockResolvedValueOnce({ edit: 1, kept: [1, 2] }).mockResolvedValueOnce([1, 2]);

    const base = { concepto: 'servicios', ivaReceptor: 'consumidor-final' };
    const items = [{ cantidad: 2, descripcion: 'Remera', precioUnitario: 750 }];
    const path = writeJson(
      'lote.json',
      JSON.stringify([
        { ...base, items },
        { ...base, montoTotal: 1000 },
      ]),
    );
    const steps: Steps = [
      OPEN,
      ...FACTURA_C_STEPS,
      [FILE, path],
      [WHAT_TO_EDIT, ['Monto total']],
      [/Ítems de la factura C \(1\)/, editing({ edit: ['Remera'] })],
      [/Descripción del ítem 1/, 'Remera'],
      [/Cantidad/, '3'],
      [/^Unidad:/, ''],
      [/Precio unitario/, '750'],
      [/Importe total de la factura C: \$ 2\.250/, 'Confirmar'],
      EMIT,
      EXIT,
    ];
    const run = await assistant(steps);

    expectRan(run, steps);
    expect(amounts(run)).toEqual([2250, 1000]);
  });

  it('los ítems cargados en el asistente son los renglones del PDF', async () => {
    const render = vi.spyOn(pdfRenderer, 'render');

    // Con los datos del emisor en la config, el PDF no los pregunta.
    profile.writeConfig(
      profile.configWith(profile.healthy, {
        ...CLOCK_ASSISTANT_CONFIG,
        emisor: { domicilio: 'Calle 123', inicioActividades: '20200301', razonSocial: 'Empresa de Prueba SA' },
        pdfCarpeta: folder,
      }),
    );
    const steps: Steps = [
      [/comprobante/, 'Factura C'],
      [/A quién/, 'Consumidor final'],
      [/Qué estás facturando/, 'Productos'],
      [/Monto total/, TAB],
      [/Descripción del ítem 1:/, 'Remera'],
      [/Cantidad/, '2'],
      [/^Unidad:/, ''],
      [/Precio unitario/, '150'],
      [/Descripción del ítem 2/, 'Envío'],
      [/Cantidad/, '1'],
      [/^Unidad:/, ''],
      [/Importe/, '100'],
      [/Descripción del ítem 3/, ''],
      [/Importe total de/, 'Confirmar'],
      NO_OPTIONALS,
      EMIT_WITH_PDF,
      [/Nombre o razón social/, ''],
      [/Domicilio del receptor/, ''],
      [/Condición de venta/, 'Omitir'],
    ];
    const run = await runAssistant(invoiceFlow, { steps });

    expect(run.error).toBeUndefined();
    expect(amounts(run)).toEqual([400]);
    expect((render.mock.calls.at(-1)?.[0] as InvoicePdfData).items).toMatchObject([
      { cantidad: 2, descripcion: 'Remera', precioUnitario: 150, subtotal: 300 },
      { cantidad: 1, descripcion: 'Envío', precioUnitario: 100, subtotal: 100 },
    ]);
  });
});

describe('Cargar un archivo: un solo comprobante, con lo que pide el archivo', () => {
  it('un array de uno se emite como lote de uno ("1 de 1"), como `--cargar`', async () => {
    const path = writeJson(
      'uno.json',
      JSON.stringify([{ concepto: 'servicios', ivaReceptor: 'consumidor-final', montoTotal: 1500 }]),
    );
    const steps: Steps = [OPEN, ...FACTURA_C_STEPS, [FILE, path], EMIT, EXIT];
    const run = await assistant(steps);

    expectRan(run, steps);
    expect(reviewBatch).not.toHaveBeenCalled();
    expect(compact(run.after.join('\n'))).toMatch(/·1de1/i);
    expect(amounts(run)).toEqual([1500]);
  });

  it('`"guardarCliente": true` guarda el receptor en la base de clientes, como `--cargar`', async () => {
    const path = writeJson(
      'cliente.json',
      JSON.stringify({
        concepto: 'servicios',
        guardarCliente: true,
        ivaReceptor: 'responsable-inscripto',
        montoTotal: 1000,
        numeroDocumento: CLIENT_CUIT,
        tipoDocumento: 'cuit',
      }),
    );
    const steps: Steps = [OPEN, ...FACTURA_C_STEPS, [FILE, path], EMIT, EXIT];
    const run = await assistant(steps);

    expectRan(run, steps);
    expect(shown(run)).not.toContain(compact('No hay base de clientes'));

    const start = profile.stdout.length;
    const list = await runCommand(['clientes', '--json'], { steps: [] });
    const { clientes } = JSON.parse(stripAnsi(profile.stdout.slice(start))) as { clientes: unknown[] };

    expect(list.error).toBeUndefined();
    expect(clientes).toHaveLength(1);
    expect(JSON.stringify(clientes)).toContain(String(CLIENT_CUIT));
  });
});

describe('Cargar un archivo: los avisos del cliente', () => {
  it('"Ya es tu cliente" sale debajo del resultado, como en el comando', async () => {
    const path = writeJson(
      'cliente.json',
      JSON.stringify({
        concepto: 'servicios',
        guardarCliente: true,
        ivaReceptor: 'responsable-inscripto',
        montoTotal: 1000,
        numeroDocumento: CLIENT_CUIT,
        tipoDocumento: 'cuit',
      }),
    );
    const steps: Steps = [OPEN, ...FACTURA_C_STEPS, [FILE, path], EMIT, EXIT];

    // La primera lo guarda; la segunda avisa que ya es cliente.
    expectRan(await assistant(steps), steps);

    const run = await assistant(steps);
    // El aviso va a stderr y el recuadro a stdout: se comparan por el orden en que se escribieron.
    const orderOf = (stream: NodeJS.WriteStream, text: string) => {
      const { calls, invocationCallOrder } = vi.mocked(stream.write).mock;
      const index = calls.findLastIndex(([chunk]) => compact(String(chunk)).includes(compact(text)));

      return index === -1 ? -1 : (invocationCallOrder[index] ?? -1);
    };
    const notice = orderOf(process.stderr, 'Ya es tu cliente');

    expectRan(run, steps);
    expect(notice).toBeGreaterThan(-1);
    expect(notice).toBeGreaterThan(orderOf(process.stdout, 'APROBADO'));
  });
});

describe('Cargar un archivo: un archivo que no sirve', () => {
  // Sin permiso de lectura, el sistema no deja leer: el campo lo dice y no corta ARCLI. Como root se lee igual.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0).each([
    ['un archivo sin permiso de lectura', 'cerrado.json'],
    ['un archivo en una carpeta sin permiso', join('cerrada', 'factura.json')],
  ])('%s: lo dice debajo del campo y deja elegir otro', async (_case, name) => {
    const closed = join(folder, 'cerrada');
    const wrong = join(folder, name);

    mkdirSync(closed);
    writeFileSync(wrong, '{}');
    chmodSync(name.startsWith('cerrada') ? closed : wrong, 0o000);
    reviewBatch.mockResolvedValue(false);

    try {
      const steps: Steps = [OPEN, ...FACTURA_C_STEPS, [FILE, wrong], [FILE, copyOf('lote-facturas.json')], EXIT];
      const run = await assistant(steps);

      expectRan(run, steps);
      // El mismo texto que `--cargar`, en castellano y con la ruta abreviada.
      expect(seen.inlineErrors).toEqual([expect.stringMatching(/^No se pudo abrir .*: no tenés permiso\. /)]);
      expect(seen.inlineErrors.join('')).not.toContain('EACCES');
      expect(reviewBatch).toHaveBeenCalledTimes(1);
    } finally {
      // Para que `afterEach` pueda borrar la carpeta del test.
      chmodSync(closed, 0o700);
    }
  });

  it('una planilla CSV: con un error dice la fila y la columna, y corregida abre la vista del lote', async () => {
    const wrong = writeJson('mal.csv', 'Cliente;Monto\nconsumidor final;1000\nconsumidor final;mil');
    const right = writeJson(
      'bien.csv',
      'Cliente;Monto;Concepto;Notas\nconsumidor final;1000,50;servicios;a\nconsumidor final;2000;productos;b',
    );

    reviewBatch.mockResolvedValue([1, 2]);

    const steps: Steps = [OPEN, ...FACTURA_C_STEPS, [FILE, wrong], [FILE, right], EMIT, EXIT];
    const run = await assistant(steps);

    expectRan(run, steps);
    expect(shown(run)).toContain(compact('Fila 3: columna "Monto": "mil" no es válido'));
    expect(shown(run)).toContain(compact('La columna "Notas" no es de la planilla de ARCLI: no se usa.'));
    expect(amounts(run)).toEqual([1000.5, 2000]);
    expect(itemsOf(0)).toHaveLength(2);
    expect(optionsOf(0).rows).toEqual([2, 3]);
  });

  it('un lote con errores muestra los mismos errores que `--cargar`, no emite y deja elegir otro', async () => {
    const wrong = copyOf('lote-con-errores.json');
    // Lo que dice el comando con el mismo archivo: una línea por comprobante con errores (`#2: …`).
    const command = await runCommand(['fc', '--cargar', wrong], { steps: [] });
    const errorLines = String((command.error as Error | undefined)?.message ?? '')
      .split('\n')
      .filter((text) => text.startsWith('#'));

    expect(errorLines).toHaveLength(8);

    reviewBatch.mockResolvedValue(false);

    const steps: Steps = [OPEN, ...FACTURA_C_STEPS, [FILE, wrong], [FILE, copyOf('lote-facturas.json')], EXIT];
    const run = await assistant(steps);

    expectRan(run, steps);
    for (const text of errorLines) {
      expect(shown(run)).toContain(compact(text));
    }
    // El segundo archivo sí abre la vista.
    expect(itemsOf(0).map(({ index }) => index)).toEqual([1, 2, 3]);
    expect(sdk.wsfe.createVoucher).not.toHaveBeenCalled();
  });

  it.each([
    ['no existe', () => join(folder, 'no-existe.json')],
    ['no es un JSON', () => writeJson('roto.json', '{ "montoTotal": 1000,')],
  ])('un archivo que %s muestra el error de `--cargar` y deja elegir otro', async (_case, pathOf) => {
    const wrong = pathOf();
    const expected = (() => {
      try {
        readJsonFile(wrong);
      } catch (error) {
        return (error as Error).message;
      }

      return '';
    })();

    expect(expected).not.toBe('');

    reviewBatch.mockResolvedValue(false);

    const steps: Steps = [OPEN, ...FACTURA_C_STEPS, [FILE, wrong], [FILE, copyOf('lote-facturas.json')], EXIT];
    const run = await assistant(steps);

    expectRan(run, steps);
    expect(shown(run)).toContain(compact(expected));
    expect(reviewBatch).toHaveBeenCalledTimes(1);
  });
});

describe('Cargar un archivo: la ruta pegada o arrastrada', () => {
  it('entre comillas y con espacios, como la pegan VS Code y Windows', async () => {
    reviewBatch.mockResolvedValue(false);

    const path = copyOf('lote-facturas.json', 'Mis archivos');
    const steps: Steps = [OPEN, ...FACTURA_C_STEPS, [FILE, `'${path}'`], EXIT];
    const run = await assistant(steps);

    expectRan(run, steps);
    expect(itemsOf(0).map(({ index }) => index)).toEqual([1, 2, 3]);
  });

  // En Windows la barra invertida es el separador, no un escape (normalizeDroppedPath).
  it.skipIf(process.platform === 'win32')(
    'con los espacios escapados, como la arrastra la Terminal de macOS',
    async () => {
      reviewBatch.mockResolvedValue(false);

      const path = copyOf('lote-facturas.json', 'Mis archivos');
      const steps: Steps = [OPEN, ...FACTURA_C_STEPS, [FILE, `${escapedLikeMacTerminal(path)} `], EXIT];
      const run = await assistant(steps);

      expectRan(run, steps);
      expect(itemsOf(0).map(({ index }) => index)).toEqual([1, 2, 3]);
    },
  );
});

describe('Cargar un archivo: el menú de comprobantes en dos pasos', () => {
  const kindNames = (message: RegExp) =>
    (seen.kindLists.find((list) => message.test(list.message))?.names ?? []).map((name) => stripAnsi(name));

  it('primero pregunta la familia, y después solo las opciones de esa familia', async () => {
    const steps: Steps = [OPEN, [/Qué comprobante querés emitir/, BACK], EXIT];
    const run = await assistant(steps);

    expectRan(run, steps);
    expect(kindNames(/Qué comprobante querés emitir/)).toEqual([
      'Facturas',
      'Notas de crédito',
      'Notas de débito',
      'Recibos',
    ]);
  });

  it.each([
    ['Facturas', /Qué factura/, 6],
    ['Notas de crédito', /Qué nota de crédito/, 6],
    ['Notas de débito', /Qué nota de débito/, 6],
    ['Recibos', /Qué recibo/, 3],
  ])('%s: la segunda lista tiene solo lo suyo y no pasa de 7 opciones', async (family, question, count) => {
    const steps: Steps = [
      OPEN,
      [/Qué comprobante querés emitir/, family],
      [question, BACK],
      [/Qué comprobante/, BACK],
      EXIT,
    ];
    const run = await assistant(steps);

    expectRan(run, steps);

    const names = kindNames(question);

    expect(names).toHaveLength(count);
    expect(names.length).toBeLessThanOrEqual(7);
  });

  it('una nota se elige en su familia y llega a pedir el archivo', async () => {
    const steps: Steps = [
      OPEN,
      [/Qué comprobante querés emitir/, 'Notas de crédito'],
      [/Qué nota de crédito/, 'Nota de crédito B'],
      [FILE, BACK],
      [/Qué nota de crédito/, BACK],
      [/Qué comprobante/, BACK],
      EXIT,
    ];
    const run = await assistant(steps);

    expectRan(run, steps);
  });

  it('Esc en el archivo vuelve al comprobante, y Esc ahí a la familia, cada uno con lo elegido marcado', async () => {
    const steps: Steps = [
      OPEN,
      FAMILIA_FACTURAS,
      [/Qué factura/, 'Factura A'],
      [FILE, BACK],
      [/Qué factura/, BACK],
      [/Qué comprobante querés emitir/, BACK],
      EXIT,
    ];
    const run = await assistant(steps);

    expectRan(run, steps);

    const second = seen.kindLists.filter((list) => /Qué factura/.test(list.message));
    const first = seen.kindLists.filter((list) => /Qué comprobante querés emitir/.test(list.message));

    // La primera vez arranca en la C; al volver del archivo, en la A que se había elegido.
    expect(stripAnsi(second[0]?.defaultName ?? '')).toContain('Factura C');
    expect(second).toHaveLength(2);
    expect(stripAnsi(second[1]?.defaultName ?? '')).toBe('Factura A');
    expect(first).toHaveLength(2);
    expect(stripAnsi(first[1]?.defaultName ?? '')).toBe('Facturas');
  });

  it('cambiar de familia y volver: la lista de las notas arranca en la C, y volver a las facturas marca la FCE B elegida', async () => {
    const steps: Steps = [
      OPEN,
      FAMILIA_FACTURAS,
      [/Qué factura/, 'Factura de crédito electrónica B'],
      [FILE, BACK],
      [/Qué factura/, BACK],
      [/Qué comprobante querés emitir/, 'Notas de crédito'],
      [/Qué nota de crédito/, BACK],
      [/Qué comprobante querés emitir/, 'Facturas'],
      [/Qué factura/, BACK],
      [/Qué comprobante querés emitir/, BACK],
      EXIT,
    ];
    const run = await assistant(steps);

    expectRan(run, steps);

    const invoices = seen.kindLists.filter((list) => /Qué factura/.test(list.message));
    const credit = seen.kindLists.filter((list) => /Qué nota de crédito/.test(list.message));

    expect(stripAnsi(invoices[1]?.defaultName ?? '')).toBe('Factura de crédito electrónica B');
    expect(stripAnsi(credit[0]?.defaultName ?? '')).toContain('Nota de crédito C');
    expect(stripAnsi(invoices[2]?.defaultName ?? '')).toBe('Factura de crédito electrónica B');
  });

  it('escribir un atajo en la lista de familias lleva a su familia', async () => {
    const steps: Steps = [OPEN, [/Qué comprobante querés emitir/, BACK], EXIT];
    const run = await assistant(steps);

    expectRan(run, steps);

    const families = seen.kindLists.find((list) => /Qué comprobante querés emitir/.test(list.message));

    expect(families?.keywords?.[1]).toContain('ncb 8');
  });
});
