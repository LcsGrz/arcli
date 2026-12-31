// Los procesos que lanza data.e2e.ts (ARQ-12 PR 4a), y a veces mata. Usan el adaptador compilado de dist/ (el que se
// publica), salvo los modos "crudos", que tocan el archivo con SQLite directo para armar el caso.
//
// Uso: node data-child.mjs <modo> <carpeta de datos o archivo> ...
// Entorno: ARCLI_TEST_DIST (la carpeta dist/), ARCLI_TEST_BARRIER (si está, espera a que exista ese archivo),
// ARCLI_TEST_WITHOUT_FLUSH (si está, las bases de ARCLI no esperan al disco).
/* global process, setTimeout */
import fs, { closeSync, existsSync, openSync, rmSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [mode, target, ...args] = process.argv.slice(2);
const CUIT = '20111111112';

// Síncrono en todos los sistemas: process.stdout sobre un pipe no lo es en todos.
const say = (value) => writeSync(1, `${typeof value === 'string' ? value : JSON.stringify(value)}\n`);
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function waitForBarrier() {
  const barrier = process.env.ARCLI_TEST_BARRIER;

  if (!barrier) return;

  say('listo');

  while (!existsSync(barrier)) sleep(2);
}

/**
 * Un módulo de src/services/data compilado en dist/. El store se abre por el index, como lo va a abrir el CLI (ARQ-33):
 * así se prueba también que el index compilado resuelve. El turno y el driver son internos y se piden directo.
 */
const importDist = (name) => import(pathToFileURL(join(process.env.ARCLI_TEST_DIST, 'services', 'data', name)).href);

async function openStore(options = {}) {
  const { openSqliteVoucherRecordStore } = await importDist('index.js');

  return openSqliteVoucherRecordStore({
    clock: { now: () => new Date() },
    cuit: CUIT,
    dataDirectory: target,
    environment: 'testing',
    version: '9.9.9-test',
    ...options,
  });
}

const record = (numero) => ({
  cae: String(76_000_000_000_000 + numero),
  fecha: '2026-11-26',
  fuente: 'emitido',
  numero,
  puntoVenta: 2,
  servicio: 'wsfe',
  tipo: 11,
  totalCentavos: 100 + numero,
});

// `busy`: qué sentencia dio SQLITE_BUSY, cómo esperó y cuánto (ARQ-31), si el error vino de ahí.
const describeError = (error) => ({
  busy: error?.cause?.busy,
  message: String(error?.message),
  name: error?.name,
  reason: error?.reason,
});

/** `node:sqlite` sin el aviso de Node 22: para los modos crudos y `withoutFlush`. */
function quietSqlite() {
  const original = process.emitWarning;

  process.emitWarning = (warning, ...rest) => {
    if (!String(warning).includes('SQLite')) Reflect.apply(original, process, [warning, ...rest]);
  };

  try {
    return process.getBuiltinModule('node:sqlite');
  } finally {
    process.emitWarning = original;
  }
}

/** SQLite directo: solo para los modos crudos. */
function rawDatabase(file) {
  const { DatabaseSync } = quietSqlite();

  return new DatabaseSync(file, { timeout: 5000 });
}

/** Como `src/__tests__/sqlite-without-disk-flush.ts` en los unitarios, debajo del driver y con el -journal en disco. */
function withoutFlush() {
  const { Database, DatabaseSync } = quietSqlite();

  for (const { prototype } of new Set([Database ?? DatabaseSync, DatabaseSync])) {
    const { exec } = prototype;

    prototype.exec = function (sql) {
      return exec.call(
        this,
        sql
          .replace(/^PRAGMA synchronous = (?:FULL|EXTRA)$/, 'PRAGMA synchronous = OFF')
          .replace(/^PRAGMA fullfsync = 1$/, 'PRAGMA fullfsync = 0'),
      );
    };
  }

  // Lo mismo al escribir un JSON de la config: la librería toma `fsyncSync` al cargarse, después de esto.
  fs.fsyncSync = () => undefined;
}

const migration = (hang) => ({
  version: 1002,
  up(exec) {
    exec('ALTER TABLE comprobantes ADD COLUMN prueba TEXT');

    if (hang) {
      say('medio');
      sleep(60_000);
    }
  },
});

/** Un JSON de la carpeta de datos (`config`, `monotributo`), como lo abre el CLI. */
async function openConfig(configName) {
  const url = pathToFileURL(join(process.env.ARCLI_TEST_DIST, 'services', 'files', 'conf-config-store.js'));
  const { openConfConfigStore } = await import(url.href);

  return openConfConfigStore({ configName, cwd: target, invalid: 'throw' });
}

async function openPending() {
  const { openSqlitePendingStore } = await importDist('index.js');

  return openSqlitePendingStore({
    clock: { now: () => new Date() },
    cuit: CUIT,
    dataDirectory: target,
    environment: 'testing',
    onRecovered: () => undefined,
    onTablesRestored: () => undefined,
    version: '9.9.9-test',
  });
}

/** La solicitud de una Factura C, con ese número. */
const request = (numero) => ({
  CantReg: 1,
  CbteDesde: numero,
  CbteFch: '20261126',
  CbteHasta: numero,
  CbteTipo: 11,
  ImpTotal: 100,
  MonId: 'PES',
  PtoVta: 2,
});

const modes = {
  /** tomar <carpeta> <id> <número>: toma ese pendiente, que nunca se mandó, y dice qué le contestó. */
  async tomar() {
    const [id, numero] = args;
    const store = await openPending();

    waitForBarrier();

    try {
      say({ kind: (await store.take({ id, intento: 0 }, request(Number(numero)))).kind });
    } catch (error) {
      say({ error: describeError(error) });
    }
  },

  /** por-mandar <carpeta>: guarda una emisión, dice su id apenas vuelve y se queda como esperando a ARCA (lo matan). */
  async 'por-mandar'() {
    const { id } = await (
      await openPending()
    ).create({
      entrada: { montoTotal: 100 },
      origen: 'emision',
      puntoVenta: 2,
      servicio: 'wsfe',
      solicitud: request(41),
      tipo: 11,
    });

    say(id);
    sleep(120_000);
  },

  /** guardar <carpeta> <desde> <cantidad> [espera ms]: guarda de a uno y dice cuántos y qué errores. */
  async guardar() {
    const [from, count, busyTimeoutMs] = args.map(Number);
    const store = await openStore(busyTimeoutMs ? { busyTimeoutMs } : {});
    const result = { errors: [], outcomes: {} };
    const started = Date.now();

    waitForBarrier();

    for (let numero = from; numero < from + count; numero += 1) {
      try {
        const { kind } = await store.save(record(numero));

        result.outcomes[kind] = (result.outcomes[kind] ?? 0) + 1;
      } catch (error) {
        result.errors.push(describeError(error));
      }
    }

    say({ ...result, ms: Date.now() - started });
  },

  /** confirmador <carpeta> <desde>: guarda sin parar y avisa cada número recién guardado. */
  async confirmador() {
    const store = await openStore();

    for (let numero = Number(args[0]); ; numero += 1) {
      await store.save(record(numero));
      say(String(numero));
    }
  },

  /** migrar <carpeta> <colgar: si|no> <número>: abre con una menor de prueba (1002) y guarda uno. */
  async migrar() {
    const [hang, numero] = args;
    const store = await openStore({ extraMigrations: [migration(hang === 'si')] });

    waitForBarrier();

    try {
      say({ outcome: await store.save(record(Number(numero))) });
    } catch (error) {
      say({ error: describeError(error) });
    }
  },

  /** avisos <carpeta>: guarda uno y después emite avisos que no son el de SQLite: tienen que salir. */
  async avisos() {
    await (await openStore()).save(record(1));
    process.emitWarning('otro experimento', 'ExperimentalWarning');
    process.emitWarning('SQLite otro', { type: 'DeprecationWarning' });
    process.emitWarning('aviso común');
    // Los avisos salen en el siguiente tick.
    await new Promise((resolve) => setTimeout(resolve, 50));
    say('ok');
  },

  /** escritor <carpeta> <desde>: guarda sin parar, con 1 ms entre uno y otro, hasta que lo matan (ARQ-12 PR 4b). */
  async escritor() {
    const store = await openStore({ backups: { enabled: false } });

    for (let numero = Number(args[0]); ; numero += 1) {
      await store.save(record(numero));
      say(String(numero));
      sleep(1);
    }
  },

  /**
   * copiar <carpeta> <días> <desde>: un guardado por día, desde el 1/1/2030, con las copias diarias prendidas: cada uno
   * hace la copia de su día (ARQ-12 PR 4b).
   */
  async copiar() {
    const [days, from] = args.map(Number);
    let now = new Date('2030-01-01T15:00:00.000Z');
    const store = await openStore({ backups: { enabled: true }, clock: { now: () => new Date(now) } });
    const result = { errors: [], outcomes: {} };

    for (let day = 0; day < days; day += 1) {
      now = new Date(Date.parse('2030-01-01T15:00:00.000Z') + day * 24 * 60 * 60 * 1000);

      try {
        const { kind } = await store.save(record(from + day));

        result.outcomes[kind] = (result.outcomes[kind] ?? 0) + 1;
      } catch (error) {
        result.errors.push(describeError(error));
      }
    }

    say(result);
  },

  /** guardar-uno <carpeta> <número>: guarda uno y dice lo que devolvió entero, o el error (ARQ-12 PR 4b). */
  async 'guardar-uno'() {
    const store = await openStore({ backups: { enabled: false } });

    waitForBarrier();

    try {
      say({ outcome: await store.save(record(Number(args[0]))) });
    } catch (error) {
      say({ error: describeError(error) });
    }
  },

  /** abrir <archivo> <ms>: abre la base con SQLite (en Windows, sin dejar moverla), avisa y la cierra a los ms. */
  abrir() {
    const database = rawDatabase(target);

    try {
      database.exec('PRAGMA schema_version');
    } catch {
      // Dañada: igual queda abierta, que es lo que importa.
    }

    say('abierto');
    sleep(Number(args[0]));
    database.close();
    say('cerrado');
  },

  /**
   * turno <archivo del turno> <veces> <marca>: toma el turno de la base (el de dist/) `veces` veces; adentro crea la
   * marca con `wx` (si ya está, otro tiene el turno a la vez), espera un poco y la borra. Dice cuántas veces se
   * encontró con otro adentro (revisión de #318).
   */
  async turno() {
    const [times, marker] = [Number(args[0]), args[1]];
    const { withDatabaseLock } = await importDist('database-lock.js');
    const { loadSqliteDriver } = await importDist('sqlite-driver.js');
    const driver = await loadSqliteDriver();
    let overlaps = 0;

    waitForBarrier();

    for (let index = 0; index < times; index += 1) {
      await withDatabaseLock(driver, target, () => {
        try {
          closeSync(openSync(marker, 'wx'));
        } catch {
          overlaps += 1;
        }

        sleep(5);
        rmSync(marker, { force: true });
      });
    }

    say({ overlaps });
  },

  /** tener-turno <archivo del turno>: toma el turno, avisa y no lo suelta nunca (lo matan). */
  async 'tener-turno'() {
    const { withDatabaseLock } = await importDist('database-lock.js');
    const { loadSqliteDriver } = await importDist('sqlite-driver.js');

    await withDatabaseLock(await loadSqliteDriver(), target, () => {
      say('tomado');
      sleep(120_000);
    });
  },

  /** config-guardar <carpeta> <nombre> <prefijo> <veces>: guarda esa cantidad de claves propias, de a una. */
  async 'config-guardar'() {
    const [configName, prefix, times] = args;
    const store = await openConfig(configName);

    waitForBarrier();

    for (let index = 0; index < Number(times); index += 1) {
      store.update((saved) => ({ ...saved, [`${prefix}${index}`]: index }));
    }

    say('guardado');
  },

  /** config-tener <carpeta> <nombre> <clave>: queda en medio de un cambio hasta que exista ARCLI_TEST_BARRIER. */
  async 'config-tener'() {
    const [configName, key] = args;
    const store = await openConfig(configName);

    store.update((saved) => {
      waitForBarrier();

      return { ...saved, [key]: true };
    });
    say('guardado');
  },

  /** sostener <archivo> <ms>: toma la base con BEGIN IMMEDIATE, avisa y la suelta a los ms. */
  sostener() {
    const database = rawDatabase(target);

    database.exec('BEGIN IMMEDIATE');
    say('tomado');
    sleep(Number(args[0]));
    database.exec('ROLLBACK');
    database.close();
    say('soltado');
  },

  /** victima <archivo>: una transacción grande que nunca termina, con el -journal caliente; la matan a la mitad. */
  victima() {
    const database = rawDatabase(target);
    const insert = database.prepare(
      "INSERT INTO eventos (tipo, ocurrido_el, version_arcli, datos) VALUES ('victima', '2026-11-26T15:00:00.000Z', 'x', :datos)",
    );

    database.exec('PRAGMA cache_size = 10; BEGIN IMMEDIATE');

    for (let index = 0; index < 300; index += 1) insert.run({ datos: JSON.stringify({ relleno: 'x'.repeat(2000) }) });

    say('medio');

    for (let index = 0; index < 1_000_000; index += 1) {
      insert.run({ datos: JSON.stringify({ relleno: 'y'.repeat(2000) }) });
    }
  },
};

if (process.env.ARCLI_TEST_WITHOUT_FLUSH) withoutFlush();

await modes[mode]();
