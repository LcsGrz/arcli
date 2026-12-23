import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { AppError } from '../../../lib/errors/app-error';
import { serializeError } from '../../../lib/errors/serialize-error';
import { stripAnsi } from '../../../ui/primitives';
import { LocalDataError } from '../local-data-error';
import { InvalidLocalDataCuitError } from '../local-data-files';
import { readLocalDataStatus } from '../local-data-status';
import { formatLocalDataStatusAsText, serializeLocalDataStatus } from '../local-data-status.presenter';

import { backupView, fakeLocalDataPort } from './local-data-port.fixtures';

/** DATOS-1: lo que arma `arcli datos` (y Configuración > Datos locales) a partir de lo que dice cada base. */

const DATA_DIRECTORY = join('/', 'Users', 'ana-ficticia', 'arcli');
const request = { backupsEnabled: true, cuit: '20111111112', dataDirectory: DATA_DIRECTORY };

describe('readLocalDataStatus (DATOS-1)', () => {
  it('sin nada guardado: producción, testing y clientes, sin crear, con la carpeta del CUIT', async () => {
    const status = await readLocalDataStatus(fakeLocalDataPort(), request);

    expect(status).toEqual({
      backupsEnabled: true,
      cuit: '20111111112',
      databases: [
        { base: 'comprobantes', environment: 'produccion', exists: false, records: 0, setAside: [] },
        { base: 'comprobantes', environment: 'testing', exists: false, records: 0, setAside: [] },
        { base: 'clientes', environment: null, exists: false, records: 0, setAside: [] },
      ],
      folder: join(DATA_DIRECTORY, 'datos', '20111111112'),
    });
  });

  it('cada base con su tamaño, registros, apartadas y la copia más nueva', async () => {
    const newest = backupView('comprobantes-2026-11-27-120000.db', '2026-11-27T15:00:00.000Z');
    const port = fakeLocalDataPort({
      backups: {
        'comprobantes-testing': [newest, backupView('comprobantes-2026-11-26-120000.db', '2026-11-26T15:00:00.000Z')],
      },
      descriptions: {
        clientes: { exists: true, records: 2, setAside: ['/x/clientes.danada-2026-11-20-100000.db'], sizeBytes: 10 },
        'comprobantes-testing': { exists: true, records: 4, setAside: [], sizeBytes: 20 },
      },
    });

    const { databases } = await readLocalDataStatus(port, { ...request, environments: ['testing'] });

    expect(databases).toEqual([
      {
        base: 'comprobantes',
        environment: 'testing',
        exists: true,
        lastBackup: newest,
        records: 4,
        setAside: [],
        sizeBytes: 20,
      },
      {
        base: 'clientes',
        environment: null,
        exists: true,
        records: 2,
        setAside: ['/x/clientes.danada-2026-11-20-100000.db'],
        sizeBytes: 10,
      },
    ]);
    // Mirar no pide contar lo guardado después de nada.
    expect(port.calls.describe.every(({ since }) => since === undefined)).toBe(true);
  });

  it('pendientes solo donde hay una base, sin pedir copias, y dañada no manda a restaurar', async () => {
    const port = fakeLocalDataPort({
      descriptions: {
        'pendientes-testing': { exists: true, problem: 'damaged', records: 0, setAside: [], sizeBytes: 20 },
      },
    });
    const listed: string[] = [];
    const status = await readLocalDataStatus(
      { ...port, listBackups: (database) => (listed.push(database.base), port.listBackups(database)) },
      request,
    );
    const text = stripAnsi(formatLocalDataStatusAsText(status)).replace(/[│┃╏\s]+/g, ' ');

    expect(status.databases.filter(({ base }) => base === 'pendientes')).toEqual([
      {
        base: 'pendientes',
        environment: 'testing',
        exists: true,
        problem: 'damaged',
        records: null,
        setAside: [],
        sizeBytes: 20,
      },
    ]);
    expect(listed).toEqual(['comprobantes', 'comprobantes', 'clientes', 'recibidos', 'recibidos']);
    expect(text).toContain('La base de pendientes de testing está dañada. No tiene copias');
    expect(text).not.toContain('datos restaurar');
  });

  it('un CUIT que no es un CUIT no llega a una ruta ni al puerto', async () => {
    const port = fakeLocalDataPort();

    await expect(readLocalDataStatus(port, { ...request, cuit: '../x' })).rejects.toBeInstanceOf(
      InvalidLocalDataCuitError,
    );
    expect(port.calls.describe).toEqual([]);
  });

  // Decidido el 2/12: una base que no se puede leer no corta `arcli datos`.
  it('una base que no se puede leer no corta: va con su problema, lo que se sabe sin abrirla y registros null', async () => {
    const copy = backupView('clientes-2026-11-26-120000.db', '2026-11-26T15:00:00.000Z');
    const port = fakeLocalDataPort({
      backups: { clientes: [copy] },
      descriptions: {
        clientes: { exists: true, problem: 'damaged', records: 0, setAside: ['/x/clientes.danada.db'], sizeBytes: 100 },
        'comprobantes-testing': { exists: true, records: 4, setAside: [], sizeBytes: 20 },
      },
    });

    const { databases } = await readLocalDataStatus(port, { ...request, environments: ['testing'] });

    expect(databases).toEqual([
      { base: 'comprobantes', environment: 'testing', exists: true, records: 4, setAside: [], sizeBytes: 20 },
      {
        base: 'clientes',
        environment: null,
        exists: true,
        lastBackup: copy,
        problem: 'damaged',
        records: null,
        setAside: ['/x/clientes.danada.db'],
        sizeBytes: 100,
      },
    ]);
  });

  it('un LocalDataError que el puerto lanza (en vez de devolverlo como problema): LOCAL_DATA_ERROR sin la ruta', async () => {
    const port = fakeLocalDataPort({
      describeError: { clientes: new LocalDataError('read-only', '/x/clientes.db: sin permiso.') },
    });
    const error = await readLocalDataStatus(port, request).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(AppError);
    expect(serializeError(error)).toMatchObject({ codigo: 'LOCAL_DATA_ERROR', detalles: { motivo: 'solo-lectura' } });
    expect(JSON.stringify(serializeError(error))).not.toContain('/x/');
  });

  it('un error que no es de la base sale como vino', async () => {
    const bug = new TypeError('bug');

    await expect(readLocalDataStatus(fakeLocalDataPort({ describeError: { clientes: bug } }), request)).rejects.toBe(
      bug,
    );
  });

  it('el JSON sale con copias apagadas y la carpeta enmascarada', async () => {
    const status = await readLocalDataStatus(fakeLocalDataPort(), { ...request, backupsEnabled: false });

    expect(serializeLocalDataStatus(status)).toMatchObject({ carpeta: '.../datos/20111111112', copias: false });
  });
});
