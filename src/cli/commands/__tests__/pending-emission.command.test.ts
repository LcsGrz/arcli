import { existsSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { VoucherShortcut } from '../../../modules/billing/billing.types';
import { VOUCHER_KIND_MAP } from '../../../modules/billing/voucher-kind-map';
import { EXPORT_VOUCHER_KINDS, isExportNote } from '../../../modules/export/export.kinds';
import { LocalDataError } from '../../../modules/local-data/local-data-error';
import { emissionPending } from '../../../modules/pending/__tests__/pending-store.fixtures';
import type { PendingStore } from '../../../modules/pending/pending-store';
import type { SqlitePendingStoreOptions } from '../../../services/data';
import { pendingDatabaseFile, type PendingRow, readPendingRows } from '../../../testing/pending-database';
import { observedPendingStore, type PendingStoreHooks } from '../../../testing/pending-stores';
import { stripAnsi } from '../../../ui';
import { argsForKind } from '../../__tests__/voucher-args.fixture';

import {
  batch,
  caeFor,
  CLIENT_CUIT,
  configDirectory,
  E_NOTE,
  FC,
  FE,
  type Run,
  runBilling,
  runExport,
  type RunOptions,
  useEmissionSequence,
  writeInput,
} from './emission-sequence.fixture';

/**
 * La venta guardada antes de mandarla a ARCA, por los comandos: cada familia, en testing y en producción, con la base de
 * verdad (`pendientes.db`), que se lee en el momento en que ARCA (falso) recibe la solicitud. Los estados y las fallas,
 * por familia de servicio, en src/modules/pending/__tests__/pending-emission.test.ts.
 *
 * Se supone que el CLI abre la cola con `openSqlitePendingStore` del paquete de datos, como la base de comprobantes: las
 * fallas se simulan ahí.
 */
vi.mock('../../spinner', () => ({ startSpinner: () => null }));
vi.mock('../../interactive/list-select', () => ({ listSelect: vi.fn() }));

/** Si está, abre esta cola en lugar de la de verdad. */
const data = vi.hoisted(() => ({
  pending: undefined as undefined | ((options: SqlitePendingStoreOptions) => PendingStore),
}));

vi.mock('../../../services/data', async (original) => {
  const actual = await original<typeof import('../../../services/data')>();

  return {
    ...actual,
    openSqlitePendingStore: (options: SqlitePendingStoreOptions) =>
      data.pending?.(options) ?? actual.openSqlitePendingStore(options),
  };
});

useEmissionSequence();

afterEach(() => {
  data.pending = undefined;
});

const CUIT = '20111111112';
const CAE = '75123456789012';
const ENVIRONMENTS = ['testing', 'produccion'] as const;

type Environment = (typeof ENVIRONMENTS)[number];

const location = (environment: Environment = 'testing') =>
  ({ cuit: CUIT, dataDirectory: configDirectory(), environment }) as const;
const rows = (environment?: Environment) => readPendingRows(location(environment));
const states = (saved = rows()) => saved.map(({ estado, motivo }) => (motivo ? `${estado} (${motivo})` : estado));
const plain = (text: string) => stripAnsi(text).replace(/[│┃║╏╎┊▎\s]+/g, ' ');

/** Lo guardado en `environment` cada vez que ARCA recibió una solicitud. */
function watchSendings(environment: Environment = 'testing') {
  const sendings: Array<readonly PendingRow[]> = [];
  const onArcaCall = (method: string) => {
    if (method === 'createVoucher' || method === 'authorize') {
      sendings.push(rows(environment));
    }
  };

  return { onArcaCall, sendings };
}

interface Family {
  readonly name: string;
  readonly run: (options: RunOptions) => Promise<Run>;
  readonly servicio: string;
  readonly tipo: number;
}

const FAMILIES: readonly Family[] = [
  ...Object.values(VOUCHER_KIND_MAP).map((kind) => {
    const [shortcut, ...args] = argsForKind(kind, CLIENT_CUIT);
    const issued =
      kind.isElectronicCredit || kind.letter === 'a' ? { documentNumber: CLIENT_CUIT, documentTypeCode: 80 } : {};

    return {
      name: kind.shortcut,
      run: (options: RunOptions) =>
        runBilling([...args, '--emitir'], { ...options, issued, shortcut: shortcut as VoucherShortcut }),
      servicio: 'wsfe',
      tipo: kind.arcaType,
    };
  }),
  ...EXPORT_VOUCHER_KINDS.map((kind) => ({
    name: kind.shortcut,
    run: (options: RunOptions) => runExport([...(isExportNote(kind) ? E_NOTE : FE), '--emitir'], { ...options, kind }),
    servicio: 'wsfex',
    tipo: kind.arcaType,
  })),
];

describe('cada familia, por comando', () => {
  it.each(FAMILIES)(
    '$name: al mandarla ya está guardada, en la base de su entorno y no en la otra',
    async ({ name, run, servicio, tipo }) => {
      for (const environment of ENVIRONMENTS) {
        const { onArcaCall, sendings } = watchSendings(environment);
        const { sent } = await run({ environment, json: true, onArcaCall });

        expect(sendings, environment).toMatchObject([
          [
            {
              atajo: name,
              estado: 'enviando',
              numero: 42,
              origen: 'emision',
              punto_venta: 3,
              servicio,
              // Como JSON: un campo opcional sin valor no se manda ni se guarda.
              solicitud: JSON.parse(JSON.stringify(sent[0])),
              tipo_arca: tipo,
            },
          ],
        ]);
        expect(rows(environment)).toMatchObject([{ cae: CAE, estado: 'emitido', numero: 42 }]);

        if (environment === 'testing') {
          expect(existsSync(pendingDatabaseFile(location('produccion')))).toBe(false);
        }
      }

      expect(rows('testing')).toHaveLength(1);
    },
  );
});

describe('los textos de la E: la fila tiene lo mismo que se manda', () => {
  const texts = ['--receptor-nombre', 'Łódź O’Neill', '--receptor-domicilio', '5–7 “Main” St'];
  const invoice = {
    items: [{ cantidad: 1, descripcion: 'Children’s books', precioUnitario: 1500 }],
    codigoMoneda: 'PES',
    paisDestino: 212,
    receptorDomicilio: '5–7 “Main” St',
    receptorNombre: 'Łódź O’Neill',
  };

  it.each([
    ['fe', () => [...FE.slice(4), ...texts]],
    ['fe por --cargar', () => ['--cargar', writeInput(invoice)]],
    ['nce', () => [...E_NOTE, ...texts]],
    ['nde', () => [...E_NOTE, ...texts]],
  ] as const)('%s', async (name, args) => {
    const kind = EXPORT_VOUCHER_KINDS.find(({ shortcut }) => name.startsWith(shortcut));
    const { onArcaCall, sendings } = watchSendings();
    const { sent } = await runExport([...args(), '--emitir'], { json: true, kind, onArcaCall });

    expect(sent).toMatchObject([{ Cliente: "Łódź O'Neill", Domicilio_cliente: '5-7 "Main" St' }]);
    expect(sendings).toMatchObject([
      [{ estado: 'enviando', receptor: "Łódź O'Neill", solicitud: JSON.parse(JSON.stringify(sent[0])) }],
    ]);
  });
});

describe('por --cargar', () => {
  it('uno solo de A, B y C: guarda lo que se cargó', async () => {
    const { onArcaCall, sendings } = watchSendings();
    const file = writeInput({
      concepto: 'servicios',
      descripcion: 'Clases de noviembre',
      ivaReceptor: 'consumidor-final',
      montoTotal: 1000,
      receptorNombre: 'Ana Ficticia',
    });

    await runBilling(['--cargar', file, '--emitir'], { json: true, onArcaCall });

    expect(sendings).toMatchObject([
      [
        {
          entrada: {
            concepto: 'servicios',
            descripcion: 'Clases de noviembre',
            montoTotal: 1000,
            receptorNombre: 'Ana Ficticia',
          },
          estado: 'enviando',
          lote_id: null,
        },
      ],
    ]);
  });

  it('la E: guarda lo que se cargó y su Id de solicitud', async () => {
    const { onArcaCall, sendings } = watchSendings();
    const item = { cantidad: 1, descripcion: 'Consultoría', precioUnitario: 1500 };
    const file = writeInput({
      codigoMoneda: 'PES',
      items: [item],
      paisDestino: 212,
      receptorDomicilio: '123 Main St',
      receptorNombre: 'ACME LLC',
    });

    await runExport(['--cargar', file, '--emitir'], { json: true, onArcaCall });

    expect(sendings).toMatchObject([
      [{ entrada: { items: [item], receptorNombre: 'ACME LLC' }, estado: 'enviando', id_solicitud: 8 }],
    ]);
  });

  it('un lote: una fila por comprobante, recién al mandarlo, con el mismo lote', async () => {
    const { onArcaCall, sendings } = watchSendings();

    await runBilling(['--cargar', batch(4), '--emitir'], {
      arca: ['A', 'R', 'incierta'],
      distinctCaes: true,
      json: true,
      onArcaCall,
    });

    const [first] = rows();

    expect(sendings.map((saved) => states(saved))).toEqual([
      ['enviando'],
      ['emitido', 'enviando'],
      ['emitido', 'descartado (rechazado)', 'enviando'],
    ]);
    // El 4.º no se llegó a mandar.
    expect(states()).toEqual(['emitido', 'descartado (rechazado)', 'sin-confirmar']);
    expect(first?.lote_id).toEqual(expect.any(String));
    expect(rows().map(({ lote_id: id, lote_orden: orden }) => [id, orden])).toEqual(
      [1, 2, 3].map((orden) => [first?.lote_id, orden]),
    );
  });
});

describe('sin confirmar', () => {
  it.each([
    ['fc', (options: RunOptions) => runBilling([...FC, '--emitir'], options)],
    ['fe', (options: RunOptions) => runExport([...FE, '--emitir'], options)],
  ] as const)('%s: ya está guardado cuando sale EMISSION_UNCERTAIN', async (_name, run) => {
    let atError: string[] | undefined;
    const { events } = await run({
      arca: ['incierta'],
      json: true,
      onEvent: (text) => {
        if (text === 'error: EMISSION_UNCERTAIN') {
          atError = states();
        }
      },
    });

    expect(events).toContain('error: EMISSION_UNCERTAIN');
    expect(atError).toEqual(['sin-confirmar']);
  });
});

// Ya pasan: fijan lo que no tiene que empezar a guardar.
describe('lo que no se manda no crea la base', () => {
  const INVALID_DATE = ['--fecha', '01/01/2026'];

  it.each<[string, () => Promise<Run>]>([
    ['--previsualizar', () => runBilling([...FC, '--previsualizar'])],
    ['--previsualizar en la E', () => runExport([...FE, '--previsualizar'])],
    ['--revisar', () => runBilling(['--cargar', batch(2), '--revisar'], { json: true })],
    ['--revisar en la E', () => runExport([...FE, '--revisar'], { json: true })],
    ['un dato inválido', () => runBilling([...FC, ...INVALID_DATE, '--emitir'])],
    ['un dato inválido en la E', () => runExport([...FE, ...INVALID_DATE, '--emitir'])],
    ['falla el pedido del número', () => runBilling([...FC, '--emitir'], { arca: ['sin numero'] })],
    ['falla el pedido del número en la E', () => runExport([...FE, '--emitir'], { arca: ['sin numero'] })],
  ])('%s', async (_name, run) => {
    const { sent } = await run();

    expect(sent).toEqual([]);
    expect(existsSync(pendingDatabaseFile(location()))).toBe(false);
  });
});

/** El aviso de que no se guardó antes de mandar; el del comprobante emitido que no se guardó no lo dice. */
const NOT_SAVED_BEFORE = /antes de (mandar|enviar)/i;

describe('si la cola falla, la emisión sale igual y se avisa', () => {
  const EMISSIONS = [
    ['fc', (options: RunOptions) => runBilling([...FC, '--emitir'], options)],
    ['fe', (options: RunOptions) => runExport([...FE, '--emitir'], options)],
  ] as const;

  const failingAt = (hooks: PendingStoreHooks) => {
    data.pending = ({ clock }) => observedPendingStore(clock, hooks);
  };
  const failsWith = (reason: 'disk-full' | 'locked' | 'read-only') => () => {
    throw new LocalDataError(reason, `base falsa: ${reason}`);
  };

  /** El JSON con la cola fallando y con la cola andando: lo único que cambia son los `avisos`. */
  async function compareJson(run: (options: RunOptions) => Promise<Run>, hooks: PendingStoreHooks) {
    const working = JSON.parse((await run({ json: true })).stdout) as { avisos: string[] };

    failingAt(hooks);

    const failed = await run({ json: true });
    const result = JSON.parse(failed.stdout) as { avisos: string[] };

    expect({ ...result, avisos: [] }).toEqual({ ...working, avisos: [] });
    expect(failed.events.at(-1)).toBe('fin: exit 0');

    return { added: result.avisos.filter((notice) => !working.avisos.includes(notice)), stderr: plain(failed.stderr) };
  }

  describe.each(EMISSIONS)('%s', (_name, run) => {
    it.each(['disk-full', 'locked', 'read-only'] as const)(
      'no se pudo guardar antes de mandar (%s): un aviso en `avisos`',
      async (reason) => {
        const { added } = await compareJson(run, { beforeCreate: failsWith(reason) });

        expect(added).toEqual([expect.stringMatching(NOT_SAVED_BEFORE)]);
      },
    );

    it('no se pudo guardar antes de mandar, en texto: el CAE en stdout y el aviso en stderr', async () => {
      failingAt({ beforeCreate: failsWith('disk-full') });

      const { events, stderr, stdout } = await run({});

      expect(plain(stderr)).toMatch(NOT_SAVED_BEFORE);
      expect(stdout).toContain(CAE);
      expect(events.at(-1)).toBe('fin: exit 0');
    });

    it('no se pudo cerrar después del CAE: el mismo resultado y un aviso', async () => {
      const { added } = await compareJson(run, { beforeRecord: failsWith('disk-full') });

      expect(added).toHaveLength(1);
      // Ya está emitido: el aviso no puede hacer que se repita.
      expect(added[0]).toMatch(/emitid/i);
      expect(added[0]).toMatch(/No (lo|la) vuelvas a emitir/);
    });

    it('no se pudo cerrar después del CAE, en texto: el CAE en stdout y el aviso en stderr', async () => {
      failingAt({ beforeRecord: failsWith('disk-full') });

      const { events, stderr, stdout } = await run({});

      expect(plain(stderr)).toMatch(/No (lo|la) vuelvas a emitir/);
      expect(stdout).toContain(CAE);
      expect(events.at(-1)).toBe('fin: exit 0');
    });
  });
});

describe('con la base tomada por otro proceso', () => {
  it('espera unos 5 segundos y no 30, manda y avisa', async () => {
    const { openSqlitePendingStore } =
      await vi.importActual<typeof import('../../../services/data')>('../../../services/data');

    // Crea la base con otra venta, y otra conexión la toma entera.
    await openSqlitePendingStore({
      clock: { now: () => new Date() },
      cuit: CUIT,
      dataDirectory: configDirectory(),
      environment: 'testing',
      onRecovered: () => undefined,
      onTablesRestored: () => undefined,
      version: '0.0.0-test',
    }).create(emissionPending());

    const holder = new DatabaseSync(pendingDatabaseFile(location()));
    // El reloj de las esperas: cada vez que se mira, pasó un cuarto de segundo. Así no se espera de verdad.
    let elapsed = 0;

    holder.exec('BEGIN EXCLUSIVE');
    vi.spyOn(performance, 'now').mockImplementation(() => (elapsed += 250));

    try {
      let askedNumberAt = 0;
      let waited = 0;
      const { events, stdout } = await runBilling([...FC, '--emitir'], {
        json: true,
        onArcaCall: (method) => {
          if (method === 'getNextVoucherNumber') {
            askedNumberAt = elapsed;
          } else if (method === 'createVoucher') {
            waited = elapsed - askedNumberAt;
            // Lo que sigue ya no mide la espera antes de mandar.
            holder.exec('ROLLBACK');
          }
        },
      });

      expect(waited).toBeGreaterThan(3_000);
      expect(waited).toBeLessThan(12_000);
      expect(JSON.parse(stdout)).toMatchObject({ avisos: [expect.stringMatching(NOT_SAVED_BEFORE)], cae: CAE });
      expect(events.at(-1)).toBe('fin: exit 0');
    } finally {
      holder.close();
    }
  });
});

it('el CAE de cada uno de un lote queda en su fila', async () => {
  await runBilling(['--cargar', batch(2), '--emitir'], { distinctCaes: true, json: true });

  expect(rows().map(({ cae }) => cae)).toEqual([caeFor(42, true), caeFor(43, true)]);
});

it('un lote con uno que pasó el minuto no es un corte por señal: el motivo, los emitidos y cómo seguir', async () => {
  let created = 0;

  data.pending = ({ clock }) =>
    observedPendingStore(clock, {
      afterCreate: () => {
        created += 1;

        if (created === 2) {
          vi.setSystemTime(Date.now() + 61_000);
        }
      },
    });

  const { events, stderr, stdout } = await runBilling(['--cargar', batch(3), '--emitir'], { json: true });

  expect(JSON.parse(stdout)).toHaveLength(1);
  expect(JSON.parse(stderr)).toMatchObject({
    codigo: 'BATCH_EMISSION_ERROR',
    detalles: { codigoCausa: 'CANCELLED', fallo: 2, procesados: 1, sinProcesar: [2, 3] },
    error: expect.stringContaining('No se envió nada de este comprobante a ARCA'),
  });
  expect(events.at(-1)).toBe('fin: exit 1');
});

it.each([
  ['fc', () => runBilling([...FC, '--emitir'], { json: true })],
  ['fe', () => runExport([...FE, '--emitir'], { json: true })],
])('%s: si la base de pendientes estaba dañada, se emite, se guarda en una nueva y se avisa', async (_name, run) => {
  await run();
  writeFileSync(pendingDatabaseFile(location()), 'esto no es una base');

  const { events, stderr } = await run();

  expect(events.at(-1)).toBe('fin: exit 0');
  expect(states()).toEqual(['emitido']);
  expect(plain(stderr)).toMatch(/pendientes de esta computadora estaba dañada.*revisalo en ARCA/);
});
