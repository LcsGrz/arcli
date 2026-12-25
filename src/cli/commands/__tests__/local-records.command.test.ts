import { existsSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { EXPORT_CREDIT_NOTE_KIND, EXPORT_DEBIT_NOTE_KIND } from '../../../modules/catalog/export-kinds';
import type { LocalDataErrorReason } from '../../../modules/local-data/local-data-error';
import { resolveLocalDataFiles } from '../../../modules/local-data/local-data-files';
import type { SaveOutcome, VoucherRecordStore } from '../../../modules/vouchers/voucher-record-store';
import type { SqliteVoucherRecordStoreOptions } from '../../../services/data';
import {
  failingVoucherRecordStore,
  fakeVoucherRecordStore,
  findSavedByCae,
  JSON_REASONS,
  LOCAL_DATA_REASONS,
} from '../../../testing/voucher-record-stores';
import { stripAnsi } from '../../../ui';
import { outputState } from '../../closed-output';
import { reportOutputFailure } from '../../error-output';

import {
  batch,
  caeFor,
  configDirectory,
  E_NOTE,
  FC,
  FE,
  type Run,
  runBilling,
  runExport,
  useEmissionSequence,
} from './emission-sequence.fixture';

/**
 * LIBRO-1 PR 2 por los comandos de emisión con flags (`fc` y la E), con un ARCA falso: cada comprobante con CAE queda
 * en `datos/<CUIT>/<entorno>/comprobantes.db` de la carpeta de config del test, y si la base falla la emisión sale
 * igual, con un aviso y `guardadoLocal` en el `--json` (diseño 2.3 y decisión P1). Lo guardado se lee con el adaptador
 * de verdad; las fallas se simulan reemplazando `openSqliteVoucherRecordStore` del paquete de datos, que es lo que
 * abre la fábrica del CLI (`src/cli/local-records.ts`, diseño 2.1.2).
 */

const spinners = vi.hoisted(() => {
  const texts: string[] = [];

  /** Un spinner que anota cada texto, el del principio y los que se le cambian. */
  function start(text: string) {
    let current = text;
    const spinner = {
      clear: () => spinner,
      fail: () => spinner,
      isSpinning: true,
      render: () => spinner,
      start: (next?: string) => {
        if (next) {
          spinner.text = next;
        }

        return spinner;
      },
      stop: () => spinner,
      stopAndPersist: () => spinner,
      succeed: () => spinner,
      get text() {
        return current;
      },
      set text(next: string) {
        current = next;
        texts.push(next);
      },
    };

    texts.push(text);

    return spinner;
  }

  return { start, texts };
});

/** Si está, abre esta base en lugar de la de verdad. */
const data = vi.hoisted(() => ({
  store: undefined as undefined | ((options: SqliteVoucherRecordStoreOptions) => VoucherRecordStore),
}));

vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: spinners.start,
}));
vi.mock('../../interactive/list-select', () => ({ listSelect: vi.fn() }));
vi.mock('../../../services/data', async (original) => {
  const actual = await original<typeof import('../../../services/data')>();

  return {
    ...actual,
    openSqliteVoucherRecordStore: (options: Parameters<typeof actual.openSqliteVoucherRecordStore>[0]) =>
      data.store?.(options) ?? actual.openSqliteVoucherRecordStore(options),
  };
});

useEmissionSequence();

afterEach(() => {
  data.store = undefined;
  spinners.texts.length = 0;
});

const CUIT = '20111111112';

const files = (environment: 'produccion' | 'testing' = 'testing') =>
  resolveLocalDataFiles(configDirectory(), CUIT, environment);

/** Lo guardado con ese CAE, leído con el adaptador de verdad. Sin base, `undefined`. */
async function stored(cae: string, environment: 'produccion' | 'testing' = 'testing') {
  const { openSqliteVoucherRecordStore } =
    await vi.importActual<typeof import('../../../services/data')>('../../../services/data');

  return findSavedByCae(
    openSqliteVoucherRecordStore({
      clock: { now: () => new Date() },
      cuit: CUIT,
      dataDirectory: configDirectory(),
      environment,
      version: '0.0.0-test',
    }),
    cae,
  );
}

/** El texto sin color ni bordes de panel, con los espacios y saltos de línea juntos. */
const plain = (text: string) => stripAnsi(text).replace(/[│┃║╏╎┊▎\s]+/g, ' ');

type JsonResult = Record<string, unknown> & { readonly avisos?: readonly string[] };

const json = (run: Run) => JSON.parse(run.stdout) as JsonResult;
const jsonList = (run: Run) => JSON.parse(run.stdout) as JsonResult[];

const DO_NOT_REPEAT = /No (lo|los) vuelvas a emitir/;
const CAE = '75123456789012';

describe('se guarda cada comprobante emitido (LIBRO-1 PR 2)', () => {
  it('fc: con el detalle que tiene ARCLI (descripción, nombre y domicilio), fuente emitido y guardadoLocal', async () => {
    const run = await runBilling(
      [
        ...FC,
        ...['--descripcion', 'Servicios de noviembre'],
        ...['--receptor-nombre', 'Ana Ficticia', '--receptor-domicilio', 'Calle Falsa 123'],
        '--emitir',
      ],
      { json: true },
    );

    expect(run.events.at(-1)).toBe('fin: exit 0');
    expect(await stored(CAE)).toMatchObject({
      cae: CAE,
      descripcion: 'Servicios de noviembre',
      detalleCompleto: true,
      fuente: 'emitido',
      numero: 42,
      puntoVenta: 3,
      receptorDomicilio: 'Calle Falsa 123',
      receptorNombre: 'Ana Ficticia',
      servicio: 'wsfe',
      tipo: 11,
    });
    expect((await stored(CAE))?.loteId).toBeUndefined();
    expect(json(run)).toMatchObject({ cae: CAE, estado: 'aprobado', guardadoLocal: { guardado: true } });
    expect(plain(run.stderr)).not.toMatch(DO_NOT_REPEAT);
  });

  it.each([
    ['fe', FE, undefined, 19],
    ['nce', E_NOTE, EXPORT_CREDIT_NOTE_KIND, 21],
    ['nde', E_NOTE, EXPORT_DEBIT_NOTE_KIND, 20],
  ] as const)('%s: se guarda por wsfex, con el cliente y los ítems', async (_name, args, kind, tipo) => {
    const run = await runExport([...args, '--emitir'], { json: true, kind });

    expect(run.events.at(-1)).toBe('fin: exit 0');
    expect(await stored(CAE)).toMatchObject({
      fuente: 'emitido',
      numero: 42,
      receptorNombre: 'ACME LLC',
      servicio: 'wsfex',
      tipo,
    });
    expect((await stored(CAE))?.items?.length).toBeGreaterThan(0);
    expect(json(run)).toMatchObject({ guardadoLocal: { guardado: true } });
  });

  it('la vista previa no crea la base, y su JSON trae guardadoLocal en null', async () => {
    const run = await runBilling([...FC, '--previsualizar'], { json: true });

    expect(json(run)).toHaveProperty('guardadoLocal', null);
    expect(existsSync(files().folder)).toBe(false);
  });

  it('un lote (--cargar): cada uno con su CAE y el mismo lote; el rechazado no', async () => {
    const run = await runBilling(['--cargar', batch(3), '--emitir'], {
      arca: ['A', 'R', 'A'],
      distinctCaes: true,
      json: true,
    });
    const saved = await Promise.all([stored(caeFor(42, true)), stored(caeFor(43, true))]);

    expect(saved.map((record) => record?.totalCentavos)).toEqual([100_000, 300_000]);
    expect(saved[0]?.loteId).toEqual(expect.any(String));
    expect(saved[1]?.loteId).toBe(saved[0]?.loteId);
    expect(jsonList(run).map(({ guardadoLocal }) => guardadoLocal)).toEqual([
      { guardado: true },
      // El rechazado no tiene CAE: no hay nada que guardar (decisión 2).
      null,
      { guardado: true },
    ]);
  });

  it('un lote cortado por una emisión incierta: lo que tenía CAE queda guardado', async () => {
    const run = await runBilling(['--cargar', batch(2), '--emitir'], {
      arca: ['A', 'incierta'],
      distinctCaes: true,
      json: true,
    });

    expect(run.events).toContain('error: BATCH_EMISSION_ERROR');
    expect(await stored(caeFor(42, true))).toMatchObject({ numero: 42, totalCentavos: 100_000 });
  });

  it('produccion va a su propia base', async () => {
    await runBilling([...FC, '--emitir'], { environment: 'produccion', json: true });

    expect(await stored(CAE, 'produccion')).toMatchObject({ cae: CAE });
    expect(existsSync(files('testing').vouchers)).toBe(false);
  });
});

describe('copias (LIBRO-1 PR 2, diseño 3.3)', () => {
  const backups = () => (existsSync(files().backups) ? readdirSync(files().backups) : []);

  it('por defecto, la primera escritura del día deja la copia diaria', async () => {
    await runBilling([...FC, '--emitir'], { json: true });

    expect(existsSync(files().vouchers)).toBe(true);
    expect(backups()).toHaveLength(1);
  });

  it('con copias en no, se guarda igual pero sin copia diaria', async () => {
    await runBilling([...FC, '--emitir'], { config: { copias: false }, json: true });

    expect(existsSync(files().vouchers)).toBe(true);
    expect(backups()).toEqual([]);
  });
});

describe('si guardar falla, la emisión sale igual (LIBRO-1 PR 2, diseño 2.3)', () => {
  it.each(LOCAL_DATA_REASONS)(
    '%s: mismo CAE y exit 0; el aviso en stderr y en avisos, y guardadoLocal con el motivo',
    async (reason: LocalDataErrorReason) => {
      data.store = () => failingVoucherRecordStore(reason);

      const run = await runBilling([...FC, '--emitir'], { json: true });
      const result = json(run);

      expect(run.events.at(-1)).toBe('fin: exit 0');
      expect(result).toMatchObject({
        cae: CAE,
        estado: 'aprobado',
        guardadoLocal: { guardado: false, motivo: JSON_REASONS[reason] },
      });
      expect(result.avisos?.join('\n')).toMatch(DO_NOT_REPEAT);
      expect(plain(run.stderr)).toMatch(DO_NOT_REPEAT);
      expect(plain(run.stderr)).toContain(CAE);
      expect(plain(run.stderr)).toMatch(/arcli consultar fc 42 --pv 3/);
    },
  );

  it('en texto: el CAE sale en stdout y después el aviso en stderr, que dice qué pasó', async () => {
    data.store = () => failingVoucherRecordStore('locked');

    const run = await runBilling([...FC, '--emitir']);
    const shown = run.events.findIndex((text) => text.startsWith('salida:') && text.includes('CAE'));
    const warned = run.events.findIndex((text) => text.startsWith('stderr:'));

    expect(run.events.at(-1)).toBe('fin: exit 0');
    expect(shown).toBeGreaterThan(-1);
    expect(warned).toBeGreaterThan(shown);
    expect(plain(run.stderr)).toMatch(/emitido/);
    expect(plain(run.stderr)).toMatch(/la base la está usando otro ARCLI/);
    expect(plain(run.stderr)).toMatch(DO_NOT_REPEAT);
    expect(plain(run.stderr)).toMatch(/arcli consultar fc 42 --pv 3/);
  });

  it('la E: mismo CAE y exit 0, con el aviso y guardadoLocal', async () => {
    data.store = () => failingVoucherRecordStore('read-only');

    const run = await runExport([...FE, '--emitir'], { json: true });

    expect(run.events.at(-1)).toBe('fin: exit 0');
    expect(json(run)).toMatchObject({ cae: CAE, guardadoLocal: { guardado: false, motivo: 'solo-lectura' } });
    expect(plain(run.stderr)).toMatch(DO_NOT_REPEAT);
    expect(plain(run.stderr)).toMatch(/arcli consultar fe 42 --pv 3/);
  });

  it('un lote con la base tomada: se intenta una vez, el lote sigue y se avisa una sola vez con la lista', async () => {
    const store = failingVoucherRecordStore('locked');

    data.store = () => store;

    const run = await runBilling(['--cargar', batch(3), '--emitir'], { distinctCaes: true, json: true });
    const warning = plain(run.stderr);

    expect(run.events.at(-1)).toBe('fin: exit 0');
    expect(store.saved).toHaveLength(1);
    expect(jsonList(run).map(({ cae, guardadoLocal }) => [cae, guardadoLocal])).toEqual(
      [42, 43, 44].map((numero) => [caeFor(numero, true), { guardado: false, motivo: 'base-tomada' }]),
    );
    expect(warning.match(new RegExp(DO_NOT_REPEAT, 'g'))).toHaveLength(1);

    for (const numero of ['42', '43', '44']) {
      expect(warning).toMatch(new RegExp(`\\b${numero}\\b`));
    }
  });
});

describe('con --json y stdout caído', () => {
  it('el aviso del guardado no acompaña a OUTPUT_WRITE_ERROR', async () => {
    data.store = () => failingVoucherRecordStore('disk-full');

    let lost = '';

    vi.mocked(process.stdout.write).mockImplementation(() => {
      setImmediate(() => outputState.failures.set('stdout', Object.assign(new Error('write'), { code: 'ENOSPC' })));

      return true;
    });
    vi.mocked(process.stderr.write).mockImplementation((chunk) => ((lost += String(chunk)), true));

    try {
      await runBilling([...FC, '--emitir'], { json: true });
      reportOutputFailure(outputState.failures, { commandError: undefined, json: true });
    } finally {
      outputState.failures.clear();
    }

    expect(JSON.parse(lost)).toMatchObject({ codigo: 'OUTPUT_WRITE_ERROR' });
  });
});

describe('un CUIT de la config sin dígito verificador válido', () => {
  it('la emisión sale igual; el guardado dice no-disponible y cómo corregir el CUIT', async () => {
    const run = await runBilling([...FC, '--emitir'], { cuit: 20111111113, json: true });
    const result = json(run);

    expect(run.events.at(-1)).toBe('fin: exit 0');
    expect(result).toMatchObject({ cae: CAE, guardadoLocal: { guardado: false, motivo: 'no-disponible' } });
    expect(result.avisos?.join('\n')).toMatch(/el CUIT de la configuración \(20111111113\) no es válido/);
    expect(plain(run.stderr)).toMatch(/arcli config establecer cuit/);
    expect(plain(run.stderr)).toMatch(DO_NOT_REPEAT);
  });
});

describe('otros avisos del guardado (LIBRO-1 PR 2, diseño 2.3 y decisión P7)', () => {
  /** Emite una fc con una base que contesta `outcome`, y devuelve el stderr y el JSON. */
  async function emitWith(outcome: SaveOutcome | undefined, environment: 'produccion' | 'testing' = 'testing') {
    const store = fakeVoucherRecordStore(() => outcome ?? { kind: 'saved' });

    data.store = () => store;

    const run = await runBilling([...FC, '--emitir'], { environment, json: true });

    return { result: json(run), saved: store.saved.length, stderr: plain(run.stderr) };
  }

  it('la base dañada que se repuso: se guardó y se avisa', async () => {
    const { result, saved, stderr } = await emitWith({
      kind: 'saved',
      recovered: { restoredFrom: 'copias/comprobantes-2026-11-17.db', setAside: 'comprobantes.danada-1.db' },
    });

    expect(saved).toBe(1);
    expect(result).toMatchObject({ guardadoLocal: { guardado: true } });
    expect(stderr).toMatch(/La base estaba dañada/);
  });

  it('la copia diaria que falló: se guardó y se avisa', async () => {
    const { result, saved, stderr } = await emitWith({ backupFailed: { reason: 'disk-full' }, kind: 'saved' });

    expect(saved).toBe(1);
    expect(result).toMatchObject({ guardadoLocal: { guardado: true } });
    expect(stderr).toMatch(/copia diaria/);
  });

  it.each<[string, SaveOutcome]>([
    ['replaced', { kind: 'replaced', previousCae: '75999999999999' }],
    ['cae-on-other-number', { kind: 'cae-on-other-number', saved: { numero: 41, puntoVenta: 3, tipo: 11 } }],
  ])('%s: se avisa en producción y no en testing', async (_name, outcome) => {
    const testing = await emitWith(outcome, 'testing');
    const testingBaseline = await emitWith(undefined, 'testing');
    const production = await emitWith(outcome, 'produccion');
    const productionBaseline = await emitWith(undefined, 'produccion');

    expect([testing.saved, production.saved]).toEqual([1, 1]);
    expect(testing.stderr).toBe(testingBaseline.stderr);
    expect(production.stderr).not.toBe(productionBaseline.stderr);
  });
});

describe('la espera de la base tomada (LIBRO-1 PR 2, diseño 2.6)', () => {
  const WAITING = /Guardando en esta computadora/;

  /**
   * La base de verdad con esperas cortas (solo en el test): cada sentencia espera 20 ms a la base tomada y los
   * reintentos, 400 ms en total, en vez de 5 s y 30 s.
   */
  async function shortWaits(): Promise<(options: SqliteVoucherRecordStoreOptions) => VoucherRecordStore> {
    const { openSqliteVoucherRecordStore } =
      await vi.importActual<typeof import('../../../services/data')>('../../../services/data');

    return (options) => openSqliteVoucherRecordStore({ ...options, busyTimeoutMs: 20, writeRetry: { budgetMs: 400 } });
  }

  it('con la base tomada por otra conexión, después del primer intento el spinner dice que espera', async () => {
    // La primera emisión crea la base; después otra conexión la toma entera hasta el final del test.
    await runBilling([...FC, '--emitir'], { json: true });
    spinners.texts.length = 0;

    const holder = new DatabaseSync(files().vouchers);

    holder.exec('BEGIN EXCLUSIVE');

    try {
      data.store = await shortWaits();

      const run = await runBilling([...FC, '--emitir']);

      expect(run.events.at(-1)).toBe('fin: exit 0');
      expect(spinners.texts.find((text) => WAITING.test(text))).toMatch(/otro ARCLI/);
      expect(plain(run.stderr)).toMatch(/la base la está usando otro ARCLI/);
      expect(plain(run.stderr)).toMatch(DO_NOT_REPEAT);
    } finally {
      holder.exec('ROLLBACK');
      holder.close();
    }
  });

  it('con la base libre, el spinner no cambia', async () => {
    data.store = await shortWaits();

    await runBilling([...FC, '--emitir']);

    expect(await stored(CAE)).toMatchObject({ cae: CAE });
    expect(spinners.texts.some((text) => WAITING.test(text))).toBe(false);
  });
});
