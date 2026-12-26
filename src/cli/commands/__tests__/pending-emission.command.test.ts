import { existsSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { EXPORT_VOUCHER_KINDS, isExportNote } from '../../../modules/catalog/export-kinds';
import type { VoucherShortcut } from '../../../modules/catalog/voucher-kind.types';
import { VOUCHER_KIND_MAP } from '../../../modules/catalog/voucher-kind-map';
import { LocalDataError } from '../../../modules/local-data/local-data-error';
import { emissionPending } from '../../../modules/pending/__tests__/pending-store.fixtures';
import type { PendingStore } from '../../../modules/pending/pending-store';
import type { VoucherRecordStore } from '../../../modules/vouchers/voucher-record-store';
import { openSqliteVoucherRecordStore, type SqlitePendingStoreOptions } from '../../../services/data';
import { forgetIssued } from '../../../testing/local-data-seed';
import { pendingDatabaseFile, type PendingRow, readPendingRows } from '../../../testing/pending-database';
import { observedPendingStore, type PendingStoreHooks } from '../../../testing/pending-stores';
import { removeFolder } from '../../../testing/remove-folder';
import { failingVoucherRecordStore, findSavedByCae } from '../../../testing/voucher-record-stores';
import { stripAnsi } from '../../../ui';
import { argsForKind } from '../../__tests__/voucher-args.fixture';

import {
  batch,
  caeFor,
  CLIENT_CUIT,
  configDirectory,
  E_NOTE,
  EMIT,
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

/** Si están, abre estas bases en lugar de las de verdad. */
const data = vi.hoisted(() => ({
  pending: undefined as undefined | ((options: SqlitePendingStoreOptions) => PendingStore),
  records: undefined as undefined | VoucherRecordStore,
}));

vi.mock('../../../services/data', async (original) => {
  const actual = await original<typeof import('../../../services/data')>();

  return {
    ...actual,
    openSqlitePendingStore: (options: SqlitePendingStoreOptions) =>
      data.pending?.(options) ?? actual.openSqlitePendingStore(options),
    openSqliteVoucherRecordStore: (options: Parameters<typeof actual.openSqliteVoucherRecordStore>[0]) =>
      data.records ?? actual.openSqliteVoucherRecordStore(options),
  };
});

useEmissionSequence();

afterEach(() => {
  data.pending = undefined;
  data.records = undefined;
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

    await forgetIssued(configDirectory(), CUIT);
    failingAt(hooks);

    const failed = await run({ json: true });
    const result = JSON.parse(failed.stdout) as { avisos: string[] };

    expect({ ...result, avisos: [] }).toEqual({ ...working, avisos: [] });
    expect(failed.events.at(-1)).toBe('fin: exit 0');

    return { added: result.avisos.filter((notice) => !working.avisos.includes(notice)), stderr: plain(failed.stderr) };
  }

  it.each([
    ['fc', (options: RunOptions) => runBilling([...FC, '--bruto', '--emitir'], options)],
    ['fe', (options: RunOptions) => runExport([...FE, '--bruto', '--emitir'], options)],
  ] as const)('%s con `--bruto`: no dice que no se emitió', async (_name, run) => {
    const { stdout } = await run({ arca: ['incierta'], json: true, looks: ['propio'] });

    expect(JSON.parse(stdout)).toMatchObject({
      cae: CAE,
      respuesta: { mensaje: expect.stringMatching(/consultar el número/) as string },
    });
  });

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
  // Con fecha vieja: a una recién escrita ARCLI la vuelve a mirar 3 s antes de apartarla.
  utimesSync(pendingDatabaseFile(location()), 0, 0);

  const { events, stderr } = await run();

  expect(events.at(-1)).toBe('fin: exit 0');
  expect(states()).toEqual(['emitido']);
  expect(plain(stderr)).toMatch(/pendientes de esta computadora estaba dañada.*revisalo en ARCA/);
});

describe('ARCA no contestó claro: se consulta el número antes de mostrar nada', () => {
  const EMISSIONS = [
    ['fc', (options: RunOptions) => runBilling([...FC, '--emitir'], options)],
    ['fe', (options: RunOptions) => runExport([...FE, '--emitir'], options)],
  ] as const;
  /** Lo que se le dice cuando ARCA confirmó por consulta. */
  const CONFIRMED = /se cortó la conexión.*consult/i;
  const LOOK = 'ARCA getVoucher';

  const forgetEverything = () => removeFolder(join(configDirectory(), 'datos'));
  const savedVoucher = (environment: Environment = 'testing') =>
    findSavedByCae(
      openSqliteVoucherRecordStore({
        backups: { enabled: false },
        clock: { now: () => new Date() },
        ...location(environment),
        version: '0.0.0-test',
      }),
      CAE,
    );
  /** Los pasos desde que se mandó: la consulta, lo que se escribió y cómo terminó. */
  const afterSending = ({ events }: Run) =>
    events.slice(events.findIndex((text) => /^ARCA (authorize|createVoucher)/.test(text)) + 1);

  interface Shown {
    readonly avisos: readonly string[];
  }

  it.each(FAMILIES)(
    '$name: es el nuestro, y sale lo mismo que en una emisión sin corte, con un aviso',
    async ({ run }) => {
      for (const environment of ENVIRONMENTS) {
        const normal = JSON.parse((await run({ environment, json: true })).stdout) as Shown;

        // Otra computadora: con la misma cola, ese CAE ya sería de otro pendiente.
        await forgetEverything();

        const verified = await run({ arca: ['incierta'], environment, json: true, looks: ['propio'] });

        expect(verified.events.at(-1), environment).toBe('fin: exit 0');

        const shown = JSON.parse(verified.stdout) as Shown;

        expect({ ...shown, avisos: [] }).toEqual({ ...normal, avisos: [] });
        expect(shown.avisos.filter((notice) => !normal.avisos.includes(notice))).toEqual([
          expect.stringMatching(CONFIRMED),
        ]);
        expect(verified.sent).toHaveLength(1);
        expect(afterSending(verified).filter((text) => text === LOOK)).toHaveLength(1);
        expect(rows(environment)).toMatchObject([{ cae: CAE, estado: 'emitido', numero: 42 }]);
        expect(await savedVoucher(environment)).toMatchObject({ cae: CAE, numero: 42 });

        await forgetEverything();
      }
    },
  );

  describe.each(EMISSIONS)('%s', (_name, run) => {
    it('en texto: el CAE y el aviso, sin el error', async () => {
      const { events, stderr, stdout } = await run({ arca: ['incierta'], looks: ['propio'] });

      expect(events.at(-1)).toBe('fin: exit 0');
      expect(stdout).toContain(CAE);
      expect(plain(stdout + stderr)).toMatch(CONFIRMED);
      expect(plain(stdout + stderr)).not.toMatch(/No se pudo confirmar/i);
    });

    it('con una respuesta que no se entiende, también', async () => {
      const { events, sent, stdout } = await run({ arca: ['ilegible'], json: true, looks: ['propio'] });

      expect(events.at(-1)).toBe('fin: exit 0');
      expect(JSON.parse(stdout)).toMatchObject({ cae: CAE, estado: 'aprobado' });
      expect(sent).toHaveLength(1);
    });

    it.each([
      ['otro', 'sin-enviar', /otro comprobante/i],
      ['dudoso', 'a-revisar (dudoso)', /\b(mir|revis)(a|á|e|o|ar|alo|arlo|ala|arla)\b/i],
    ] as const)('%s: EMISSION_UNCERTAIN y exit 1, con el id de la fila (%s)', async (look, estado, text) => {
      const result = await run({ arca: ['incierta'], json: true, looks: [look] });
      const [saved] = rows();
      const error = JSON.parse(result.stderr) as { readonly detalles: object; readonly error: string };

      expect(states()).toEqual([estado]);
      expect(error).toMatchObject({
        codigo: 'EMISSION_UNCERTAIN',
        detalles: { numero: 42, pendiente: saved?.id, puntoVenta: 3 },
        error: expect.stringMatching(text),
        sugerencia: expect.stringContaining(`\`arcli pendientes reintentar ${saved?.id.slice(0, 8)} --testing\``),
      });
      expect(result.stdout).toBe('');
      expect(result.sent).toHaveLength(1);
      expect(afterSending(result)).toEqual([LOOK, 'error: EMISSION_UNCERTAIN', 'fin: exit 1']);
    });

    it('en texto, el error no muestra el id entero de la fila', async () => {
      const { stderr } = await run({ arca: ['incierta'], looks: ['otro'] });

      expect(plain(stderr)).toMatch(/otro comprobante/i);
      expect(plain(stderr)).not.toContain(rows()[0]?.id);
      expect(plain(stderr)).not.toMatch(/pendiente:/i);
    });

    it('número libre: vuelve a mirar y, si sigue libre, no se sabe', async () => {
      const { setTimeout: wait } = globalThis;

      // Los segundos entre las dos miradas; el plazo de 30 no se toca.
      vi.spyOn(globalThis, 'setTimeout').mockImplementation(((callback: () => void, ms = 0) =>
        wait(callback, ms >= 1000 && ms <= 10_000 ? 0 : ms)) as typeof setTimeout);

      const result = await run({ arca: ['incierta'], json: true, looks: ['libre'] });

      expect(states()).toEqual(['sin-confirmar']);
      expect(JSON.parse(result.stderr)).toMatchObject({
        codigo: 'EMISSION_UNCERTAIN',
        detalles: { pendiente: rows()[0]?.id },
      });
      expect(result.sent).toHaveLength(1);
      expect(afterSending(result)).toEqual([LOOK, LOOK, 'error: EMISSION_UNCERTAIN', 'fin: exit 1']);
    });

    it('confirmado y sin poder guardar en comprobantes.db: sale emitido, con el aviso de hoy', async () => {
      data.records = failingVoucherRecordStore('disk-full');

      const today = JSON.parse((await run({ json: true })).stdout) as Shown;

      await forgetEverything();

      const { events, stdout } = await run({ arca: ['incierta'], json: true, looks: ['propio'] });

      expect(events.at(-1)).toBe('fin: exit 0');

      const { avisos, ...shown } = JSON.parse(stdout) as Shown;

      expect({ ...shown, avisos: [] }).toEqual({ ...today, avisos: [] });
      expect(today.avisos.length).toBeGreaterThan(0);
      expect(avisos).toEqual(expect.arrayContaining([...today.avisos, expect.stringMatching(CONFIRMED)]));
      expect(states()).toEqual(['emitido']);
    });
  });

  // Con la vista previa ya vista no se repiten sus avisos: este es nuevo.
  it.each([
    ['fc', (options: RunOptions) => runBilling(FC, options)],
    ['fe', (options: RunOptions) => runExport(FE, options)],
  ] as const)('%s: respondiendo "¿Emitimos?", el aviso también se ve', async (_name, run) => {
    const { events, stderr, stdout } = await run({ answers: [EMIT], arca: ['incierta'], looks: ['propio'], tty: true });

    expect(events.at(-1)).toBe('fin: exit 0');
    expect(stdout).toContain(CAE);
    expect(plain(stdout + stderr)).toMatch(CONFIRMED);
  });

  it.each([
    [
      'fc',
      (options: RunOptions) =>
        runBilling(
          [
            ...['-m', '1000', '--cs', '--cuit', String(CLIENT_CUIT), '--ir-ri', '--receptor-nombre', 'ACME S.A.'],
            ...['--guardar-cliente', 'acme', '--pdf', '--emitir'],
          ],
          options,
        ),
    ],
    ['fe', (options: RunOptions) => runExport([...FE, '--guardar-cliente', 'acme', '--pdf', '--emitir'], options)],
  ] as const)('%s: el PDF y --guardar-cliente andan igual', async (_name, run) => {
    const { events, stdout } = await run({ arca: ['incierta'], json: true, looks: ['propio'] });

    expect(events.at(-1)).toBe('fin: exit 0');
    expect(JSON.parse(stdout)).toMatchObject({
      cae: CAE,
      clienteGuardado: { alias: 'acme', nuevo: true },
      pdf: { ruta: expect.any(String) },
    });
    expect(events).toContain('PDF generar 42');
    expect((await savedVoucher())?.clienteId).toEqual(expect.any(String));
  });

  describe('por --cargar', () => {
    const exportFile = () =>
      writeInput({
        codigoMoneda: 'PES',
        items: [{ cantidad: 1, descripcion: 'Consultoría', precioUnitario: 1500 }],
        paisDestino: 212,
        receptorDomicilio: '123 Main St',
        receptorNombre: 'ACME LLC',
      });

    it('la E: confirma el suyo', async () => {
      const { events, sent, stdout } = await runExport(['--cargar', exportFile(), '--emitir'], {
        arca: ['incierta'],
        json: true,
        looks: ['propio'],
      });

      expect(events.at(-1)).toBe('fin: exit 0');
      expect(JSON.parse(stdout)).toMatchObject({ cae: CAE });
      expect(sent).toHaveLength(1);
    });

    it('un lote: confirma el cortado y sigue con el próximo, con un envío por cada uno', async () => {
      const { events, sent, stdout } = await runBilling(['--cargar', batch(3), '--emitir'], {
        arca: ['A', 'incierta', 'A'],
        distinctCaes: true,
        json: true,
        looks: ['propio'],
      });

      expect(events.at(-1)).toBe('fin: exit 0');

      const items = JSON.parse(stdout) as Shown[];

      expect(items).toMatchObject([42, 43, 44].map((numero) => ({ cae: caeFor(numero, true), numero })));
      // Solo lo dice el que se cortó.
      expect(items.map(({ avisos }) => CONFIRMED.test(avisos.join('\n')))).toEqual([false, true, false]);
      expect(sent.map(({ CbteDesde }) => CbteDesde)).toEqual([42, 43, 44]);
      expect(states()).toEqual(['emitido', 'emitido', 'emitido']);
    });

    it('un lote que no se pudo confirmar: el error de hoy más el id de la fila', async () => {
      const { events, sent, stderr, stdout } = await runBilling(['--cargar', batch(3), '--emitir'], {
        arca: ['A', 'incierta'],
        distinctCaes: true,
        json: true,
      });
      const [, saved] = rows();

      expect(JSON.parse(stdout)).toMatchObject([{ numero: 42 }]);
      expect((JSON.parse(stderr) as { readonly detalles: object }).detalles).toEqual({
        codigoCausa: 'EMISSION_UNCERTAIN',
        fallo: 2,
        numero: 43,
        pendiente: saved?.id,
        procesados: 1,
        sinConfirmar: 2,
        sinProcesar: [3],
        total: 3,
      });
      expect(sent).toHaveLength(2);
      expect(events.at(-1)).toBe('fin: exit 1');
    });
  });
});

describe('sin confirmar, en texto: dónde quedó', () => {
  const EMISSIONS = [
    ['fc', (options: RunOptions) => runBilling([...FC, '--emitir'], options)],
    ['fe', (options: RunOptions) => runExport([...FE, '--emitir'], options)],
    ['un lote', (options: RunOptions) => runBilling(['--cargar', batch(3), '--emitir'], options)],
  ] as const;
  const COMMAND = /arcli pendientes\b/;

  it.each(EMISSIONS)('%s: el error dice una sola vez cómo reintentarlo, igual en el --json', async (_name, run) => {
    const text = await run({ arca: ['incierta'] });

    expect(plain(text.stderr).match(/arcli (?:pendientes|consultar)/g)).toEqual(['arcli pendientes']);
    expect(states()).toEqual(['sin-confirmar']);

    // La `sugerencia`, entera, en los archivos dorados de json-golden.test.ts.
    expect((await run({ arca: ['incierta'], json: true })).stderr).toMatch(COMMAND);
  });

  it.each(EMISSIONS)(
    '%s: si tampoco se pudo guardar en la cola, lo dice y no manda a buscarlo ahí',
    async (_name, run) => {
      data.pending = ({ clock }) =>
        observedPendingStore(clock, {
          beforeCreate: () => {
            throw new LocalDataError('disk-full', 'base falsa: disk-full');
          },
        });

      const text = plain((await run({ arca: ['incierta'] })).stderr);

      expect(text).toMatch(/no (se pudo guardar|quedó guardado|quedó) [^.]*pendientes/i);
      expect(text).not.toMatch(COMMAND);

      const { detalles } = JSON.parse((await run({ arca: ['incierta'], json: true })).stderr) as {
        readonly detalles: object;
      };

      expect(detalles).not.toHaveProperty('pendiente');
    },
  );

  it('si se pudo guardar recién después del corte, queda en la cola y el error la menciona', async () => {
    const { openSqlitePendingStore } =
      await vi.importActual<typeof import('../../../services/data')>('../../../services/data');
    let attempts = 0;

    data.pending = (options) => {
      const store = openSqlitePendingStore(options);

      return {
        ...store,
        create: (pending) => {
          attempts += 1;

          return attempts === 1
            ? Promise.reject(new LocalDataError('locked', 'base falsa: locked'))
            : store.create(pending);
        },
      };
    };

    const { stderr } = await runBilling([...FC, '--emitir'], { arca: ['incierta'] });

    expect(states()).toEqual(['sin-confirmar']);
    expect(plain(stderr)).toMatch(COMMAND);
  });
});
