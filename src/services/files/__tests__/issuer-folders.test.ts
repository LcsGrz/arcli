import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { addIssuer } from '../../../modules/config/add-issuer';
import { CONFIG_COPY_FILE_NAME, type ConfigFiles } from '../../../modules/config/issuer-config-store';
import {
  type IssuerFolders,
  OpenPendingsError,
  removeIssuer,
  removeIssuerAndData,
} from '../../../modules/config/remove-issuer';
import { useIssuer } from '../../../modules/config/use-issuer';
import { billingRequest, emissionPending } from '../../../modules/pending/__tests__/pending-store.fixtures';
import type { PendingStore } from '../../../modules/pending/pending-store';
import { pendingDatabaseFile, readPendingRows } from '../../../testing/pending-database';
import { removeFolder } from '../../../testing/remove-folder';
import { openSqlitePendingStore } from '../../data';
import { openConfigFiles } from '../config-files';
import { openIssuerFolders } from '../issuer-folders';

/** Sacar un CUIT, con o sin sus datos, en el disco: cortes en cada paso, otro ARCLI emitiendo y lo que no se toca. */

const ANA = '20111111112';
const ESTUDIO = '30709965812';
const clock = { now: () => new Date('2026-12-26T15:00:00Z') };

let dir = '';
let files: ConfigFiles;

const inData = (...parts: string[]) => join(dir, 'datos', ESTUDIO, ...parts);
const inCertificates = (name: string) => join(dir, 'certificados', ESTUDIO, name);
const list = () => (JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8')) as { emisores: unknown }).emisores;
const isListed = () => JSON.stringify(list()).includes(ESTUDIO);
const foldersWith = (options: Partial<Parameters<typeof openIssuerFolders>[0]> = {}) =>
  openIssuerFolders({ clock, dataDirectory: dir, ...options });

const pendingsOf = (environment: 'produccion' | 'testing' = 'testing'): PendingStore =>
  openSqlitePendingStore({
    clock,
    cuit: ESTUDIO,
    dataDirectory: dir,
    environment,
    onRecovered: () => expect.unreachable('la base no está dañada'),
    onTablesRestored: () => expect.unreachable('no faltan tablas'),
    version: '0.0.0-test',
  });

function put(path: string, content = 'x'): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);

  return path;
}

/** Todos los archivos de una carpeta, sin seguir enlaces. */
const filesOf = (root: string): string[] =>
  existsSync(root)
    ? readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
        const path = join(root, entry.name);

        return entry.isDirectory() ? filesOf(path) : entry.isFile() ? [path] : [];
      })
    : [];

/** Lo que ARCLI guarda de un CUIT, además de su config y sus pendientes. */
const KNOWN = () => [
  inData('clientes.db'),
  inData('copias', 'clientes-2026-12-25-101010.db'),
  inData('email.clave'),
  inData('produccion', 'comprobantes.db'),
  inData('produccion', 'comprobantes.rota-2026-12-01-101010.db'),
  inData('produccion', 'copias', 'comprobantes-2026-12-25-101010.db'),
  inData('testing', 'recibidos.db'),
  inCertificates('produccion.crt'),
  inCertificates('produccion.key'),
  inCertificates('testing.nueva.key'),
];

beforeEach(async () => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'arcli-eliminar-')));
  files = openConfigFiles(dir);
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ cuit: ANA, puntoVentaPorDefecto: 3 }));
  addIssuer(files, { alias: 'estudio', cuit: ESTUDIO });
  KNOWN().forEach((path) => put(path));

  // Una cola con uno ya resuelto en cada entorno.
  for (const environment of ['produccion', 'testing'] as const) {
    const store = pendingsOf(environment);
    const { id, intento } = await store.create(emissionPending());

    await store.record({ id, intento }, { cae: '76463926585341', fuente: 'respuesta', hecho: 'emitido', numero: 13 });
  }
});

afterEach(() => removeFolder(dir));

describe('eliminar todo', () => {
  it('borra lo del CUIT y no toca lo de los otros', async () => {
    put(join(dir, 'certificados', ANA, 'produccion.key'));
    put(join(dir, 'datos', ANA, 'produccion', 'comprobantes.db'));
    const others = [...filesOf(join(dir, 'datos', ANA)), ...filesOf(join(dir, 'certificados', ANA))];
    const before = others.map((path) => readFileSync(path, 'utf8'));

    const { left } = await removeIssuerAndData(files, foldersWith(), ESTUDIO);

    expect(left).toEqual([]);
    expect(existsSync(inData())).toBe(false);
    expect(existsSync(join(dir, 'certificados', ESTUDIO))).toBe(false);
    expect(list()).toEqual([{ cuit: ANA }]);
    expect(others.map((path) => readFileSync(path, 'utf8'))).toEqual(before);
  });

  it('el que está en uso, o el único, no se elimina y no se borra nada', async () => {
    useIssuer(files, 'estudio');
    const before = filesOf(inData());

    await expect(removeIssuerAndData(files, foldersWith(), ESTUDIO)).rejects.toThrow(/está en uso/);
    expect(filesOf(inData())).toEqual(before);

    removeIssuer(files, ANA);
    await expect(removeIssuerAndData(files, foldersWith(), ESTUDIO)).rejects.toThrow(/es el único CUIT/);
    expect(filesOf(inData())).toEqual(before);
  });

  it('no sigue enlaces ni borra lo que no reconoce o usa otro CUIT, y lo dice', async () => {
    const outside = put(join(dir, 'afuera', 'comprobantes.db'), 'mío');
    const unknown = [put(inData('notas.txt')), put(inData('produccion', 'comprobantes-noviembre.csv'))];
    const shared = inCertificates('produccion.key');

    files.issuer(ANA).update((saved) => ({ ...saved, key: { produccion: shared } }));
    symlinkSync(outside, inData('testing', 'comprobantes.db'));
    symlinkSync(dirname(outside), inData('testing', 'copias'), 'junction');

    const { left } = await removeIssuerAndData(files, foldersWith(), ESTUDIO);

    expect(left).toEqual(
      expect.arrayContaining([
        ...unknown.map((ruta) => ({ motivo: 'no-reconocido', ruta })),
        { motivo: 'lo-usa-otro-cuit', ruta: shared },
        { motivo: 'enlace', ruta: inData('testing', 'comprobantes.db') },
        { motivo: 'enlace', ruta: inData('testing', 'copias') },
      ]),
    );
    expect(left).toHaveLength(5);
    expect(readFileSync(outside, 'utf8')).toBe('mío');
    expect([...filesOf(inData()), ...filesOf(join(dir, 'certificados', ESTUDIO))].sort()).toEqual(
      [...unknown, shared].sort(),
    );
  });

  it('si la carpeta del CUIT es un enlace, no borra nada de lo que hay del otro lado', async () => {
    const outside = put(join(dir, 'afuera', 'produccion.key'));
    await removeFolder(join(dir, 'certificados', ESTUDIO));
    symlinkSync(dirname(outside), join(dir, 'certificados', ESTUDIO), 'junction');

    const { left } = await removeIssuerAndData(files, foldersWith(), ESTUDIO);

    expect(left).toEqual([{ motivo: 'enlace', ruta: join(dir, 'certificados', ESTUDIO) }]);
    expect(existsSync(outside)).toBe(true);
  });

  it('la copia de la config de cuando había uno solo queda, y se dice', async () => {
    useIssuer(files, 'estudio');

    const { left } = await removeIssuerAndData(files, foldersWith(), ANA);

    expect(left).toEqual([{ motivo: 'copia-de-la-config', ruta: join(dir, CONFIG_COPY_FILE_NAME) }]);
  });

  it('si no se puede leer la config de otro CUIT, no se borra nada: no se sabe qué usa', async () => {
    const before = filesOf(inData());
    writeFileSync(join(dir, 'datos', ANA, 'config.json'), '{ roto');

    await expect(removeIssuerAndData(files, foldersWith(), ESTUDIO)).rejects.toThrow(/config/);
    expect(filesOf(inData())).toEqual(before);
    expect(isListed()).toBe(true);
  });
});

describe('cortado en cada paso', () => {
  class Cut extends Error {}

  /** Como si el proceso muriera: lo que sigue no corre, tampoco devolver la base apartada. */
  const steps: Array<[name: string, folders: () => IssuerFolders, cutFiles: () => ConfigFiles, listed: boolean]> = [
    [
      'antes de revisar los pendientes',
      () => ({
        ...foldersWith(),
        withoutOpenPendings: () => {
          throw new Cut();
        },
      }),
      () => files,
      true,
    ],
    [
      'con los pendientes de un entorno revisados',
      () => {
        let calls = 0;
        const folders = foldersWith();

        return {
          ...folders,
          withoutOpenPendings: (cuit, environment, work) => {
            calls += 1;
            if (calls === 2) throw new Cut();

            return folders.withoutOpenPendings(cuit, environment, work);
          },
        };
      },
      () => files,
      true,
    ],
    [
      'antes de sacarlo de la lista',
      () => foldersWith(),
      () => ({
        ...files,
        root: {
          ...files.root,
          path: files.root.path,
          update: () => {
            throw new Cut();
          },
        },
      }),
      true,
    ],
    ...[0, 1, 5, Number.POSITIVE_INFINITY].map((count): [string, () => IssuerFolders, () => ConfigFiles, boolean] => [
      `sacado de la lista y con ${count === Number.POSITIVE_INFINITY ? 'todos los' : count} archivos borrados`,
      () => {
        const folders = foldersWith();

        return {
          ...folders,
          remove: (scan) => {
            folders.remove({ ...scan, files: scan.files.slice(0, count), folders: [] });
            throw new Cut();
          },
        };
      },
      () => files,
      false,
    ]),
  ];

  it.each(steps)(
    '%s: el otro CUIT anda igual y volver a correrlo termina',
    async (_name, folders, cutFiles, listed) => {
      const before = filesOf(inData());

      await expect(removeIssuerAndData(cutFiles(), folders(), ESTUDIO)).rejects.toThrow(Cut);

      expect(isListed()).toBe(listed);
      // Hasta sacarlo de la lista no se borró nada.
      if (listed) expect(filesOf(inData()).sort()).toEqual(before.sort());
      expect(files.issuer(ANA).read()).toMatchObject({ cuit: ANA, puntoVentaPorDefecto: 3 });

      await removeIssuerAndData(files, foldersWith(), ESTUDIO);

      expect(isListed()).toBe(false);
      expect(filesOf(inData())).toEqual([]);
      expect(filesOf(join(dir, 'certificados', ESTUDIO))).toEqual([]);
    },
  );
});

describe('con otro ARCLI emitiendo', () => {
  it.each(['produccion', 'testing'] as const)(
    'uno sin resolver en %s, también el que se está mandando, no deja borrar nada',
    async (environment) => {
      await pendingsOf(environment).create(emissionPending(billingRequest({ CbteDesde: 14, CbteHasta: 14 })));
      const before = filesOf(dir).sort();

      const error = await removeIssuerAndData(files, foldersWith(), ESTUDIO).catch((cause: unknown) => cause);

      expect(error).toBeInstanceOf(OpenPendingsError);
      expect(error).toMatchObject({
        suggestion: expect.stringContaining(`arcli pendientes --emisor ${ESTUDIO} --${environment}`),
      });
      expect(isListed()).toBe(true);
      expect(
        filesOf(dir)
          .filter((path) => !path.includes('.turno-'))
          .sort(),
      ).toEqual(before.filter((path) => !path.includes('.turno-')));
      expect(readPendingRows({ cuit: ESTUDIO, dataDirectory: dir, environment })).toHaveLength(2);
    },
  );

  it('uno que se suma justo después de contarlos vuelve a su lugar y no se borra nada', async () => {
    // Otro ARCLI que ya tenía la base abierta: escribe sin pedir el turno.
    const onCounted = () => {
      const file = pendingDatabaseFile({ cuit: ESTUDIO, dataDirectory: dir });
      const database = existsSync(file) ? new DatabaseSync(file) : undefined;

      database?.exec("UPDATE pendientes SET estado = 'enviando'");
      database?.close();
    };

    await expect(removeIssuerAndData(files, foldersWith({ onCounted }), ESTUDIO)).rejects.toThrow(OpenPendingsError);

    expect(readPendingRows({ cuit: ESTUDIO, dataDirectory: dir })).toMatchObject([{ estado: 'enviando' }]);
    expect(isListed()).toBe(true);
    expect(KNOWN().every((path) => existsSync(path))).toBe(true);
  });

  it('el que llega mientras se borra espera, y guarda el suyo en una base nueva', async () => {
    const folders = foldersWith();
    let adding: Promise<unknown> | undefined;

    await removeIssuerAndData(
      files,
      {
        ...folders,
        remove: (scan) => {
          adding = pendingsOf('testing').create(emissionPending(billingRequest({ CbteDesde: 16, CbteHasta: 16 })));
          folders.remove(scan);
        },
      },
      ESTUDIO,
    );
    await adding;

    expect(readPendingRows({ cuit: ESTUDIO, dataDirectory: dir }).map(({ numero }) => numero)).toEqual([16]);
  });

  it('una base de pendientes que no se puede leer no deja borrar: no se sabe si hay alguno', async () => {
    writeFileSync(pendingDatabaseFile({ cuit: ESTUDIO, dataDirectory: dir }), 'no es una base');

    await expect(removeIssuerAndData(files, foldersWith(), ESTUDIO)).rejects.toThrow();
    expect(isListed()).toBe(true);
    expect(KNOWN().every((path) => existsSync(path))).toBe(true);
  });
});

describe('sacar el CUIT y conservar sus datos', () => {
  it('no toca ningún archivo suyo, y agregarlo de nuevo los recupera', () => {
    files.issuer(ESTUDIO).update((saved) => ({ ...saved, puntoVentaPorDefecto: 8 }));
    const paths = [...filesOf(inData()), ...filesOf(join(dir, 'certificados', ESTUDIO))];
    const before = paths.map((path) => readFileSync(path).toString('hex'));

    removeIssuer(files, ESTUDIO);

    expect(list()).toEqual([{ cuit: ANA }]);
    expect(paths.map((path) => readFileSync(path).toString('hex'))).toEqual(before);

    addIssuer(files, { cuit: ESTUDIO });
    expect(files.issuer(ESTUDIO).read()).toMatchObject({ cuit: ESTUDIO, puntoVentaPorDefecto: 8 });
  });

  it('cortado antes de escribir la lista queda como estaba', () => {
    const cut: ConfigFiles = {
      ...files,
      root: {
        path: files.root.path,
        read: () => files.root.read(),
        update: (change) => {
          change(files.root.read());
          throw new Error('corte');
        },
      },
    };

    expect(() => removeIssuer(cut, ESTUDIO)).toThrow('corte');
    expect(isListed()).toBe(true);
  });
});

it('usar cambia solo cuál está en uso, y con el mismo no escribe', () => {
  const before = readFileSync(join(dir, 'config.json'), 'utf8');

  expect(useIssuer(files, ANA)).toEqual({ changed: false, issuer: { cuit: ANA } });
  expect(readFileSync(join(dir, 'config.json'), 'utf8')).toBe(before);

  expect(useIssuer(files, 'Estudio')).toEqual({ changed: true, issuer: { alias: 'estudio', cuit: ESTUDIO } });
  expect(JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'))).toEqual({
    ...(JSON.parse(before) as object),
    emisorEnUso: ESTUDIO,
  });
  expect(() => useIssuer(files, 'otro')).toThrow(/No tenés configurado/);
});

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'si un archivo no se puede borrar, la config queda y volver a correrlo termina',
  async () => {
    const folder = join(dir, 'certificados', ESTUDIO);
    chmodSync(folder, 0o500);

    const error = await removeIssuerAndData(files, foldersWith(), ESTUDIO).catch((cause: unknown) => cause);

    // Antes de mirar nada: si algo falla, la carpeta temporal se tiene que poder borrar.
    chmodSync(folder, 0o700);
    expect(error).toMatchObject({
      message: expect.stringContaining('no tenés permiso') as string,
      suggestion: expect.stringContaining(`arcli emisores eliminar ${ESTUDIO} --con-datos`) as string,
    });
    expect(existsSync(inData('config.json'))).toBe(true);

    await removeIssuerAndData(files, foldersWith(), ESTUDIO);
    expect([...filesOf(inData()), ...filesOf(folder)]).toEqual([]);
  },
);
