import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { VoucherRequest } from '../../modules/billing/voucher-request';
import type { ExportVoucherPayload } from '../../modules/export/export.types';
import { exportRow, readExport, readWsfe, wsfeRow } from '../../modules/pending/__tests__/voucher-match.fixtures';
import { discardPending } from '../../modules/pending/pending-discard';
import type { NewPending } from '../../modules/pending/pending-store';
import { SENDING_EXPIRES_MS } from '../../modules/pending/pending-times';
import { createLocalRecorder } from '../../modules/vouchers/voucher-record-saving';
import type { StoredVoucherRecord } from '../../modules/vouchers/voucher-record-store';
import { openSqlitePendingStore, openSqliteVoucherRecordStore } from '../../services/data';
import { memoryPendingStore } from '../../testing/pending-stores';
import { findSavedByCae } from '../../testing/voucher-record-stores';
import { createProgram } from '../program';

import { ARCA_REQUEST_CASES } from './arca-request.fixture';
import { answerAssociated, CLOCK_CONFIG, sdk, setClock, useClockFixture } from './clock.fixture';

/**
 * Lo que `pendientes descartar` guarda de uno que ARCA sí emitió es lo mismo que habría guardado la emisión: se emite con el
 * comando de verdad, y la misma venta se recupera desde lo que quedó en la cola, como si la respuesta no hubiera llegado.
 *
 * Puede faltar solo lo que sale de una tabla de ARCA: en la E, los nombres de la moneda, las unidades y el CUIT del país.
 * El PDF los completa al generarse (`missingPrintedNames`).
 */

vi.mock('@arcasdk/core', async (original) =>
  (await import('./clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);

const profile = useClockFixture();
const NOW = new Date('2026-11-10T15:00:00Z');
const EMISOR = { razonSocial: 'Emisor de Prueba' };

beforeEach(() => {
  profile.writeConfig(profile.configWith(profile.healthy, { ...CLOCK_CONFIG, emisor: EMISOR }));
  setClock(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

const location = (dataDirectory: string) =>
  ({ clock: { now: () => new Date() }, cuit: '20123456786', dataDirectory, version: '0.0.0-test' }) as const;
const vouchersIn = (dataDirectory: string) =>
  openSqliteVoucherRecordStore({ ...location(dataDirectory), backups: { enabled: false }, environment: 'testing' });

/** Lo que se emitió y su fila en la cola, como quedó antes de mandarlo. */
async function emit(args: readonly string[]) {
  await createProgram().parseAsync(['node', 'arcli', ...args, '--emitir', '--json']);

  const [row] = await openSqlitePendingStore({
    ...location(profile.configDirectory),
    environment: 'testing',
    onRecovered: () => undefined,
    onTablesRestored: () => undefined,
  }).findByStart('');
  const { atajo, cae, contexto, entrada, origen, puntoVenta, receptor, servicio, solicitud, tipo } = row!;

  return {
    cae: cae!,
    pending: { atajo, contexto, entrada, origen, puntoVenta, receptor, servicio, solicitud, tipo } as NewPending,
    saved: await findSavedByCae(vouchersIn(profile.configDirectory), cae!),
  };
}

/** La misma venta sin respuesta, que ARCA tiene: lo que guarda `descartar`. */
async function recover(pending: NewPending, cae: string) {
  const directory = profile.temporaryDirectory('arcli-recuperado-');
  let now = NOW.getTime();
  const store = memoryPendingStore({ now: () => new Date(now) });
  const created = await store.create(pending);

  await store.record(created, { error: { texto: 'socket hang up' }, hecho: 'sin-respuesta' });
  now += SENDING_EXPIRES_MS + 1000;

  const result = await discardPending((await store.find(created.id))!, {
    clock: { now: () => new Date(now) },
    emisor: EMISOR,
    exportHistory: {
      getVoucher: async () => {
        const sent = created.solicitud as ExportVoucherPayload;

        return readExport(sent, { ...exportRow(sent), Cae: cae, Fch_venc_Cae: '20261121' });
      },
    },
    history: {
      getVoucher: async () => {
        const sent = created.solicitud as VoucherRequest;

        return readWsfe(sent, { ...wsfeRow(sent), CodAutorizacion: cae, FchVto: '20261121' });
      },
    },
    recorder: createLocalRecorder(vouchersIn(directory)),
    store,
  });

  expect(result).toMatchObject({ cae, kind: 'ya-emitido', recovered: { report: { kind: 'saved' } } });

  return findSavedByCae(vouchersIn(directory), cae);
}

const FROM_ARCA_TABLES = ['cuitPais', 'moneda', 'unidades'];

/** Sin los nombres que solo trae una tabla de ARCA. */
function comparable(record: StoredVoucherRecord | undefined) {
  const { extras = {}, ...rest } = record!;
  const names = Object.entries((extras['arcli.exportacion'] ?? {}) as Record<string, unknown>);

  return {
    ...rest,
    extras: {
      ...extras,
      'arcli.exportacion': Object.fromEntries(names.filter(([name]) => !FROM_ARCA_TABLES.includes(name))),
    },
  };
}

const OWN_DATA = ['--descripcion', 'Trabajos de noviembre', '--condicion-venta', 'Contado'];

describe('lo recuperado de la cola, igual a lo que guarda la emisión', () => {
  it.each(ARCA_REQUEST_CASES.map(([name, args, associated = {}]) => [name, args, associated] as const))(
    '%s',
    async (_name, args, associated) => {
      answerAssociated(associated);

      const isExport = ['fe', 'nce', 'nde'].includes(args[0]!);
      const { cae, pending, saved } = await emit(isExport ? args : [...args, ...OWN_DATA]);

      expect(sdk.wsfe.createVoucher.mock.calls.length + sdk.wsfex.authorize.mock.calls.length).toBe(1);
      expect(saved).toMatchObject({ cae });
      expect(comparable(await recover(pending, cae))).toEqual(comparable(saved));
    },
  );

  it('una nota de la E guarda la fecha del asociado que dio ARCA, no la que se escribió', async () => {
    const path = join(profile.configDirectory, 'nota.json');

    writeFileSync(
      path,
      JSON.stringify({ comprobanteAsociado: { fecha: '2026-10-01', numero: 1, puntoVenta: 3 }, montoTotal: 500 }),
    );

    const { cae, pending, saved } = await emit(['nce', '--cargar', path]);
    const recovered = await recover(pending, cae);

    expect(pending.entrada).toMatchObject({ comprobanteAsociado: { fecha: '2026-10-01' } });

    expect(saved?.extras).toMatchObject({ 'arcli.exportacion': { asociadoFecha: '2026-10-30' } });
    expect(recovered?.extras).toMatchObject({ 'arcli.exportacion': { asociadoFecha: '2026-10-30' } });
  });
});
