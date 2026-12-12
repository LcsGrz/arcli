import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { BillingExecutionResult } from '../../../modules/billing/billing.types.internal';
import { batchOutcomeMark, codeSpans, colorize, stripAnsi, writeTerminalOutput } from '../../../ui';
import { reviewBatchResult } from '../../interactive/batch-review';
import { type DeliveryInterruption, isCutting } from '../../interruption';
import { type BatchResultItem, formatBatchResultSummary, writeBatchResult } from '../billing.command.batch-result';

vi.mock('../../../ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../ui')>()),
  writeTerminalOutput: vi.fn(),
}));
vi.mock('../../interactive/batch-review', () => ({ reviewBatchResult: vi.fn(async () => undefined) }));
vi.mock('../../interruption', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../interruption')>()),
  isCutting: vi.fn(() => false),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

const originalTty = process.stdout.isTTY;

afterEach(() => {
  vi.unstubAllEnvs();
  process.stdout.isTTY = originalTty;
});

const item = (
  index: number,
  flags: Partial<Pick<BatchResultItem, 'pending' | 'problem' | 'warning'>> = {},
): BatchResultItem => ({
  index,
  panel: '',
  problem: false,
  warning: false,
  ...flags,
});

const flat = (text: string) =>
  stripAnsi(text)
    .replace(/[─-╿▎\s]+/g, ' ')
    .trim();

function summary(items: readonly BatchResultItem[], excluded: readonly number[] = [], emitted: string[] = []): string {
  return flat(formatBatchResultSummary(items, { emitted, excluded }));
}

describe('el resumen del resultado del lote', () => {
  /** Las líneas de adentro del recuadro, sin bordes ni color ni las vacías del relleno de arriba y abajo. */
  const inside = (items: readonly BatchResultItem[], excluded: readonly number[] = [], emitted: string[] = []) => {
    const lines = stripAnsi(formatBatchResultSummary(items, { emitted, excluded }))
      .split('\n')
      .slice(1, -1)
      .map((line) => line.slice(1, -1).trim());
    const first = lines.findIndex(Boolean);
    const last = lines.findLastIndex(Boolean);

    return lines.slice(first, last + 1);
  };

  it('lo que salió bien, una línea en blanco, los avisos, otra, los problemas con sacados y sin emitir, y lo emitido', () => {
    const lines = inside(
      [item(1), item(2, { warning: true }), item(3, { problem: true }), item(4, { pending: true })],
      [5],
      ['Se emitieron: Factura C del punto de venta 3, 42 y 43.'],
    );

    expect(lines).toEqual([
      '✓ 2 de 3 salieron bien.',
      '',
      '! 1 tiene avisos: #2.',
      '',
      '✕ 1 tuvo problemas: #3.',
      '◌ 1 quedó sin emitir: #4.',
      '○ 1 se sacó del lote: #5.',
      '',
      'Se emitieron: Factura C del punto de venta 3, 42 y 43.',
    ]);
  });

  it.each([
    ['NO_COLOR', '', ['✓', '!', '✕', '◌', '○']],
    ['ARCLI_ASCII=1', '1', ['v', '!', 'x', 'o', '-']],
  ])('sin color (%s), cada línea lleva el ícono de su estado, el mismo de las marcas', (_name, ascii, icons) => {
    vi.stubEnv('NO_COLOR', '1');
    vi.stubEnv('ARCLI_ASCII', ascii);

    const text = formatBatchResultSummary(
      [item(1), item(2, { warning: true }), item(3, { problem: true }), item(4, { pending: true })],
      { emitted: [], excluded: [5] },
    );
    const lines = inside(
      [item(1), item(2, { warning: true }), item(3, { problem: true }), item(4, { pending: true })],
      [5],
    ).filter(Boolean);

    expect(text).toBe(stripAnsi(text));
    expect(lines).toEqual(
      [
        '2 de 3 salieron bien.',
        '1 tiene avisos: #2.',
        '1 tuvo problemas: #3.',
        '1 quedó sin emitir: #4.',
        '1 se sacó del lote: #5.',
      ].map((line, position) => `${icons[position]} ${line}`),
    );
  });

  it('sin avisos ni problemas, sin líneas en blanco de más', () => {
    expect(inside([item(1), item(2)])).toEqual(['✓ 2 de 2 salieron bien.']);
    expect(inside([item(1, { problem: true }), item(2, { problem: true })])).toEqual([
      '✕ 2 tuvieron problemas: #1 y #2.',
    ]);
  });

  it('con color, "avisos" en amarillo, "problemas" en rojo y el comando pintado como comando', () => {
    vi.stubEnv('NO_COLOR', '');
    vi.stubEnv('FORCE_COLOR', '1');
    vi.stubEnv('ARCLI_ASCII', '');
    // Los comandos se pintan solo en una terminal.
    process.stdout.isTTY = true;

    const text = formatBatchResultSummary([item(1, { warning: true }), item(2, { problem: true })], {
      emitted: ['Verificalos con `arcli ultimos fc`.'],
      excluded: [],
    });

    expect(text).toContain(`${batchOutcomeMark('warning')} 1 tiene ${colorize('avisos', 'warning')}: #1.`);
    expect(text).toContain(`${batchOutcomeMark('problem')} 1 tuvo ${colorize('problemas', 'danger')}: #2.`);
    expect(batchOutcomeMark('problem')).toBe(colorize('✕', 'danger'));
    expect(text).toContain(codeSpans('`arcli ultimos fc`'));
    expect(stripAnsi(text)).not.toContain('`arcli');
  });

  it('con rangos y en plural', () => {
    const text = summary(
      [item(1, { problem: true }), item(2, { problem: true }), item(3, { problem: true }), item(5, { warning: true })],
      [4, 6],
    );

    expect(text).toContain('RESULTADO DEL LOTE');
    expect(text).toContain('1 de 4 salieron bien.');
    expect(text).toContain('3 tuvieron problemas: #1 a #3.');
    expect(text).toContain('1 tiene avisos: #5.');
    expect(text).toContain('2 se sacaron del lote: #4 y #6.');
  });

  it('las líneas en 0 no salen: sin ninguno bien, no dice "0 de"', () => {
    const text = summary([item(1, { problem: true }), item(2, { problem: true, warning: true })]);

    expect(text).not.toContain('salieron bien');
    expect(text).toContain('2 tuvieron problemas: #1 y #2.');
    expect(text).toContain('1 tiene avisos: #2.');
    expect(text).not.toContain('sac');
  });

  it('los que quedaron en vista previa no cuentan como procesados: tienen su línea', () => {
    const text = summary([item(1), item(2, { pending: true }), item(3, { pending: true }), item(4)]);

    expect(text).toContain('2 de 2 salieron bien.');
    expect(text).toContain('2 quedaron sin emitir: #2 y #3.');
  });

  it('debajo, lo emitido y con qué verificarlo, que queda al cerrar la vista', () => {
    const text = summary(
      [item(1), item(2)],
      [],
      ['Se emitieron: Factura C del punto de venta 3, 42 y 43. Verificalos con `x`.'],
    );

    expect(text).toMatch(/salieron bien\. Se emitieron: Factura C del punto de venta 3, 42 y 43\./);
  });
});

function createResult(overrides: Partial<BillingExecutionResult> = {}): BillingExecutionResult {
  return {
    dryRun: false,
    environment: 'testing',
    payload: { CbteTipo: 11, ImpTotal: 1000, PtoVta: 3 } as never,
    response: {
      cae: '75123456789012',
      caeVencimiento: '20261130',
      errors: [],
      events: [],
      observaciones: [],
      observacion: null,
      raw: null,
      resultado: 'A',
      suggestions: [],
      status: 'aprobado',
    },
    voucherKind: {
      arcaType: 11,
      displayName: 'Factura C',
      family: 'factura',
      isElectronicCredit: false,
      letter: 'c',
      shortcut: 'fc',
    },
    voucherNumber: 42,
    ...overrides,
  } as BillingExecutionResult;
}

/** Con `signaled`, llegó una señal; con `aborted`, además, ya no se esperan los PDF (la primera, al entregar). */
const interruption = ({
  aborted = false,
  signaled = aborted,
}: { readonly aborted?: boolean; readonly signaled?: boolean } = {}): DeliveryInterruption => {
  const controller = new AbortController();

  if (aborted) {
    controller.abort();
  }

  return { signal: controller.signal, signaled: () => signaled, whileAsking: async (ask) => ask() };
};

/** Escribe el resultado de `results` (el 2.º, el que se mira) y devuelve el resumen y lo que recibió la vista. */
async function write(
  results: readonly BillingExecutionResult[],
  options: { readonly aborted?: boolean; readonly signaled?: boolean; readonly view?: boolean } = {},
) {
  await writeBatchResult(results, {
    banner: true,
    environment: 'testing',
    excluded: [],
    interruption: interruption(options),
    positions: results.map((_, position) => ({ index: position + 1, total: results.length })),
    raw: false,
    view: options.view ?? true,
  });

  const [first] = vi.mocked(writeTerminalOutput).mock.calls;

  return {
    summary: flat(String(first?.[0])),
    view: vi.mocked(reviewBatchResult).mock.lastCall?.[0].items ?? [],
    written: flat(
      vi
        .mocked(writeTerminalOutput)
        .mock.calls.map(([text]) => text)
        .join('\n'),
    ),
  };
}

describe('qué cuenta en el resumen', () => {
  it('un receptor que no se intentó guardar porque la base de clientes dejó de poder usarse es un problema', async () => {
    const { summary: text, view } = await write([
      createResult(),
      createResult({ savedClientSave: { result: { kind: 'skipped' } }, voucherNumber: 43 }),
    ]);

    expect(text).toContain('1 tuvo problemas: #2.');
    expect(view.map(({ problem }) => problem)).toEqual([false, true]);
    expect(flat(view[1]?.panel ?? '')).toContain('No se intentó guardar el receptor como cliente');
  });

  it('un rechazado con observaciones de ARCA es un problema, no también un aviso', async () => {
    const { summary: text } = await write([
      createResult(),
      createResult({
        response: {
          ...createResult().response,
          cae: '',
          observaciones: ['10015: el documento no es válido'],
          resultado: 'R',
          status: 'rechazado',
        },
      }),
    ]);

    expect(text).toContain('1 tuvo problemas: #2.');
    expect(text).not.toContain('avisos');
  });

  it('un aprobado con observaciones es un aviso', async () => {
    const { summary: text } = await write([
      createResult(),
      createResult({
        response: { ...createResult().response, observaciones: ['10063: algo'], resultado: 'O', status: 'observado' },
      }),
    ]);

    expect(text).toContain('2 de 2 salieron bien.');
    expect(text).toContain('1 tiene avisos: #2.');
  });

  it('un aprobado con eventos de ARCA es un aviso: salen en el panel de atención', async () => {
    const { summary: text, view } = await write([
      createResult(),
      createResult({
        response: { ...createResult().response, events: [{ Code: 43, Msg: 'Mantenimiento programado' }] },
        voucherNumber: 43,
      }),
    ]);

    expect(text).toContain('2 de 2 salieron bien.');
    expect(text).toContain('1 tiene avisos: #2.');
    expect(view.map(({ warning }) => warning)).toEqual([false, true]);
    expect(flat(view[1]?.panel ?? '')).toContain('EVENTOS DE ARCA');
  });

  it('un rechazado con eventos de ARCA es un problema, no también un aviso', async () => {
    const { summary: text } = await write([
      createResult(),
      createResult({
        response: {
          ...createResult().response,
          cae: '',
          events: [{ Code: 43, Msg: 'Mantenimiento programado' }],
          resultado: 'R',
          status: 'rechazado',
        },
      }),
    ]);

    expect(text).toContain('1 tuvo problemas: #2.');
    expect(text).not.toContain('avisos');
  });

  it.each(['failed', 'skipped'] as const)(
    'lo emitido que no se guardó en esta computadora (%s) es un aviso',
    async (kind) => {
      const { summary: text } = await write([
        createResult(),
        createResult({ localRecord: { kind, reason: 'locked' } as never, voucherNumber: 43 }),
      ]);

      expect(text).toContain('2 de 2 salieron bien.');
      expect(text).toContain('1 tiene avisos: #2.');
    },
  );
});

describe('cuándo se abre la vista del resultado', () => {
  const RESULTS = [createResult(), createResult({ voucherNumber: 43 })];

  it('si pasó por la vista previa del lote, el resumen arriba y los recuadros en la vista', async () => {
    const { view, written } = await write(RESULTS);

    expect(view).toHaveLength(2);
    expect(written).not.toContain('FACTURA C · 1 DE 2');
    expect(written).toContain('Se emitieron: Factura C del punto de venta 3, 42 y 43.');
  });

  it('sin la vista previa del lote, todo seguido', async () => {
    const { written } = await write(RESULTS, { view: false });

    expect(reviewBatchResult).not.toHaveBeenCalled();
    expect(written).toMatch(/RESULTADO DEL LOTE .*FACTURA C · 1 DE 2 .*FACTURA C · 2 DE 2/);
  });

  it('con la segunda señal (`isCutting`), todo seguido sin abrir la vista', async () => {
    vi.mocked(isCutting).mockReturnValueOnce(true);

    const { written } = await write(RESULTS);

    expect(reviewBatchResult).not.toHaveBeenCalled();
    expect(written).toMatch(/RESULTADO DEL LOTE .*FACTURA C · 1 DE 2 .*FACTURA C · 2 DE 2/);
  });

  it('con una señal ya recibida (el PDF ya no se espera), todo seguido sin abrir la vista', async () => {
    const { written } = await write(RESULTS, { aborted: true });

    expect(reviewBatchResult).not.toHaveBeenCalled();
    expect(written).toContain('FACTURA C · 2 DE 2');
  });

  it('con una señal que no cortó nada (llegó con el último en curso), tampoco', async () => {
    const { written } = await write(RESULTS, { signaled: true });

    expect(reviewBatchResult).not.toHaveBeenCalled();
    expect(written).toContain('FACTURA C · 2 DE 2');
  });

  it('si la señal llega antes de abrirla (`whileAsking` no pregunta), los recuadros salen debajo del resumen', async () => {
    await writeBatchResult(RESULTS, {
      banner: false,
      environment: 'testing',
      excluded: [],
      interruption: { signal: new AbortController().signal, signaled: () => false, whileAsking: async () => undefined },
      positions: [
        { index: 1, total: 2 },
        { index: 2, total: 2 },
      ],
      raw: false,
      view: true,
    });

    expect(reviewBatchResult).not.toHaveBeenCalled();
    expect(flat(String(vi.mocked(writeTerminalOutput).mock.lastCall?.[0]))).toContain('FACTURA C · 2 DE 2');
  });

  it('el banner, solo si la vista previa del lote no lo mostró', async () => {
    const { written } = await write(RESULTS);

    expect(written).toContain('Estás en TESTING');

    vi.mocked(writeTerminalOutput).mockClear();
    await writeBatchResult(RESULTS, {
      banner: false,
      environment: 'testing',
      excluded: [],
      interruption: interruption(),
      positions: [
        { index: 1, total: 2 },
        { index: 2, total: 2 },
      ],
      raw: false,
      view: true,
    });

    expect(
      flat(
        vi
          .mocked(writeTerminalOutput)
          .mock.calls.map(([text]) => text)
          .join('\n'),
      ),
    ).not.toContain('Estás en TESTING');
  });
});
