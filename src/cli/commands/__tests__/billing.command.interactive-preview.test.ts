import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { BillingPreviewItem } from '../../../modules/billing/billing.preview';
import type { BillingCommandInput } from '../../../modules/billing/billing.schemas';
import { BillingService } from '../../../modules/billing/billing.service';
import { systemClock } from '../../../services/time/system-clock';
import type { CliArcaRuntime } from '../../arca-runtime';
import { runInteractiveBillingPreview } from '../billing.command.interactive-preview';

vi.mock('../../interactive/list-select', () => ({ listSelect: vi.fn() }));
// La vista del lote: por defecto, se emiten todos.
vi.mock('../../interactive/batch-review', () => ({
  reviewBatch: vi.fn(async ({ items }: { items: ReadonlyArray<{ index: number }> }) => items.map(({ index }) => index)),
  reviewBatchResult: vi.fn(async () => undefined),
}));

// La pregunta real, espiada: para ver con que Esc la arma el comando.
vi.mock('../../interactive/prompts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../interactive/prompts')>();

  return { ...actual, chooseOne: vi.fn(actual.chooseOne) };
});

vi.mock('../../../ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../ui')>();

  return {
    ...actual,
    writeTerminalOutput: vi.fn(),
    // La linea "✔ pregunta respuesta" de la confirmacion: sin esto queda impresa en la salida de los tests.
    writeTerminalRaw: vi.fn(),
  };
});

import { writeTerminalOutput } from '../../../ui';
import { reviewBatch } from '../../interactive/batch-review';
import { listSelect as select } from '../../interactive/list-select';
import { chooseOne } from '../../interactive/prompts';

function createRuntime(overrides: Partial<CliArcaRuntime> = {}): CliArcaRuntime {
  return {
    certificateNotices: [],
    config: {
      cert: {},
      emisor: {},
      entornoPorDefecto: 'testing',
      key: {},
      output: {
        emitirPorDefecto: false,
        brutoPorDefecto: false,
        jsonPorDefecto: false,
      },
      puntoVentaPorDefecto: 3,
    },
    context: {
      cert: 'CERT',
      cuit: 20123456786,
      key: 'KEY',
      production: false,
    },
    cuit: 20123456786,
    environment: 'testing',
    outputJson: false,
    outputRaw: false,
    pointOfSale: 3,
    ...overrides,
  };
}

function createInput(overrides: Partial<BillingCommandInput> = {}): BillingCommandInput {
  return {
    cancellation: false,
    concept: 'servicios',
    currencyCode: 'PES',
    documentType: 'consumidor-final',
    dryRun: true,
    emit: false,
    exchangeRate: 1,
    ivaCondition: 'consumidor-final',
    sameCurrency: false,
    shortcut: 'fb',
    totalAmount: 1000,
    ...overrides,
  };
}

function itemsOf(inputs: readonly BillingCommandInput[]): BillingPreviewItem[] {
  const service = new BillingService({ clock: systemClock });

  return inputs.map((input, position) => ({
    index: position + 1,
    input,
    preview: service.preview({ input, runtime: createRuntime() }),
    warnings: [],
  }));
}

const originalStdinIsTty = process.stdin.isTTY;
const originalStdoutIsTty = process.stdout.isTTY;

function setTty(isTty: boolean): void {
  process.stdin.isTTY = isTty;
  process.stdout.isTTY = isTty;
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  process.stdin.isTTY = originalStdinIsTty;
  process.stdout.isTTY = originalStdoutIsTty;
});

describe('runInteractiveBillingPreview', () => {
  it('does not prompt when the mode did not come from unqualified defaults', async () => {
    setTty(true);

    const outcome = await runInteractiveBillingPreview({
      modeSource: 'file',
      runtime: createRuntime(),
      items: itemsOf([createInput()]),
      useRaw: false,
      voucherLabel: 'Factura A',
    });

    expect(outcome).toEqual({
      batchViewShown: false,
      confirmedInteractively: false,
      excluded: [],
      items: itemsOf([createInput()]),
      previewShown: false,
      proceed: true,
    });
    expect(select).not.toHaveBeenCalled();
  });

  it('does not prompt when json output was requested', async () => {
    setTty(true);

    const outcome = await runInteractiveBillingPreview({
      modeSource: 'default',
      runtime: createRuntime({ outputJson: true }),
      items: itemsOf([createInput()]),
      useRaw: false,
      voucherLabel: 'Factura A',
    });

    expect(outcome.proceed).toBe(true);
    expect(outcome.previewShown).toBe(false);
    expect(select).not.toHaveBeenCalled();
  });

  it('does not prompt when every input already opted into emission', async () => {
    setTty(true);

    const outcome = await runInteractiveBillingPreview({
      modeSource: 'default',
      runtime: createRuntime(),
      items: itemsOf([createInput({ dryRun: false, emit: true })]),
      useRaw: false,
      voucherLabel: 'Factura A',
    });

    expect(outcome.proceed).toBe(true);
    expect(outcome.previewShown).toBe(false);
    expect(select).not.toHaveBeenCalled();
  });

  it('does not prompt outside of an interactive terminal', async () => {
    setTty(false);

    const outcome = await runInteractiveBillingPreview({
      modeSource: 'default',
      runtime: createRuntime(),
      items: itemsOf([createInput()]),
      useRaw: false,
      voucherLabel: 'Factura A',
    });

    expect(outcome.proceed).toBe(true);
    expect(outcome.previewShown).toBe(false);
    expect(select).not.toHaveBeenCalled();
  });

  it('shows a preview and switches inputs to real emission when the user confirms', async () => {
    setTty(true);
    vi.mocked(select).mockResolvedValue('emitir');

    const outcome = await runInteractiveBillingPreview({
      modeSource: 'default',
      runtime: createRuntime(),
      items: itemsOf([createInput()]),
      useRaw: false,
      voucherLabel: 'Factura A',
    });

    expect(writeTerminalOutput).toHaveBeenCalledTimes(1);
    expect(outcome).toEqual({
      batchViewShown: false,
      confirmedInteractively: true,
      excluded: [],
      items: [
        expect.objectContaining({
          // Lo que se mostró, para emitirlo sin armarlo de nuevo (ARQ-21).
          confirmed: true,
          // "Sí, emitir ahora" también decide el PDF: después de emitir no se pregunta.
          input: createInput({ dryRun: false, emit: true, pdf: false }),
          preview: expect.objectContaining({ dryRun: true, payload: expect.objectContaining({ CbteTipo: 6 }) }),
        }),
      ],
      previewShown: true,
      proceed: true,
    });
  });

  it('offers emitting with the PDF and, if chosen, generates it whatever the config says', async () => {
    setTty(true);
    vi.mocked(select).mockResolvedValue('emitir-con-pdf');

    const outcome = await runInteractiveBillingPreview({
      modeSource: 'default',
      runtime: createRuntime({ config: { ...createRuntime().config, pdf: 'nunca' } }),
      items: itemsOf([createInput()]),
      useRaw: false,
      voucherLabel: 'Factura A',
    });

    expect(vi.mocked(select).mock.lastCall?.[0]).toMatchObject({
      choices: [
        { short: 'Sí, emitir ahora', value: 'emitir' },
        { short: 'Sí, emitir y generar el PDF', value: 'emitir-con-pdf' },
        { short: 'No, dejar sin emitir', value: false },
      ],
      default: 'emitir',
    });
    expect(outcome.items.map(({ input }) => input)).toEqual([createInput({ dryRun: false, emit: true, pdf: true })]);
  });

  it('starts on the PDF option with `pdf siempre`', async () => {
    setTty(true);
    vi.mocked(select).mockResolvedValue('emitir');

    const outcome = await runInteractiveBillingPreview({
      modeSource: 'default',
      runtime: createRuntime({ config: { ...createRuntime().config, pdf: 'siempre' } }),
      items: itemsOf([createInput()]),
      useRaw: false,
      voucherLabel: 'Factura A',
    });

    expect(vi.mocked(select).mock.lastCall?.[0]).toMatchObject({ default: 'emitir-con-pdf' });
    expect(outcome.items[0]?.input.pdf).toBe(false);
  });

  it('only asks to emit when a flag already decided the PDF, and keeps the flag', async () => {
    setTty(true);
    vi.mocked(select).mockResolvedValue('emitir');

    const outcome = await runInteractiveBillingPreview({
      modeSource: 'default',
      runtime: createRuntime({ config: { ...createRuntime().config, pdf: 'nunca' } }),
      items: itemsOf([createInput({ pdf: true })]),
      useRaw: false,
      voucherLabel: 'Factura A',
    });

    expect(vi.mocked(select).mock.lastCall?.[0]).toMatchObject({
      choices: [
        { short: 'Sí, emitir ahora', value: 'emitir' },
        { short: 'No, dejar sin emitir', value: false },
      ],
    });
    expect(outcome.items[0]?.input.pdf).toBe(true);
  });

  it('keeps the original inputs and stops the flow when the user declines', async () => {
    setTty(true);
    vi.mocked(select).mockResolvedValue(false);

    const outcome = await runInteractiveBillingPreview({
      modeSource: 'default',
      runtime: createRuntime(),
      items: itemsOf([createInput()]),
      useRaw: false,
      voucherLabel: 'Factura A',
    });

    expect(outcome).toEqual({
      batchViewShown: false,
      confirmedInteractively: false,
      excluded: [],
      items: itemsOf([createInput()]),
      previewShown: true,
      proceed: false,
    });
    expect(vi.mocked(writeTerminalOutput).mock.lastCall?.[0]).toContain('No se emitió nada.');
  });

  it('names the environment in the question, also for a batch', async () => {
    setTty(true);
    vi.mocked(select).mockResolvedValue('emitir');

    await runInteractiveBillingPreview({
      modeSource: 'default',
      runtime: createRuntime({ environment: 'produccion' }),
      items: itemsOf([createInput()]),
      useRaw: false,
      voucherLabel: 'la factura A',
    });
    await runInteractiveBillingPreview({
      modeSource: 'default',
      runtime: createRuntime(),
      items: itemsOf([createInput(), createInput()]),
      useRaw: false,
      voucherLabel: 'este comprobante',
    });

    expect(vi.mocked(select).mock.calls.map(([config]) => config.message)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('¿Emitimos la factura A en PRODUCCIÓN?'),
        expect.stringContaining('¿Emitimos los 2 comprobantes en testing?'),
      ]),
    );
  });

  // En el asistente Esc vuelve a la ultima pregunta (TUI-15); con flags no hay a donde volver: Esc es no.
  it('arma "¿Emitimos?" con Esc como "no emitir", no como volver', async () => {
    setTty(true);
    vi.mocked(select).mockResolvedValue(false);

    await runInteractiveBillingPreview({
      modeSource: 'default',
      runtime: createRuntime(),
      items: itemsOf([createInput()]),
      useRaw: false,
      voucherLabel: 'Factura A',
    });

    expect(vi.mocked(chooseOne).mock.lastCall?.[3]).toEqual({
      escapeLabel: 'no emitir',
      escapeValue: false,
      filter: false,
    });
  });

  it('treats Esc as declining: there is no question to go back to', async () => {
    setTty(true);
    vi.mocked(select).mockImplementationOnce(
      (_config, context) =>
        new Promise((_resolve, reject) => {
          context?.signal?.addEventListener('abort', () =>
            reject(Object.assign(new Error('abort'), { name: 'AbortPromptError' })),
          );
        }) as never,
    );

    const run = runInteractiveBillingPreview({
      modeSource: 'default',
      runtime: createRuntime(),
      items: itemsOf([createInput()]),
      useRaw: false,
      voucherLabel: 'Factura A',
    });

    await vi.waitFor(() => expect(select).toHaveBeenCalled());
    process.stdin.emit('keypress', '', { name: 'escape' });

    expect(await run).toMatchObject({ confirmedInteractively: false, previewShown: true, proceed: false });
  });

  describe('un lote, en la vista del lote', () => {
    it('le pasa las vistas previas y no imprime los recuadros antes', async () => {
      setTty(true);
      vi.mocked(select).mockResolvedValue('emitir');

      await runInteractiveBillingPreview({
        batch: true,
        modeSource: 'default',
        runtime: createRuntime(),
        items: itemsOf([createInput(), createInput({ totalAmount: 2000 }), createInput({ totalAmount: 3000 })]),
        useRaw: false,
        voucherLabel: 'la factura B',
      });

      const [config] = vi.mocked(reviewBatch).mock.lastCall ?? [];

      expect(config?.items.map(({ index }) => index)).toEqual([1, 2, 3]);
      expect(config?.environment).toBe('testing');
      expect(writeTerminalOutput).not.toHaveBeenCalled();
    });

    it('con Esc avisa que no se emitió nada, no pregunta y no sigue', async () => {
      setTty(true);
      vi.mocked(reviewBatch).mockResolvedValueOnce(false);

      const outcome = await runInteractiveBillingPreview({
        modeSource: 'default',
        runtime: createRuntime(),
        items: itemsOf([createInput(), createInput()]),
        useRaw: false,
        voucherLabel: 'la factura B',
      });

      expect(outcome).toMatchObject({ confirmedInteractively: false, previewShown: false, proceed: false });
      expect(select).not.toHaveBeenCalled();
      expect(vi.mocked(writeTerminalOutput).mock.lastCall?.[0]).toContain('No se emitió nada.');
    });

    it('con uno solo elegido, pregunta por ese comprobante y devuelve los sacados', async () => {
      setTty(true);
      vi.mocked(reviewBatch).mockResolvedValueOnce([2]);
      vi.mocked(select).mockResolvedValue('emitir');

      const outcome = await runInteractiveBillingPreview({
        modeSource: 'default',
        runtime: createRuntime(),
        items: itemsOf([createInput(), createInput({ totalAmount: 2000 }), createInput()]),
        useRaw: false,
        voucherLabel: 'la factura B',
      });

      expect(vi.mocked(select).mock.lastCall?.[0].message).toContain('¿Emitimos la factura B en testing?');
      expect(outcome.excluded).toEqual([1, 3]);
      // La vista se borra al cerrarse: el resultado vuelve a mostrar el recuadro y los avisos.
      expect(outcome.previewShown).toBe(false);
      // Pasó por la vista del lote: el resultado se recorre con la misma vista.
      expect(outcome.batchViewShown).toBe(true);
      expect(outcome.items.map(({ index, input }) => [index, input.totalAmount, input.emit])).toEqual([
        [2, 2000, true],
      ]);
    });
  });
});
