import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { VoucherRecordStore } from '../../../modules/vouchers/voucher-record-store';
import { fakeVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { stripAnsi } from '../../../ui';
import { guardEmission, REPEATED_SIGNAL_MS } from '../../interruption';

import { batch, emissionCalls, FC, type Run, runBilling, useEmissionSequence } from './emission-sequence.fixture';

/**
 * LIBRO-1 PR 2 (decisión 3 y su revisión): Ctrl+C mientras se guarda en esta computadora lo que ARCA ya autorizó. La
 * primera señal avisa que se está guardando (ARCA ya contestó); la segunda deja de esperar el guardado y corta como
 * cualquier corte de ARQ-11 con lo emitido ya entregado: el CAE y el aviso de no guardado se ven, no se genera el PDF
 * ni se emite el siguiente del lote, y la señal se reenvía al proceso. Nunca `EMISSION_UNCERTAIN`.
 */
vi.mock('../../spinner', () => ({ startSpinner: () => null }));
vi.mock('../../interactive/list-select', () => ({ listSelect: vi.fn() }));

/** Si está, abre esta base en lugar de la de verdad. */
const data = vi.hoisted(() => ({ store: undefined as undefined | (() => VoucherRecordStore) }));

vi.mock('../../../services/data', async (original) => {
  const actual = await original<typeof import('../../../services/data')>();

  return {
    ...actual,
    openSqliteVoucherRecordStore: (options: Parameters<typeof actual.openSqliteVoucherRecordStore>[0]) =>
      data.store?.() ?? actual.openSqliteVoucherRecordStore(options),
  };
});

useEmissionSequence();

beforeEach(() => {
  // Tras la segunda señal el comando se la reenvía a sí mismo: acá no tiene que matar al worker.
  vi.spyOn(process, 'kill').mockImplementation(() => true);
});

afterEach(async () => {
  data.store = undefined;
  vi.restoreAllMocks();
  // Otra emisión suelta lo que la anterior todavía escucha por el eco.
  await guardEmission({ json: true, onCut: () => undefined }, async () => ({ results: [] }));
});

const CAE = '75123456789012';
const DO_NOT_REPEAT = /No (lo|los) vuelvas a emitir/;
const SAVING_NOTICE = /ARCA ya confirmó la emisión: estamos guardándola en esta computadora/;

const plain = (text: string) => stripAnsi(text).replace(/[│┃║╏╎┊▎\s]+/g, ' ');

/**
 * Una base que, en el primer guardado, recibe `signals` Ctrl+C separados (cuentan por separado) y después tarda: con
 * dos, el guardado se deja de esperar antes de que termine.
 */
function storeInterruptedWith(signals: number): () => VoucherRecordStore {
  const store = fakeVoucherRecordStore(async (_record, position) => {
    if (position === 0) {
      const now = Math.floor(performance.now());
      const clock = vi.spyOn(performance, 'now');

      for (let sent = 0; sent < signals; sent += 1) {
        clock.mockReturnValue(now + sent * REPEATED_SIGNAL_MS);
        process.emit('SIGINT', 'SIGINT');
        await new Promise((resolve) => setTimeout(resolve, 5));
      }

      clock.mockRestore();
      await new Promise((resolve) => setTimeout(resolve, 200));
    }

    return { kind: 'saved' };
  });

  return () => store;
}

const pdfSteps = (run: Run) => run.events.filter((text) => text.startsWith('PDF'));

describe('dos Ctrl+C mientras se guarda: corta como ARQ-11 con lo emitido entregado', () => {
  it('uno suelto, con pdf siempre: CAE y aviso, sin PDF y con la señal reenviada', async () => {
    data.store = storeInterruptedWith(2);

    const run = await runBilling([...FC, '--emitir'], { config: { pdf: 'siempre' } });

    expect(run.events.some((text) => text.includes('EMISSION_UNCERTAIN'))).toBe(false);
    expect(run.events).toContain('salida: CAE');
    expect(pdfSteps(run)).toEqual([]);
    expect(plain(run.stderr)).toMatch(DO_NOT_REPEAT);
    expect(plain(run.stderr)).toMatch(/se cortó mientras se guardaba/);
    expect(process.kill).toHaveBeenCalledWith(process.pid, 'SIGINT');
  });

  it('con --json: guardadoLocal interrumpido y la señal reenviada', async () => {
    data.store = storeInterruptedWith(2);

    const run = await runBilling([...FC, '--emitir'], { json: true });

    expect(JSON.parse(run.stdout)).toMatchObject({
      cae: CAE,
      estado: 'aprobado',
      guardadoLocal: { guardado: false, motivo: 'interrumpido' },
    });
    expect(process.kill).toHaveBeenCalledWith(process.pid, 'SIGINT');
  });

  it('en un lote: no se emite el siguiente, y el primero sale con su CAE', async () => {
    data.store = storeInterruptedWith(2);

    const run = await runBilling(['--cargar', batch(2), '--emitir'], { json: true });
    const [first] = JSON.parse(run.stdout) as Array<Record<string, unknown>>;

    expect(emissionCalls(run).filter((text) => text.startsWith('ARCA createVoucher'))).toHaveLength(1);
    expect(first).toMatchObject({ cae: CAE, guardadoLocal: { guardado: false, motivo: 'interrumpido' } });
    expect(run.events.some((text) => text.includes('EMISSION_UNCERTAIN'))).toBe(false);
    expect(process.kill).toHaveBeenCalledWith(process.pid, 'SIGINT');
  });
});

describe('una Ctrl+C mientras se guarda', () => {
  it('avisa que ARCA ya confirmó y que se está guardando, no que espera a ARCA', async () => {
    data.store = storeInterruptedWith(1);

    const run = await runBilling([...FC, '--emitir']);

    expect(plain(run.stderr)).toMatch(SAVING_NOTICE);
    expect(plain(run.stderr)).not.toMatch(/Esperamos a que ARCA conteste/);
    expect(plain(run.stderr)).not.toMatch(DO_NOT_REPEAT);
  });
});
