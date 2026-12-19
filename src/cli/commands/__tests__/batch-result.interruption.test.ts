import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { stripAnsi } from '../../../ui';
import { REPEATED_SIGNAL_MS } from '../../interruption';

import {
  batch,
  EMIT_WITH_PDF,
  type Run,
  runBilling,
  type RunOptions,
  useEmissionSequence,
} from './emission-sequence.fixture';

/**
 * La vista del resultado de un lote y las señales: con una señal ya recibida (el lote se cortó al emitir, o mientras se
 * generaba un PDF) no se abre, porque quedaría esperando una tecla de alguien que quiso cortar; todo sale seguido y el
 * comando termina. Acá la vista no se cierra nunca: si se abriera, el test no terminaría.
 */
const reviewBatch = vi.hoisted(() => vi.fn<(...args: readonly unknown[]) => Promise<readonly number[] | false>>());
const reviewBatchResult = vi.hoisted(() => vi.fn<(...args: readonly unknown[]) => Promise<void>>());

vi.mock('../../spinner', () => ({ startSpinner: () => null }));
vi.mock('../../interactive/list-select', () => ({ listSelect: vi.fn() }));
vi.mock('../../interactive/batch-review', () => ({ reviewBatch, reviewBatchResult }));

useEmissionSequence();

const listeners = () => ({ SIGINT: process.listenerCount('SIGINT'), SIGTERM: process.listenerCount('SIGTERM') });
const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const plain = (text: string) => stripAnsi(text).replace(/[│┃║╏╎┊▎\s]+/g, ' ');

let signals = listeners();

beforeEach(() => {
  signals = listeners();
  vi.spyOn(process, 'kill').mockImplementation(() => true);
  reviewBatch.mockReset();
  reviewBatch.mockResolvedValue([1, 2, 3]);
  reviewBatchResult.mockReset();
  reviewBatchResult.mockImplementation(() => new Promise<void>(() => undefined));
});

afterEach(async () => {
  await vi.waitFor(() => expect(listeners()).toEqual(signals), { timeout: 2000 });
  vi.restoreAllMocks();
});

const TTY: RunOptions = { answers: [EMIT_WITH_PDF], tty: true };

/** Los tres recuadros, seguidos en stdout y en orden. */
function expectInSequence(run: Run, total: number): void {
  expect(reviewBatchResult).not.toHaveBeenCalled();
  expect(plain(run.stdout)).toMatch(
    new RegExp(
      `RESULTADO DEL LOTE .*${Array.from({ length: total }, (_, position) => `${position + 1} DE 3`).join('.*')}`,
    ),
  );
}

describe('con la vista previa del lote y una señal, la vista del resultado no se abre', () => {
  it('lote cortado al emitir el 2.º: los procesados seguidos, el error del lote y exit 1', async () => {
    let calls = 0;

    const run = await runBilling(['--cargar', batch(3)], {
      ...TTY,
      onArcaCall: async (method) => {
        calls += method === 'createVoucher' ? 1 : 0;

        if (method === 'createVoucher' && calls === 2) {
          process.emit('SIGINT', 'SIGINT');
          await pause(REPEATED_SIGNAL_MS + 20);
        }
      },
    });

    expectInSequence(run, 2);
    expect(run.events.at(-1)).toBe('fin: exit 1');
  });

  it('señal mientras se genera un PDF: los tres seguidos, cada uno con lo suyo, y exit 0', async () => {
    const run = await runBilling(['--cargar', batch(3)], {
      ...TTY,
      onPdfStep: (step) => {
        if (step === 'generar 43') {
          process.emit('SIGTERM', 'SIGTERM');
        }
      },
    });

    expectInSequence(run, 3);
    expect(plain(run.stdout)).toContain('Se cortó antes de generar el PDF');
    expect(run.events.at(-1)).toBe('fin: exit 0');
  });
});

it('una señal que llega con el último en curso no corta nada, pero tampoco abre la vista', async () => {
  let calls = 0;

  const run = await runBilling(['--cargar', batch(3)], {
    ...TTY,
    onArcaCall: (method) => {
      calls += method === 'createVoucher' ? 1 : 0;

      if (method === 'createVoucher' && calls === 3) {
        process.emit('SIGINT', 'SIGINT');
      }
    },
  });

  expectInSequence(run, 3);
  expect(run.events.at(-1)).toBe('fin: exit 0');
});

describe('una señal con la pregunta del PDF abierta, antes de que se escriba lo emitido', () => {
  /** Lo que estaba en stderr cuando la señal siguió su curso: en serio, ahí termina el proceso. */
  let atKill: string | undefined;
  /** Los `once` de SIGTERM del runner: la señal de la pregunta les llega (se reponen los de antes) y los consume. */
  let runnerListeners: NodeJS.SignalsListener[] = [];
  /**
   * El de when-exit (lo trae `conf`), nuevo en cada test: con la señal, termina el proceso. El de verdad termina una
   * sola vez por proceso (`exited`) y acá el proceso sigue (`kill` es falso): desde la primera señal queda puesto sin
   * hacer nada, y la pregunta no reenvía la señal porque hay otro que la ataja. Con él, que la señal siga su curso
   * dependía de lo que dejaran los tests anteriores (un eco de 500 ms todavía escuchando, o no): en el CI de Windows
   * nadie llamaba a `kill`.
   */
  const endsProcess: NodeJS.SignalsListener = (signal) => {
    process.kill(process.pid, signal);
  };

  beforeEach(async () => {
    // Que termine el eco de la señal de un test anterior: si no, se toma como del runner y se repone (en bun, que
    // devuelve la función sin el envoltorio del `once`, queda puesto para siempre).
    await pause(REPEATED_SIGNAL_MS + 20);
    runnerListeners = process.rawListeners('SIGTERM') as NodeJS.SignalsListener[];
    atKill = undefined;
    vi.mocked(process.kill).mockImplementation(() => {
      atKill ??= plain(
        vi
          .mocked(process.stderr.write)
          .mock.calls.map(([chunk]) => String(chunk))
          .join(''),
      );

      return true;
    });
    process.once('SIGTERM', endsProcess);
  });

  afterEach(() => {
    process.off('SIGTERM', endsProcess);
    runnerListeners
      .filter((listener) => !process.rawListeners('SIGTERM').includes(listener))
      .forEach((listener) => process.on('SIGTERM', listener));
  });

  it('antes de terminar dice lo emitido, con sus números', async () => {
    await runBilling(['--cargar', batch(2), '--emitir'], {
      answers: ['SIGTERM'],
      config: { pdf: 'preguntar' },
      tty: true,
    });

    expect(process.kill).toHaveBeenCalledWith(process.pid, 'SIGTERM');
    expect(atKill).toMatch(/Se emitieron: Factura C del punto de venta 3, 42 y 43\./);
  });

  it('en un lote cortado, también el error con lo que quedó sin procesar', async () => {
    let calls = 0;

    await runBilling(['--cargar', batch(3), '--emitir'], {
      answers: ['SIGTERM'],
      config: { pdf: 'preguntar' },
      onArcaCall: async (method) => {
        calls += method === 'createVoucher' ? 1 : 0;

        if (method === 'createVoucher' && calls === 2) {
          process.emit('SIGINT', 'SIGINT');
          await pause(REPEATED_SIGNAL_MS + 20);
        }
      },
      tty: true,
    });

    expect(process.kill).toHaveBeenCalledWith(process.pid, 'SIGTERM');
    expect(atKill).toMatch(/Se emitieron: Factura C del punto de venta 3, 42 y 43\./);
    expect(atKill).toContain('Sin procesar: #3');
  });

  // Sin when-exit (otro programa que use el módulo, o un Node sin `conf`): nadie más ataja la señal y la pregunta la
  // reenvía ella, porque si no el proceso no terminaría. Con la pregunta abierta se sacan los listeners que había antes
  // de correr (el falso y lo que hubiera de otros tests, que la emisión vuelve a poner al empezar): queda solo el suyo.
  it('sin nadie más que ataje la señal, la reenvía ella, con lo emitido ya escrito', async () => {
    process.off('SIGTERM', endsProcess);

    const before = process.rawListeners('SIGTERM') as NodeJS.SignalsListener[];

    await runBilling(['--cargar', batch(2), '--emitir'], {
      answers: ['SIGTERM'],
      config: { pdf: 'preguntar' },
      onEvent: (text) => {
        // La de un lote: «¿Generamos los PDFs de los 2 comprobantes?».
        if (text.startsWith('pregunta: ¿Generamos los PDF')) {
          before.forEach((listener) => process.off('SIGTERM', listener));
        }
      },
      tty: true,
    });

    expect(process.kill).toHaveBeenCalledWith(process.pid, 'SIGTERM');
    expect(atKill).toMatch(/Se emitieron: Factura C del punto de venta 3, 42 y 43\./);
  });
});
