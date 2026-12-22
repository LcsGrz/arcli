import { copyFileSync, mkdirSync, readdirSync, readFileSync, renameSync, truncateSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';

import type { ArcliEnvironment } from '../../../modules/config/config.schemas';
import {
  billingRequest,
  emissionPending,
  queuedPending,
} from '../../../modules/pending/__tests__/pending-store.fixtures';
import type { NewPending, StoredPending } from '../../../modules/pending/pending-store';
import type { LocalDataRecovery } from '../../../modules/vouchers/voucher-record-store';
import { restoreVoucherBackup } from '../backups';
import { openSqlitePendingStore, type SqlitePendingStoreOptions } from '../index';

import {
  APPLICATION_ID,
  backupNames,
  backupsFolder,
  CUIT,
  expectLocalDataError,
  fingerprint,
  health,
  inMemory,
  inspect,
  makeOld,
  movableClock,
  openStore,
  OTHER_CUIT,
  permissions,
  scalar,
  SCHEMA_V1,
  temporaryDataDirectory,
  VERSION,
  voucherRecord,
  withPermissions,
} from './local-data.fixtures';

/* Lo propio de pendientes.db: el archivo, la base dañada y lo que nunca se guarda. El puerto lo prueba el contrato. */

const pendingFile = (dataDirectory: string, cuit = CUIT, environment: ArcliEnvironment = 'testing') =>
  join(dataDirectory, 'datos', cuit, environment, 'pendientes.db');

function openPending(dataDirectory: string, options: Partial<SqlitePendingStoreOptions> = {}) {
  return openSqlitePendingStore({
    clock: movableClock(),
    cuit: CUIT,
    environment: 'testing',
    onRecovered: () => undefined,
    onTablesRestored: () => undefined,
    version: VERSION,
    ...options,
    dataDirectory,
  });
}

/** Una base con un pendiente en la cola. */
async function withPending() {
  const dataDirectory = temporaryDataDirectory();
  const pending = await openPending(dataDirectory).create(queuedPending());

  return { dataDirectory, file: pendingFile(dataDirectory), pending };
}

describe('pendientes.db: el archivo', () => {
  it('va en la carpeta del CUIT y el entorno, con una base por entorno', async () => {
    const { dataDirectory, file } = await withPending();

    expect(health(file)).toEqual({ applicationId: APPLICATION_ID, check: 'ok', version: SCHEMA_V1 });
    await expect(openPending(dataDirectory, { environment: 'produccion' }).list()).resolves.toEqual([]);
    expect(readdirSync(join(dataDirectory, 'datos', CUIT))).toEqual(['testing']);
  });

  it('tiene el esquema de referencia', async () => {
    const { file } = await withPending();
    const objects = (database: DatabaseSync) =>
      database
        .prepare('SELECT name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY name')
        .all()
        .map(({ name, sql }) => [name, String(sql).replace(/\s+/g, ' ')]);
    const reference = readFileSync(new URL('fixtures/pendientes-v1.sql', import.meta.url), 'utf8');

    expect(inspect(file, objects)).toEqual(inMemory(reference, objects));
  });

  it('leer, cambiar o vaciar sin base no crea nada', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openPending(dataDirectory);

    await store.list();
    await store.record({ id: 'x', intento: 1 }, { hecho: 'descartado' });
    await store.emptyClosed();
    expect(readdirSync(dataDirectory)).toEqual([]);
  });

  it.runIf(withPermissions)('solo la puede leer su dueño', async () => {
    const { file } = await withPending();

    expect(permissions(file)).toBe(0o600);
    expect(permissions(dirname(file))).toBe(0o700);
  });

  it.each([
    [OTHER_CUIT, 'testing'],
    [CUIT, 'produccion'],
  ] as const)('copiada a la carpeta de %s/%s no se usa ni se toca', async (cuit, environment) => {
    const { dataDirectory, file } = await withPending();
    const target = pendingFile(dataDirectory, cuit, environment);

    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(file, target);

    const before = fingerprint(target);
    const store = openPending(dataDirectory, { cuit, environment });

    await expectLocalDataError(store.list(), 'mismatch');
    await expectLocalDataError(store.create(queuedPending()), 'mismatch');
    expect(fingerprint(target)).toEqual(before);
  });
});

describe('pendientes.db dañada o perdida', () => {
  /** Deja en copias/ una copia sana, como la de antes de migrar. */
  function leaveBackup(dataDirectory: string, file: string): void {
    mkdirSync(backupsFolder(dataDirectory), { recursive: true });
    copyFileSync(file, join(backupsFolder(dataDirectory), 'pendientes-2026-11-26-110000-antes-de-1001.db'));
  }

  it('leer avisa que está dañada, sin tocarla', async () => {
    const { dataDirectory, file } = await withPending();

    truncateSync(file, 100);

    const before = fingerprint(file);

    await expectLocalDataError(openPending(dataDirectory).list(), 'damaged');
    expect(fingerprint(file)).toEqual(before);
  });

  it.each(['create', 'record'] as const)(
    '%s la aparta, sigue con una vacía y avisa; nunca revive la fila de una copia',
    async (operation) => {
      const { dataDirectory, file, pending } = await withPending();
      const recoveries: LocalDataRecovery[] = [];

      leaveBackup(dataDirectory, file);
      truncateSync(file, 100);
      makeOld(file);

      const store = openPending(dataDirectory, { onRecovered: (recovered) => recoveries.push(recovered) });

      if (operation === 'create') {
        const created = await store.create(queuedPending());

        await expect(store.list()).resolves.toEqual([created]);
      } else {
        await expect(store.record(pending, { hecho: 'descartado' })).resolves.toEqual({ kind: 'not-found' });
        await expect(store.list()).resolves.toEqual([]);
      }

      expect(recoveries).toEqual([{ setAside: expect.stringMatching(/pendientes\.rota-.*\.db$/) }]);
      expect(readFileSync(recoveries[0]!.setAside!)).toHaveLength(100);
    },
  );

  it.each<[string, (file: string) => void]>([
    ['dañada', (file) => truncateSync(file, 100)],
    ['sin su tabla', (file) => inspect(file, (database) => database.exec('DROP TABLE pendientes'))],
  ])('vaciar los cerrados con la base %s no la repone ni la toca', async (_name, damage) => {
    const { dataDirectory, file } = await withPending();
    const repaired = vi.fn();

    damage(file);
    makeOld(file);

    const before = fingerprint(file);
    const store = openPending(dataDirectory, { onRecovered: repaired, onTablesRestored: repaired });

    await expect(store.emptyClosed()).rejects.toThrow();
    await expectLocalDataError(store.list(), 'damaged');
    expect(fingerprint(file)).toEqual(before);
    expect(readdirSync(dirname(file))).toEqual(['pendientes.db']);
    expect(repaired).not.toHaveBeenCalled();
  });

  it.each(['rota', 'reemplazada'])('si falta y quedó una %s o una copia, tampoco la revive', async (reason) => {
    const { dataDirectory, file } = await withPending();
    const setAside = join(dirname(file), `pendientes.${reason}-2026-11-26-120000.db`);
    const recoveries: LocalDataRecovery[] = [];

    leaveBackup(dataDirectory, file);
    renameSync(file, setAside);

    const store = openPending(dataDirectory, { onRecovered: (recovered) => recoveries.push(recovered) });
    const created = await store.create(queuedPending());

    await expect(store.list()).resolves.toEqual([created]);
    expect(recoveries).toEqual([{ missing: true, setAside }]);
  });

  it('sin su tabla, la vuelve a crear vacía y avisa', async () => {
    const { dataDirectory, file } = await withPending();
    const restored: string[] = [];

    inspect(file, (database) => database.exec('DROP TABLE pendientes'));
    await openPending(dataDirectory, { onTablesRestored: (tables) => restored.push(...tables) }).create(
      queuedPending(),
    );

    expect(restored).toEqual(['pendientes']);
  });

  it('restaurar comprobantes.db no la toca', async () => {
    const { dataDirectory, file } = await withPending();
    const clock = movableClock();

    await openStore(dataDirectory, { backups: { enabled: true }, clock }).save(voucherRecord());

    const before = fingerprint(file);
    const [copy = ''] = backupNames(dataDirectory);

    await restoreVoucherBackup(
      { clock, cuit: CUIT, dataDirectory, environment: 'testing', version: VERSION },
      join(backupsFolder(dataDirectory), copy),
    );
    expect(fingerprint(file)).toEqual(before);
  });
});

describe('lo que nunca queda en pendientes.db', () => {
  const TOKEN = 'PD94bWwgdmVyc2lvbj0iMS4wIj8-TOKEN';
  const SIGN = 'FIRMA-secreta-de-ARCA';
  const auth = { Cuit: Number(CUIT), Sign: SIGN, Token: TOKEN };

  it('ni el token ni la firma, aunque la solicitud los traiga', async () => {
    const { dataDirectory, file } = await withPending();
    const store = openPending(dataDirectory);
    const solicitud = { ...billingRequest(), Auth: auth, Opcionales: [{ Id: '1', Valor: 'x', token: TOKEN }] };
    const created = await store.create(emissionPending(solicitud));

    await store.record(created, { error: { texto: 'timeout' }, hecho: 'sin-respuesta' });
    await store.record(created, { hecho: 'numero-libre' });
    await expect(store.take(created, solicitud)).resolves.toMatchObject({ kind: 'done' });

    const bytes = readFileSync(file);

    // Control: lo demás de la solicitud sí está.
    expect(bytes.includes('CondicionIVAReceptorId')).toBe(true);
    expect(bytes.includes(TOKEN)).toBe(false);
    expect(bytes.includes(SIGN)).toBe(false);
  });

  // Los `@ts-expect-error` son la otra mitad: el tipo tampoco lo permite.
  it('ni un objeto de error, una respuesta cruda o un certificado', async () => {
    const { dataDirectory, file } = await withPending();
    const store = openPending(dataDirectory);
    const axiosError = Object.assign(new Error('timeout'), { config: { data: `<Token>${TOKEN}</Token>` } });
    // @ts-expect-error Un Error no es el error de un pendiente.
    const error: NonNullable<StoredPending['error']> = axiosError;
    const queued = queuedPending();
    const smuggled: NewPending[] = [
      { ...queued, error: { ...error, texto: 'timeout' } },
      // @ts-expect-error La respuesta de ARCA no tiene dónde ir.
      { ...queued, respuesta: { Auth: auth } },
      // @ts-expect-error El certificado no es de la entrada.
      { ...queued, entrada: { certificado: SIGN } },
      // @ts-expect-error Ni del contexto.
      { ...queued, contexto: { clave: SIGN } },
    ];

    for (const pending of smuggled) {
      await expect(store.create(pending)).rejects.toMatchObject({ code: 'INPUT_VALIDATION_ERROR' });
    }

    const created = await store.create(emissionPending());

    await expect(store.record(created, { error, hecho: 'sin-respuesta' })).rejects.toMatchObject({
      code: 'INPUT_VALIDATION_ERROR',
    });

    const bytes = readFileSync(file);

    expect(bytes.includes(TOKEN)).toBe(false);
    expect(bytes.includes(SIGN)).toBe(false);
  });

  it('un hallazgo con un dato inválido se rechaza sin cambiar nada', async () => {
    const { dataDirectory } = await withPending();
    const store = openPending(dataDirectory);
    const { id } = await store.create(emissionPending());
    const unconfirmed = await store.record({ id, intento: 1 }, { error: { texto: 'timeout' }, hecho: 'sin-respuesta' });

    await expect(
      store.record({ id, intento: 1 }, { hallazgo: { fecha: '20261126' }, hecho: 'numero-de-otro' }),
    ).rejects.toMatchObject({ details: { campos: ['hallazgo.fecha'] } });
    await expect(store.find(id)).resolves.toEqual((unconfirmed as { pending: unknown }).pending);
  });

  it('lo vaciado tampoco queda en el archivo', async () => {
    const dataDirectory = temporaryDataDirectory();
    const clock = movableClock();
    const store = openPending(dataDirectory, { clock });
    const file = pendingFile(dataDirectory);
    const created = await store.create(emissionPending());

    await store.record(created, { cae: '76000000000001', fuente: 'respuesta', hecho: 'emitido', numero: 41 });
    expect(readFileSync(file).includes('Juana Prueba')).toBe(true);

    clock.set('2027-01-26T15:00:00.000Z');
    await expect(store.emptyClosed()).resolves.toBe(1);

    const bytes = readFileSync(file);

    for (const text of ['Juana Prueba', 'Clases de noviembre', '12345678']) {
      expect(bytes.includes(text), text).toBe(false);
    }

    expect(inspect(file, (database) => scalar(database, 'SELECT count(*) FROM pendientes'))).toBe(1);
  });
});
