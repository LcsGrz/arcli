import { beforeEach, describe, expect, it, vi } from 'vitest';

import { first } from '../../../testing/indices';
import { stripAnsi, testingBanner } from '../../../ui';

import {
  batch,
  CLIENT_CUIT,
  EMIT,
  EMIT_WITH_PDF,
  FC,
  type Run,
  runBilling,
  type RunOptions,
  useEmissionSequence,
} from './emission-sequence.fixture';

/**
 * Tests primero del resultado de un lote de texto (más de un comprobante), por el comando real y con ARCA falso:
 *
 * - Arriba, un resumen ("RESULTADO DEL LOTE"): cuántos salieron bien, cuántos tuvieron problemas (rechazo, PDF que no
 *   se guardó, cliente que no se guardó), cuántos tienen avisos y cuántos se sacaron, con su lugar en el archivo.
 * - Los avisos y problemas de cada comprobante, debajo de su recuadro, no juntos al final.
 * - En la terminal, el resultado se recorre uno por vez con la vista del lote: `reviewBatchResult` de
 *   `interactive/batch-review` recibe un item por comprobante (`index`, `panel` con su recuadro y lo de debajo,
 *   `problem`). Acá se reemplaza, como `reviewBatch`; la vista de verdad se prueba en batch-review-prompt.
 * - El banner de TESTING, una sola vez.
 *
 * `--json` no cambia: lo fijan los golden de lotes (json-golden.test.ts).
 */

const reviewBatch = vi.hoisted(() => vi.fn<(...args: readonly unknown[]) => Promise<readonly number[] | false>>());
const reviewBatchResult = vi.hoisted(() => vi.fn<(...args: readonly unknown[]) => Promise<unknown>>());

vi.mock('../../spinner', () => ({ startSpinner: () => null }));
vi.mock('../../interactive/list-select', () => ({ listSelect: vi.fn() }));
vi.mock('../../interactive/batch-review', () => ({ reviewBatch, reviewBatchResult }));

useEmissionSequence();

/** Lo que ya estaba en stdout cuando se abrió la vista del resultado: lo que queda arriba de ella. */
let stdoutBeforeResult: string[] = [];

beforeEach(() => {
  stdoutBeforeResult = [];
  reviewBatch.mockReset();
  reviewBatchResult.mockReset();
  reviewBatchResult.mockImplementation(async () => {
    stdoutBeforeResult.push(
      vi
        .mocked(process.stdout.write)
        .mock.calls.map(([chunk]) => String(chunk))
        .join(''),
    );
  });
});

const TTY: RunOptions = { tty: true };
const BANNER = /Estás en TESTING/g;
/** La pregunta del PDF de un lote, después de emitir (`--emitir` con `pdf: preguntar`). */
const PDFS_QUESTION = 'pregunta: ¿Generamos los PDFs de los 3 comprobantes?';
const MAKE_PDFS = 'Sí, generar los PDFs';
const CLIENT_NOT_SAVED = 'No se guardó el receptor como cliente';
const FUTURE_DATE = 'La fecha del comprobante (20/11/2026) es futura';

/** El texto sin color ni bordes, en una línea: los paneles parten las líneas. */
function plain(text: string): string {
  return stripAnsi(text)
    .replace(/[─-╿▎\s]+/g, ' ')
    .trim();
}

function count(text: string, pattern: RegExp | string): number {
  return typeof pattern === 'string' ? text.split(pattern).length - 1 : (text.match(pattern) ?? []).length;
}

/**
 * Un lote con un poco de todo, en este orden en el archivo:
 *
 * 1. Sale bien, con su PDF.
 * 2. ARCA lo rechaza.
 * 3. Sale, pero su PDF no se genera.
 * 4. Sale bien, con un aviso (fecha futura).
 * 5. Sale, pero el receptor no se guarda como cliente.
 * 6. Sale bien (en la terminal, se saca en la vista previa).
 *
 * ARCA da el 42 al #1, rechaza el #2 y da del 43 al 46 a los que siguen: el PDF que falla es el del 43, el #3.
 */
const MIXED: RunOptions = {
  arca: ['A', 'R', 'A', 'A', 'A', 'A'],
  config: { pdf: 'siempre' },
  pdfFailure: 'generar 43',
};

function mixedBatch(count: number): string {
  return batch(count, (position) =>
    position === 3
      ? { fechaComprobante: '20/11/2026' }
      : position === 4
        ? {
            guardarCliente: true,
            ivaReceptor: 'responsable-inscripto',
            numeroDocumento: CLIENT_CUIT,
            tipoDocumento: 'cuit',
          }
        : {},
  );
}

/**
 * Lo de cada comprobante en una salida seguida: desde la primera vez que aparece el título de su recuadro hasta la
 * primera del siguiente. Lo que va antes del primero (el banner, el resumen) queda afuera.
 */
function byVoucher(output: string, total: number): string[] {
  const starts = Array.from({ length: total }, (_, position) =>
    output.indexOf(`FACTURA C · ${position + 1} DE ${total}`),
  );

  return starts.map((start, position) => (start < 0 ? '' : output.slice(start, starts[position + 1] ?? output.length)));
}

/** Lo de antes del primer recuadro. */
function beforeFirstVoucher(output: string, total: number): string {
  const start = output.indexOf(`FACTURA C · 1 DE ${total}`);

  return start < 0 ? output : output.slice(0, start);
}

interface ResultItem {
  readonly index: number;
  readonly panel: string;
  readonly problem: boolean;
}

/** Lo que recibió la vista del resultado. */
function resultView(): ResultItem[] {
  const [options] = reviewBatchResult.mock.lastCall ?? [];

  return ((options as { readonly items?: readonly ResultItem[] } | undefined)?.items ?? []).map((item) => ({
    index: item.index,
    panel: plain(item.panel),
    problem: item.problem,
  }));
}

/** Todo lo que se vio: stdout, stderr y la vista del resultado. */
function everything(run: Run): string {
  return [plain(run.stdout), plain(run.stderr), ...resultView().map(({ panel }) => panel)].join('\n');
}

describe('sin terminal, todo seguido', () => {
  it('arriba, el resumen: cuántos salieron bien, cuántos tuvieron problemas y cuántos tienen avisos', async () => {
    const run = await runBilling(['--cargar', mixedBatch(5), '--emitir'], MIXED);
    const summary = beforeFirstVoucher(plain(run.stdout), 5);

    expect(summary).toContain('RESULTADO DEL LOTE');
    expect(summary).toContain('2 de 5 salieron bien.');
    expect(summary).toContain('3 tuvieron problemas: #2, #3 y #5.');
    expect(summary).toContain('1 tiene avisos: #4.');
    // Sin sacados (sin terminal no se puede sacar ninguno), no hay línea de sacados.
    expect(summary).not.toMatch(/sac(ó|aron)/);
    expect(reviewBatchResult).not.toHaveBeenCalled();
    expect(run.events.at(-1)).toBe('fin: exit 2');
  });

  it('con todos bien, el resumen solo dice eso', async () => {
    const run = await runBilling(['--cargar', batch(3), '--emitir'], { config: { pdf: 'siempre' } });
    const summary = beforeFirstVoucher(plain(run.stdout), 3);

    expect(summary).toContain('RESULTADO DEL LOTE');
    expect(summary).toContain('3 de 3 salieron bien.');
    expect(summary).not.toMatch(/problemas|avisos/);
  });

  it('los avisos y problemas de cada uno van debajo de su recuadro, no juntos al final', async () => {
    const run = await runBilling(['--cargar', mixedBatch(5), '--emitir'], MIXED);
    const [one, two, three, four, five] = byVoucher(plain(run.stdout), 5);

    expect(one).toContain('PDF guardado');
    expect(two).toContain('RECHAZADO');
    expect(three).toMatch(/PDF no generado/i);
    expect(four).toContain(FUTURE_DATE);
    expect(five).toContain(CLIENT_NOT_SAVED);
    // Cada uno, una sola vez: no se repite al final ni en stderr.
    expect(count(everything(run), /PDF no generado/gi)).toBe(1);
    expect(count(everything(run), FUTURE_DATE)).toBe(1);
    expect(count(everything(run), CLIENT_NOT_SAVED)).toBe(1);
    // Y el de un comprobante no queda debajo de otro.
    expect([one, two, four, five].filter((text) => /PDF no generado/i.test(text ?? ''))).toEqual([]);
  });

  it('el banner de TESTING sale una sola vez, arriba', async () => {
    const run = await runBilling(['--cargar', mixedBatch(5), '--emitir'], MIXED);

    expect(count(everything(run), BANNER)).toBe(1);
    expect(beforeFirstVoucher(plain(run.stdout), 5)).toMatch(BANNER);
  });

  it('un lote cortado: el resumen de los procesados arriba, y el error con Sin procesar como siempre', async () => {
    // El #1 sale, ARCA rechaza el #2 y el #3 falla antes de mandarlo.
    const run = await runBilling(['--cargar', batch(4), '--emitir'], { arca: ['A', 'R', 'sin numero'] });
    const output = plain(run.stdout);
    const error = plain(run.stderr);

    expect(beforeFirstVoucher(output, 4)).toContain('RESULTADO DEL LOTE');
    expect(beforeFirstVoucher(output, 4)).toContain('1 de 2 salieron bien.');
    expect(beforeFirstVoucher(output, 4)).toContain('1 tuvo problemas: #2.');
    expect(
      byVoucher(output, 4)
        .slice(0, 2)
        // El estado al pie: el rechazado también tiene la fila "CAE: sin CAE".
        .map((text) => /APROBADO|RECHAZADO/.exec(text)?.[0]),
    ).toEqual(['APROBADO', 'RECHAZADO']);
    expect(error).toContain('El lote se interrumpió en el comprobante #3: LoginFault');
    expect(error).toContain('Procesados: 2 de 4.');
    expect(error).toContain('Sin procesar: #3, #4.');
    expect(run.events.at(-1)).toBe('fin: exit 1');
  });
});

describe('en la terminal, uno por vez', () => {
  it('arriba, el resumen con los sacados; después, la vista del resultado con un recuadro por comprobante', async () => {
    reviewBatch.mockResolvedValue([1, 2, 3, 4, 5]);

    const run = await runBilling(['--cargar', mixedBatch(6)], { ...MIXED, ...TTY, answers: [EMIT_WITH_PDF] });

    expect(reviewBatchResult).toHaveBeenCalledTimes(1);

    const summary = plain(first(stdoutBeforeResult));

    expect(summary).toContain('RESULTADO DEL LOTE');
    expect(summary).toContain('2 de 5 salieron bien.');
    expect(summary).toContain('3 tuvieron problemas: #2, #3 y #5.');
    expect(summary).toContain('1 tiene avisos: #4.');
    expect(summary).toContain('1 se sacó del lote: #6.');
    expect(resultView().map(({ index, problem }) => ({ index, problem }))).toEqual([
      { index: 1, problem: false },
      { index: 2, problem: true },
      { index: 3, problem: true },
      { index: 4, problem: false },
      { index: 5, problem: true },
    ]);
    // Los recuadros van en la vista, no todos seguidos en la salida.
    expect(plain(run.stdout)).not.toMatch(/FACTURA C · \d DE 6/i);
  });

  it('en el resumen, lo emitido y con qué verificarlo: es lo que queda arriba al cerrar la vista', async () => {
    reviewBatch.mockResolvedValue([1, 2, 3, 4, 5]);

    await runBilling(['--cargar', mixedBatch(6)], { ...MIXED, ...TTY, answers: [EMIT_WITH_PDF] });

    expect(plain(first(stdoutBeforeResult))).toMatch(
      /RESULTADO DEL LOTE .*Se emitieron: Factura C del punto de venta 3, del 42 al 45\. Verificalos con `?arcli ultimos fc/,
    );
  });

  it('si la vista del resultado falla (no es una cancelación), el aviso dice lo emitido y el cliente no guardado', async () => {
    reviewBatch.mockResolvedValue([1, 2, 3, 4, 5]);
    reviewBatchResult.mockRejectedValue(new Error('la terminal se cerró'));

    const run = await runBilling(['--cargar', mixedBatch(6)], { ...MIXED, ...TTY, answers: [EMIT_WITH_PDF] });
    const stderr = plain(run.stderr);

    expect(stderr).toContain('No se pudieron mostrar');
    expect(stderr).toMatch(/del 42 al 45/);
    expect(stderr).toContain(CLIENT_NOT_SAVED);
    expect(run.events.at(-1)).toBe('fin: exit 1');
  });

  it('los avisos y problemas de cada uno van en su recuadro de la vista, debajo del comprobante', async () => {
    reviewBatch.mockResolvedValue([1, 2, 3, 4, 5]);

    const run = await runBilling(['--cargar', mixedBatch(6)], { ...MIXED, ...TTY, answers: [EMIT_WITH_PDF] });
    const below = resultView().map(({ index, panel }) => panel.slice(panel.indexOf(`FACTURA C · ${index} DE 6`)));

    expect(below.map((panel) => /^FACTURA C · \d DE 6/.test(panel))).toEqual([true, true, true, true, true]);
    expect(below[0]).toContain('PDF guardado');
    expect(below[1]).toContain('RECHAZADO');
    expect(below[2]).toMatch(/PDF no generado/i);
    expect(below[3]).toContain(FUTURE_DATE);
    expect(below[4]).toContain(CLIENT_NOT_SAVED);
    // Cada uno, una sola vez: no se repite al final ni en stderr.
    expect(count(everything(run), /PDF no generado/gi)).toBe(1);
    expect(count(everything(run), CLIENT_NOT_SAVED)).toBe(1);
  });

  it('el banner de TESTING sale una sola vez, no dentro de cada recuadro', async () => {
    // La vista previa del lote de verdad escribe el banner arriba de la vista: el resultado no lo repite.
    reviewBatch.mockImplementation(async () => {
      process.stdout.write(testingBanner());

      return [1, 2, 3];
    });

    const run = await runBilling(['--cargar', batch(3)], { ...TTY, answers: [EMIT] });

    expect(resultView()).toHaveLength(3);
    expect(resultView().filter(({ panel }) => /Estás en TESTING/.test(panel))).toEqual([]);
    expect(count(`${everything(run)}\n${JSON.stringify(reviewBatchResult.mock.lastCall)}`, BANNER)).toBe(1);
  });

  it('con --emitir no pasó por la vista previa del lote: todo seguido, cada uno con su PDF debajo', async () => {
    const run = await runBilling(['--cargar', batch(3), '--emitir'], {
      ...TTY,
      answers: [MAKE_PDFS],
      config: { pdf: 'preguntar' },
    });
    const output = plain(run.stdout);

    expect(run.events).toContain(PDFS_QUESTION);
    expect(reviewBatchResult).not.toHaveBeenCalled();
    expect(beforeFirstVoucher(output, 3)).toContain('3 de 3 salieron bien.');
    expect(byVoucher(output, 3).map((text) => count(text, 'PDF guardado'))).toEqual([1, 1, 1]);
  });

  it('un lote cortado: el resumen y la vista de los procesados, y el error con Sin procesar como siempre', async () => {
    reviewBatch.mockResolvedValue([1, 2, 3, 4]);

    // El #1 y el #2 salen; el #3 falla antes de mandarlo.
    const run = await runBilling(['--cargar', batch(4)], { ...TTY, answers: [EMIT], arca: ['A', 'A', 'sin numero'] });
    const error = plain(run.stderr);

    expect(resultView().map(({ index }) => index)).toEqual([1, 2]);
    expect(plain(first(stdoutBeforeResult))).toContain('2 de 2 salieron bien.');
    expect(error).toContain('Procesados: 2 de 4.');
    expect(error).toContain('Sin procesar: #3, #4.');
    expect(run.events.at(-1)).toBe('fin: exit 1');
  });
});

describe('qué cuenta como aviso', () => {
  it('un receptor que `--guardar-cliente` saltea a propósito es un aviso, no un problema', async () => {
    // Consumidores finales sin documento: se emiten igual y no se guardan como clientes.
    const run = await runBilling(['--cargar', batch(2), '--emitir', '--guardar-cliente']);
    const output = plain(run.stdout);
    const [one, two] = byVoucher(output, 2);

    expect(beforeFirstVoucher(output, 2)).toContain('2 de 2 salieron bien.');
    expect(beforeFirstVoucher(output, 2)).toContain('2 tienen avisos: #1 y #2.');
    expect(beforeFirstVoucher(output, 2)).not.toContain('problemas');
    expect(one).toContain('es un consumidor final sin documento');
    expect(two).toContain('es un consumidor final sin documento');
    expect(run.events.at(-1)).toBe('fin: exit 0');
  });
});

describe('lo mismo en recibos y notas', () => {
  it('un lote de recibos C: el resumen arriba y cada uno con lo suyo debajo', async () => {
    const run = await runBilling(['--cargar', batch(3), '--emitir'], {
      arca: ['A', 'R', 'A'],
      config: { pdf: 'siempre' },
      shortcut: 'rc',
    });
    const output = plain(run.stdout);
    const starts = [1, 2, 3].map((index) => output.indexOf(`RECIBO C · ${index} DE 3`));

    expect(output.slice(0, starts[0])).toContain('RESULTADO DEL LOTE');
    expect(output.slice(0, starts[0])).toContain('2 de 3 salieron bien.');
    expect(output.slice(0, starts[0])).toContain('1 tuvo problemas: #2.');
    expect(starts.every((start, position) => start > (starts[position - 1] ?? -1))).toBe(true);
    expect(output.slice(starts[1], starts[2])).toContain('RECHAZADO');
    expect(output.slice(starts[2])).toContain('PDF guardado');
    expect(count(output, BANNER)).toBe(1);
  });
});

describe('la vista previa de un lote, sin terminal', () => {
  it('el banner de TESTING sale una sola vez, arriba de todos los recuadros', async () => {
    const run = await runBilling(['--cargar', batch(3), '--previsualizar']);
    const output = plain(run.stdout);

    expect(count(output, BANNER)).toBe(1);
    expect(beforeFirstVoucher(output, 3)).toMatch(BANNER);
    expect(output).not.toContain('RESULTADO DEL LOTE');
  });
});

describe('lo que no cambia', () => {
  it('con --json, aunque haya una terminal: el array de siempre, sin resumen ni vista del resultado', async () => {
    const run = await runBilling(['--cargar', batch(3), '--emitir'], { ...TTY, json: true });

    expect(reviewBatchResult).not.toHaveBeenCalled();
    expect(JSON.parse(stripAnsi(run.stdout))).toHaveLength(3);
    expect(run.stdout).not.toContain('RESULTADO DEL LOTE');
  });

  it('un comprobante suelto, en la terminal: su resultado como siempre, sin resumen', async () => {
    const run = await runBilling([...FC, '--emitir'], TTY);

    expect(reviewBatchResult).not.toHaveBeenCalled();
    expect(plain(run.stdout)).toContain('APROBADO');
    expect(plain(run.stdout)).not.toContain('RESULTADO DEL LOTE');
  });

  it('un array de uno, en la terminal: su resultado como siempre, sin resumen', async () => {
    const run = await runBilling(['--cargar', batch(1), '--emitir'], TTY);

    expect(reviewBatchResult).not.toHaveBeenCalled();
    expect(plain(run.stdout)).toContain('FACTURA C · 1 DE 1');
    expect(plain(run.stdout)).not.toContain('RESULTADO DEL LOTE');
  });
});
