import { describe, expect, it, vi } from 'vitest';

import { billingAnswer } from '../../../testing/arca-answers';
import { fakeBillingGateway } from '../../../testing/arca-gateways';
import {
  failingVoucherRecordStore,
  fakeVoucherRecordStore,
  LASTING_REASONS,
  LOCAL_DATA_REASONS,
} from '../../../testing/voucher-record-stores';
import { BatchEmissionError } from '../../emission/batch.errors';
import { EmissionUncertainError } from '../../emission/emission.errors';
import { LocalDataError } from '../../local-data/local-data-error';
import type { VoucherRecordStore } from '../../vouchers/voucher-record-store';
import { emitBilling, type EmitBillingOptions, planBillingEmission } from '../billing.emission';
import { previewBilling } from '../billing.preview';
import { billingCommandSchema } from '../billing.schemas';
import type { BillingExecutionResult } from '../billing.types.internal';

/**
 * LIBRO-1 PR 2 (diseño 2.1 y 2.3): `emitBilling` guarda en la base local cada comprobante con CAE apenas ARCA contesta,
 * y un guardado que falla nunca cambia la emisión. Con una base falsa (`src/testing/voucher-record-stores.ts`).
 * Lo que pasó al guardar vuelve en `localRecord` de cada resultado.
 */

const localRecordOf = (result: BillingExecutionResult | undefined) => result?.localRecord;

const runtime = {
  config: { emisor: {}, verificarFce: false },
  cuit: 20111111112,
  environment: 'testing' as const,
  pointOfSale: 3,
};
const clock = { now: () => new Date('2026-11-18T15:00:00.000Z') };

/** Cómo contesta ARCA a cada uno: con CAE, rechazado o sin respuesta (incierto). */
type Answer = 'A' | 'incierta' | 'R';

interface Entry {
  readonly answer?: Answer;
  /** Queda en vista previa: no se emite. */
  readonly preview?: boolean;
  /** `--condicion-venta`; `null` es "sin condición" (`--sin-condicion-venta`). */
  readonly saleCondition?: string | null;
}

/** El CAE del número `n`: distinto en cada comprobante del lote. */
const caeOf = (numero: number) => `751234567890${String(numero).padStart(2, '0')}`;

/** Emite facturas C de $ 1.000, $ 2.000, etc., con un ARCA que anota en `calls`. */
async function emit(
  entries: readonly Entry[],
  options: Partial<Pick<EmitBillingOptions, 'abandoned'>> & {
    readonly calls?: string[];
    /** Lo de la config que se suma a la de `runtime`. */
    readonly config?: Partial<EmitBillingOptions['runtime']['config']>;
    readonly records?: VoucherRecordStore;
  } = {},
) {
  const { calls = [], config, records, ...interruption } = options;
  const runtimeWith = { ...runtime, config: { ...runtime.config, ...config } };
  const inputs = entries.map(({ preview = false, saleCondition }, position) =>
    billingCommandSchema.parse({
      concept: 'servicios',
      documentType: 'consumidor-final',
      emit: !preview,
      ivaCondition: 'consumidor-final',
      saleCondition,
      shortcut: 'fc',
      totalAmount: 1000 * (position + 1),
    }),
  );
  const plan = {
    inputIndexes: inputs.map((_input, position) => position + 1),
    inputs,
    invalidItems: [],
    isBatch: inputs.length > 1,
    total: inputs.length,
  };
  const items = await previewBilling({
    clock,
    gateways: {
      billing: { getQuotation: vi.fn() },
      fce: { getObligation: vi.fn() } as never,
      fceRegistry: { getVoucherState: vi.fn() },
      history: { getLastNumber: vi.fn(), getVoucher: vi.fn() },
      padron: { getTaxpayer: vi.fn() },
    },
    plan,
    runtime: runtimeWith,
  });
  const answers = entries.filter(({ preview }) => !preview).map(({ answer = 'A' }) => answer);
  let next = 42;
  const emitOptions: EmitBillingOptions = {
    clock,
    gateway: fakeBillingGateway({
      createVoucher: async ({ ImpTotal }) => {
        const answer = answers.shift() ?? 'A';
        const numero = next;

        calls.push(`emitir ${ImpTotal}`);

        if (answer === 'incierta') {
          throw new Error('socket hang up');
        }

        next += answer === 'A' ? 1 : 0;

        return billingAnswer({
          cae: answer === 'A' ? caeOf(numero) : '',
          caeFchVto: answer === 'A' ? '20261130' : '',
          response: {
            FeDetResp: { FECAEDetResponse: [{ CbteDesde: numero, CbteHasta: numero, Resultado: answer }] },
          },
        });
      },
      getNextVoucherNumber: async () => next,
    }),
    items: planBillingEmission(items),
    records,
    runtime: runtimeWith,
    scope: plan,
    ...interruption,
  };

  return emitBilling(emitOptions);
}

describe('emitBilling guarda lo emitido (LIBRO-1 PR 2)', () => {
  it('guarda el comprobante con CAE, con lo que mandó ARCLI y lo que contestó ARCA', async () => {
    const records = fakeVoucherRecordStore();
    const { results } = await emit([{}], { records });

    expect(records.saved).toEqual([
      expect.objectContaining({
        cae: caeOf(42),
        caeVencimiento: '2026-11-30',
        detalleCompleto: true,
        fecha: '2026-11-18',
        fuente: 'emitido',
        numero: 42,
        puntoVenta: 3,
        servicio: 'wsfe',
        tipo: 11,
        totalCentavos: 100_000,
      }),
    ]);
    // Uno suelto no lleva lote.
    expect(records.saved[0]?.loteId).toBeUndefined();
    expect(localRecordOf(results[0])).toMatchObject({ kind: 'saved' });
  });

  it('guarda después de que ARCA contestó y antes de seguir con el próximo', async () => {
    const calls: string[] = [];
    const records = fakeVoucherRecordStore((record) => {
      calls.push(`guardar ${record.numero}`);

      return { kind: 'saved' };
    });

    await emit([{}, {}], { calls, records });

    expect(calls).toEqual(['emitir 1000', 'guardar 42', 'emitir 2000', 'guardar 43']);
  });

  it('en un lote, la vista previa, el rechazo y el incierto no se guardan; lo que tiene CAE sí', async () => {
    const records = fakeVoucherRecordStore();
    const outcome = await emit([{}, { preview: true }, { answer: 'R' }, {}, { answer: 'incierta' }], { records });

    expect(records.saved.map(({ cae }) => cae)).toEqual([caeOf(42), caeOf(43)]);
    expect(outcome.results.map((result) => result.dryRun)).toEqual([false, true, false, false]);
    expect('error' in outcome && outcome.error).toBeInstanceOf(BatchEmissionError);
  });

  // Lo que va en el PDF y ARCA no tiene: el emisor de la config de ese momento (una mudanza después no cambia lo
  // guardado) y la condición de venta, la de la entrada o la de la config. En un lote, cada uno.
  it('guarda con cada uno el emisor de la config y la condición de venta, también en un lote', async () => {
    const records = fakeVoucherRecordStore();
    const emisor = {
      condicionIva: 'responsable-monotributo' as const,
      domicilio: 'Calle 123, Ciudad',
      iibb: '901-123456-7',
      inicioActividades: '20200301',
      razonSocial: 'Empresa de Prueba SA',
    };

    await emit([{ saleCondition: 'transferencia' }, {}, { saleCondition: null }], {
      config: { condicionVenta: 'contado', emisor },
      records,
    });

    expect(records.saved.map(({ extras }) => extras)).toEqual(
      Array.from({ length: 3 }, () => ({ 'arcli.emisor': { ...emisor, inicioActividades: '2020-03-01' } })),
    );
    expect(records.saved.map(({ condicionVenta }) => condicionVenta)).toEqual(['transferencia', 'contado', undefined]);
  });

  // El `lote_id` lo fija el test del comando (local-records.command.test.ts): el diseño no dice si lo arma el núcleo
  // o el CLI.
});

describe('emitBilling: si guardar falla, la emisión no cambia (LIBRO-1 PR 2)', () => {
  /** Lo que sale sin base: con la base fallando tiene que ser lo mismo, salvo `localRecord`. */
  const withoutLocalRecord = (results: readonly BillingExecutionResult[]) =>
    results.map(({ localRecord: _localRecord, ...rest }) => rest);

  it.each(LOCAL_DATA_REASONS)('%s: mismo resultado, sin error, y el guardado dice por qué', async (reason) => {
    const records = failingVoucherRecordStore(reason);
    const outcome = await emit([{}], { records });
    const plain = await emit([{}]);

    expect(records.saved).toHaveLength(1);
    expect(outcome).not.toHaveProperty('error');
    expect(withoutLocalRecord(outcome.results)).toEqual(withoutLocalRecord(plain.results));
    expect(outcome.results[0]?.response.cae).toBe(caeOf(42));
    expect(localRecordOf(outcome.results[0])).toMatchObject({ kind: 'failed', reason });
  });

  it('un error que no es de la base tampoco corta ni cambia la emisión', async () => {
    const records = fakeVoucherRecordStore(() => {
      throw new TypeError("Cannot read properties of undefined (reading 'run')");
    });
    const outcome = await emit([{}, {}], { records });

    expect(records.saved).toHaveLength(2);
    expect(outcome).not.toHaveProperty('error');
    expect(outcome.results.map((result) => result.response.cae)).toEqual([caeOf(42), caeOf(43)]);
    expect(localRecordOf(outcome.results[0])).toMatchObject({ kind: 'failed' });
  });

  it.each(LASTING_REASONS)(
    '%s en un lote: no se vuelve a intentar en esta corrida y el resto queda salteado con esa razón',
    async (reason) => {
      const records = failingVoucherRecordStore(reason);
      const outcome = await emit([{}, {}, {}], { records });

      expect(records.saved).toHaveLength(1);
      expect(outcome).not.toHaveProperty('error');
      expect(outcome.results.map((result) => result.response.cae)).toEqual([caeOf(42), caeOf(43), caeOf(44)]);
      expect(outcome.results.map(localRecordOf)).toEqual([
        expect.objectContaining({ kind: 'failed', reason }),
        expect.objectContaining({ kind: 'skipped', reason }),
        expect.objectContaining({ kind: 'skipped', reason }),
      ]);
    },
  );

  it('dañada no corta el lote: se repone al próximo intento (no está en la lista del diseño 2.1.4)', async () => {
    const records = fakeVoucherRecordStore((_record, position) => {
      if (position === 0) {
        throw new LocalDataError('damaged', 'base falsa: damaged');
      }

      return { kind: 'saved' };
    });
    const outcome = await emit([{}, {}], { records });

    expect(records.saved).toHaveLength(2);
    expect(outcome.results.map(localRecordOf)).toEqual([
      expect.objectContaining({ kind: 'failed', reason: 'damaged' }),
      expect.objectContaining({ kind: 'saved' }),
    ]);
  });

  it('lo que pasó además al guardar (dañada repuesta, copia que falló) vuelve en el resultado', async () => {
    const records = fakeVoucherRecordStore(() => ({
      backupFailed: { reason: 'disk-full' },
      kind: 'saved',
      recovered: { restoredFrom: 'copias/comprobantes-2026-11-17.db', setAside: 'comprobantes.danada-1.db' },
    }));
    const { results } = await emit([{}], { records });

    expect(localRecordOf(results[0])).toMatchObject({
      backupFailed: { reason: 'disk-full' },
      kind: 'saved',
      recovered: { restoredFrom: 'copias/comprobantes-2026-11-17.db', setAside: 'comprobantes.danada-1.db' },
    });
  });
});

describe('emitBilling: Ctrl+C mientras se guarda (LIBRO-1 PR 2, diseño 2.1.1 y riesgo 3)', () => {
  /** Una base que tarda: se abandona la emisión mientras guarda, y el guardado termina después. */
  function abandonedWhileSaving() {
    let abandon: () => void = () => undefined;
    const abandoned = new Promise<void>((resolve) => {
      abandon = resolve;
    });
    const records = fakeVoucherRecordStore(async () => {
      abandon();
      await new Promise((resolve) => setTimeout(resolve, 20));

      return { kind: 'saved' };
    });

    return { abandoned, records };
  }

  it('uno suelto con CAE sigue emitido: no es EMISSION_UNCERTAIN ni un error', async () => {
    const { abandoned, records } = abandonedWhileSaving();
    const outcome = await emit([{}], { abandoned, records });

    expect(records.saved).toHaveLength(1);
    expect(outcome).not.toHaveProperty('error');
    expect(outcome.results.map((result) => result.response.cae)).toEqual([caeOf(42)]);
  });

  it('el guardado se deja de esperar: queda sin guardar, interrumpido (decisión 3)', async () => {
    const { abandoned, records } = abandonedWhileSaving();
    const { results } = await emit([{}], { abandoned, records });

    expect(localRecordOf(results[0])).toEqual({ kind: 'failed', reason: 'interrupted' });
  });

  it('en un lote, el que tenía CAE queda emitido y el corte no lo marca sin confirmar', async () => {
    const { abandoned, records } = abandonedWhileSaving();
    const outcome = await emit([{}, {}], { abandoned, records });

    expect(records.saved).toHaveLength(1);
    expect(outcome.results.map((result) => result.response.cae)).toEqual([caeOf(42)]);

    const error = 'error' in outcome ? outcome.error : undefined;

    expect(error).not.toBeInstanceOf(EmissionUncertainError);
    // Si se corta, es antes de enviar el segundo: el primero figura como emitido.
    expect((error as BatchEmissionError | undefined)?.details ?? {}).not.toHaveProperty('sinConfirmar');
  });
});
