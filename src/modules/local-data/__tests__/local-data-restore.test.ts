import { basename, join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { serializeError } from '../../../lib/errors/serialize-error';
import { failureOf } from '../../../testing/failures';
import { localDataRestoreConfirmationError } from '../local-data-app-errors';
import { serializeLocalDataBackups, serializeLocalRestore } from '../local-data-backups.presenter';
import { LocalDataError, type LocalDataErrorReason } from '../local-data-error';
import { planLocalRestore, resolveRestoreDatabase, runLocalRestore } from '../local-data-restore';
import type { LocalDataBackupView } from '../local-data-status';

import { backupView, fakeLocalDataPort, FOLDER } from './local-data-port.fixtures';

/** `detalles.motivo`, con el vocabulario de `guardadoLocal.motivo` (decidido el 2/12). */
const MOTIVOS: Readonly<Record<LocalDataErrorReason, string>> = {
  damaged: 'danada',
  'disk-full': 'disco-lleno',
  locked: 'base-tomada',
  mismatch: 'otra-base',
  'newer-version': 'version-nueva',
  'path-too-long': 'ruta-larga',
  'read-only': 'solo-lectura',
  unavailable: 'no-disponible',
};

/** DATOS-1: `arcli datos restaurar <copia|ultima>` y Restaurar una copia del asistente, en el núcleo. */

const COPY_27 = backupView('comprobantes-2026-11-27-120000.db', '2026-11-27T15:00:00.000Z');
const COPY_26 = backupView('comprobantes-2026-11-26-120000.db', '2026-11-26T15:00:00.000Z');
const CLIENTS_26 = backupView('clientes-2026-11-26-120000.db', '2026-11-26T15:00:00.000Z');
/** La más nueva de todas: `ultima` sola no la puede elegir. */
const RECEIVED_28 = backupView('recibidos-2026-11-28-120000.db', '2026-11-28T15:00:00.000Z');

const withCopies = (extra: Parameters<typeof fakeLocalDataPort>[0] = {}) =>
  fakeLocalDataPort({
    backups: {
      clientes: [CLIENTS_26],
      'comprobantes-testing': [COPY_27, COPY_26],
      'recibidos-testing': [RECEIVED_28],
    },
    descriptions: {
      clientes: { exists: true, records: 2, savedSince: 1, setAside: [] },
      'comprobantes-testing': { exists: true, records: 4, savedSince: 3, setAside: [] },
    },
    ...extra,
  });

const request = (backup: string, clients = false) => ({ backup, clients, environment: 'testing' as const });
const receivedRequest = (backup: string) => ({ ...request(backup), received: true });

describe('resolveRestoreDatabase (DATOS-1, P2)', () => {
  it.each([
    [
      'un nombre de comprobantes',
      request('comprobantes-2026-11-26-120000.db'),
      { base: 'comprobantes', environment: 'testing' },
    ],
    ['ultima', request('ultima'), { base: 'comprobantes', environment: 'testing' }],
    ['ultima --clientes', request('ultima', true), { base: 'clientes' }],
    ['un nombre clientes-….db, sin --clientes', request('clientes-2026-11-26-120000.db'), { base: 'clientes' }],
    ['ultima --recibidos', receivedRequest('ultima'), { base: 'recibidos', environment: 'testing' }],
    [
      'un nombre recibidos-….db, sin --recibidos',
      request('recibidos-2026-11-28-120000.db'),
      { base: 'recibidos', environment: 'testing' },
    ],
    // El flag le gana al nombre.
    [
      'un nombre clientes-….db con --recibidos',
      receivedRequest('clientes-2026-11-26-120000.db'),
      { base: 'recibidos', environment: 'testing' },
    ],
    [
      'un nombre comprobantes-….db con --recibidos',
      receivedRequest('comprobantes-2026-11-26-120000.db'),
      { base: 'recibidos', environment: 'testing' },
    ],
    ['un nombre recibidos-….db con --clientes', request('recibidos-2026-11-28-120000.db', true), { base: 'clientes' }],
  ])('%s', (_name, given, expected) => {
    expect(resolveRestoreDatabase(given)).toEqual(expected);
  });
});

describe('planLocalRestore (DATOS-1)', () => {
  it('por nombre: la copia, si hay base y lo guardado después de su fecha, sin restaurar', async () => {
    const port = withCopies();

    await expect(planLocalRestore(port, request(basename(COPY_26.path)))).resolves.toEqual({
      backup: COPY_26,
      currentExists: true,
      database: { base: 'comprobantes', environment: 'testing' },
      savedAfter: 3,
    });
    expect(port.calls.describe).toEqual([
      { database: { base: 'comprobantes', environment: 'testing' }, since: COPY_26.createdAt },
    ]);
    expect(port.calls.restore).toEqual([]);
  });

  it('ultima: la más nueva; con --clientes, la de clientes', async () => {
    await expect(planLocalRestore(withCopies(), request('ultima'))).resolves.toMatchObject({ backup: COPY_27 });
    await expect(planLocalRestore(withCopies(), request('ultima', true))).resolves.toMatchObject({
      backup: CLIENTS_26,
      database: { base: 'clientes' },
      savedAfter: 1,
    });
  });

  it.each([
    ['una copia que no está', 'comprobantes-2026-01-01-120000.db'],
    [
      'una ruta, aunque termine en el nombre de una copia',
      join('..', '..', 'otra', 'comprobantes-2026-11-26-120000.db'),
    ],
    ['la ruta entera de una copia de la lista', COPY_26.path],
    ['algo que no es una copia', 'comprobantes.db'],
    ['una de comprobantes con --clientes', 'comprobantes-2026-11-26-120000.db'],
  ])('%s: LOCAL_DATA_ERROR no-existe con arcli datos copias de esa base, sin tocar nada', async (name, backup) => {
    const port = withCopies();
    const clients = name.includes('--clientes');

    expect(await failureOf(() => planLocalRestore(port, request(backup, clients)))).toMatchObject({
      codigo: 'LOCAL_DATA_ERROR',
      detalles: { motivo: 'no-existe' },
      sugerencia: expect.stringContaining(
        clients ? '`arcli datos copias --clientes`' : '`arcli datos copias --testing`',
      ),
    });
    expect(port.calls.restore).toEqual([]);
  });

  it('ultima --recibidos: la de recibidos', async () => {
    await expect(planLocalRestore(withCopies(), receivedRequest('ultima'))).resolves.toMatchObject({
      backup: RECEIVED_28,
      database: { base: 'recibidos', environment: 'testing' },
    });
  });

  it.each([
    ['una de clientes con --recibidos', receivedRequest(basename(CLIENTS_26.path)), '--recibidos'],
    ['una de comprobantes con --recibidos', receivedRequest(basename(COPY_26.path)), '--recibidos'],
    ['una de recibidos con --clientes', request(basename(RECEIVED_28.path), true), '--clientes'],
  ])('%s: no-existe, sin restaurar ninguna', async (_name, given, flag) => {
    const port = withCopies();

    expect(await failureOf(() => planLocalRestore(port, given))).toMatchObject({
      codigo: 'LOCAL_DATA_ERROR',
      detalles: { motivo: 'no-existe' },
      sugerencia: expect.stringContaining(`arcli datos copias ${flag}`),
    });
    expect(port.calls.restore).toEqual([]);
  });

  it('ultima sin copias: no-existe', async () => {
    expect(await failureOf(() => planLocalRestore(fakeLocalDataPort(), request('ultima')))).toMatchObject({
      codigo: 'LOCAL_DATA_ERROR',
      detalles: { motivo: 'no-existe' },
    });
  });

  it('una ruta pedida sale enmascarada en el mensaje, sin la carpeta del usuario', async () => {
    const failure = await failureOf(() => planLocalRestore(withCopies(), request(COPY_26.path)));

    expect(failure.error).toContain('.../copias/comprobantes-2026-11-26-120000.db');
    expect(failure.error).not.toContain('ana-ficticia');
  });

  // Revisión de #356: elegir la copia antes de contar. Contar abre la base y, si la migra, hace una copia de antes de
  // migrar, que no puede pasar a ser la `ultima`.
  it('ultima se elige antes de contar: una copia que aparece al abrir la base no gana', async () => {
    const backups: Record<string, LocalDataBackupView[]> = { 'comprobantes-testing': [COPY_27, COPY_26] };
    const port = fakeLocalDataPort({ backups });
    const describe = port.describe.bind(port);

    port.describe = (database, since) => {
      backups['comprobantes-testing'] = [
        backupView('comprobantes-2026-11-28-120000-antes-de-1002.db', '2026-11-28T15:00:00.000Z', 'migration'),
        COPY_27,
        COPY_26,
      ];

      return describe(database, since);
    };

    await expect(planLocalRestore(port, request('ultima'))).resolves.toMatchObject({ backup: COPY_27 });
  });

  it.each(['damaged', 'mismatch', 'newer-version'] as const)(
    'una base actual que no se puede leer (%s) se puede restaurar igual: no se sabe cuánto se guardó después',
    async (reason) => {
      const port = withCopies({
        describeError: { 'comprobantes-testing': new LocalDataError(reason, 'no se lee') },
      });

      await expect(planLocalRestore(port, request('ultima'))).resolves.toEqual({
        backup: COPY_27,
        currentExists: true,
        database: { base: 'comprobantes', environment: 'testing' },
      });
    },
  );

  it.each(['damaged', 'mismatch', 'newer-version'] as const)(
    'el puerto dice que la actual no se puede leer (%s): se restaura igual, sin saber cuánto se guardó después',
    async (problem) => {
      const port = withCopies({
        descriptions: { 'comprobantes-testing': { exists: true, problem, records: 0, setAside: [] } },
      });

      await expect(planLocalRestore(port, request('ultima'))).resolves.toEqual({
        backup: COPY_27,
        currentExists: true,
        database: { base: 'comprobantes', environment: 'testing' },
      });
    },
  );

  it.each(['locked', 'read-only', 'unavailable'] as const)(
    'el puerto dice que la actual no se puede leer (%s): LOCAL_DATA_ERROR, porque restaurar tampoco podría',
    async (problem) => {
      const port = withCopies({
        descriptions: { 'comprobantes-testing': { exists: true, problem, records: 0, setAside: [] } },
      });

      expect(await failureOf(() => planLocalRestore(port, request('ultima')))).toMatchObject({
        codigo: 'LOCAL_DATA_ERROR',
        detalles: { motivo: MOTIVOS[problem] },
      });
      expect(port.calls.restore).toEqual([]);
    },
  );

  it('si no se pueden listar las copias: LOCAL_DATA_ERROR con su motivo, sin contar ni restaurar', async () => {
    const port = withCopies();

    port.listBackups = () => Promise.reject(new LocalDataError('read-only', '/Users/ana-ficticia/copias'));

    expect(await failureOf(() => planLocalRestore(port, request('ultima')))).toMatchObject({
      codigo: 'LOCAL_DATA_ERROR',
      detalles: { motivo: 'solo-lectura' },
      error: 'No se puede escribir en la carpeta de datos.',
    });
    expect(port.calls.describe).toEqual([]);
    expect(port.calls.restore).toEqual([]);
  });

  it('la base tomada al contar: LOCAL_DATA_ERROR locked', async () => {
    const port = withCopies({ describeError: { 'comprobantes-testing': new LocalDataError('locked', 'tomada') } });

    expect(await failureOf(() => planLocalRestore(port, request('ultima')))).toMatchObject({
      codigo: 'LOCAL_DATA_ERROR',
      detalles: { motivo: 'base-tomada' },
      sugerencia: expect.stringContaining('otras instancias de ARCLI'),
    });
  });
});

describe('runLocalRestore (DATOS-1)', () => {
  it('restaura la copia del plan y devuelve dónde quedó la actual', async () => {
    const replaced = join(FOLDER, 'testing', 'comprobantes.reemplazada-2026-12-01-101500.db');
    const port = withCopies({ restored: { replaced } });
    const plan = await planLocalRestore(port, request('ultima'));
    const result = await runLocalRestore(port, plan);

    expect(port.calls.restore).toEqual([{ backup: COPY_27.path, database: plan.database }]);
    expect(serializeLocalRestore(result)).toEqual({
      apartada: '.../testing/comprobantes.reemplazada-2026-12-01-101500.db',
      base: 'comprobantes',
      entorno: 'testing',
      guardadosDespues: 3,
      restauradaDesde: '.../copias/comprobantes-2026-11-27-120000.db',
    });
  });

  it('sin base: sin apartada; y si no se pudo contar, guardadosDespues null', async () => {
    const port = withCopies({ describeError: { clientes: new LocalDataError('damaged', 'no se lee') } });
    const result = await runLocalRestore(port, await planLocalRestore(port, request('ultima', true)));

    expect(serializeLocalRestore(result)).toEqual({
      apartada: null,
      base: 'clientes',
      entorno: null,
      guardadosDespues: null,
      restauradaDesde: '.../copias/clientes-2026-11-26-120000.db',
    });
  });

  it.each<[LocalDataErrorReason, RegExp]>([
    ['damaged', /La copia está dañada: no se restauró nada/],
    ['mismatch', /La copia es de otro CUIT, de otro entorno o no es una base de comprobantes: no se restauró nada/],
    ['newer-version', /La copia la escribió un ARCLI más nuevo: no se restauró nada/],
    ['locked', /otro ARCLI: no se restauró nada/],
  ])('una copia o una base que no deja (%s): LOCAL_DATA_ERROR con el motivo', async (reason, message) => {
    const port = withCopies({ restoreError: new LocalDataError(reason, '/Users/ana-ficticia/…') });
    const plan = await planLocalRestore(port, request('ultima'));
    const failure = await failureOf(() => runLocalRestore(port, plan));

    expect(failure).toMatchObject({ codigo: 'LOCAL_DATA_ERROR', detalles: { motivo: MOTIVOS[reason] } });
    expect(failure.error).toMatch(message);
    expect(JSON.stringify(failure)).not.toContain('ana-ficticia');
  });
});

describe('los textos de LOCAL_DATA_ERROR (revisión de #356)', () => {
  const restoreFailure = async (reason: LocalDataErrorReason, clients = false) => {
    const port = withCopies({ restoreError: new LocalDataError(reason, 'x') });

    return failureOf(async () => runLocalRestore(port, await planLocalRestore(port, request('ultima', clients))));
  };

  it('una copia de clientes que no corresponde no habla de entornos', async () => {
    const failure = await restoreFailure('mismatch', true);

    expect(failure.error).toBe('La copia es de otro CUIT o no es una base de clientes e ítems: no se restauró nada.');
    expect(failure.sugerencia).toContain('`arcli datos copias --clientes`');
  });

  it('unavailable al restaurar: la copia puede no estar, y cómo ver cuáles hay', async () => {
    const failure = await restoreFailure('unavailable');

    expect(failure.error).toContain('No se pudo abrir la copia (puede que ya no esté)');
    expect(failure.sugerencia).toContain('`arcli datos copias --testing`');
  });

  it('una copia dañada: elegir otra de esa base', async () => {
    expect((await restoreFailure('damaged')).sugerencia).toBe('Elegí otra con `arcli datos copias --testing`.');
  });
});

describe('el JSON de arcli datos copias (DATOS-1)', () => {
  it('de comprobantes con su entorno, y de clientes con entorno null; rutas enmascaradas', () => {
    expect(
      serializeLocalDataBackups('20111111112', { base: 'comprobantes', environment: 'testing' }, [
        COPY_27,
        backupView('comprobantes-2026-11-25-120000-antes-de-1001.db', '2026-11-25T15:00:00.000Z', 'migration'),
      ]),
    ).toEqual({
      base: 'comprobantes',
      copias: [
        {
          bytes: 2048,
          fecha: '2026-11-27T15:00:00.000Z',
          nombre: 'comprobantes-2026-11-27-120000.db',
          ruta: '.../copias/comprobantes-2026-11-27-120000.db',
          tipo: 'diaria',
        },
        {
          bytes: 2048,
          fecha: '2026-11-25T15:00:00.000Z',
          nombre: 'comprobantes-2026-11-25-120000-antes-de-1001.db',
          ruta: '.../copias/comprobantes-2026-11-25-120000-antes-de-1001.db',
          tipo: 'antes-de-migrar',
        },
      ],
      cuit: '20111111112',
      entorno: 'testing',
    });
    expect(serializeLocalDataBackups('20111111112', { base: 'clientes' }, [])).toEqual({
      base: 'clientes',
      copias: [],
      cuit: '20111111112',
      entorno: null,
    });
  });
});

describe('LOCAL_DATA_RESTORE_CONFIRMATION (DATOS-1, P3 y P5)', () => {
  it('dice que no se tocó nada y sugiere --reemplazar', () => {
    expect(serializeError(localDataRestoreConfirmationError())).toMatchObject({
      codigo: 'LOCAL_DATA_RESTORE_CONFIRMATION',
      error: expect.stringContaining('no se restauró nada'),
      sugerencia: expect.stringContaining('`--reemplazar`'),
    });
  });
});
