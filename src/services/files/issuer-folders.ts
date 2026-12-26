import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, rmdirSync, rmSync } from 'node:fs';
import { basename, join, relative, sep } from 'node:path';
import { z } from 'zod';

import { parseCuit } from '../../lib/identity/cuit';
import { arcliEnvironmentSchema } from '../../modules/config/config.schemas';
import { CONFIG_COPY_FILE_NAME } from '../../modules/config/issuer-config-store';
import type { IssuerFilesScan, IssuerFolders, LeftFile } from '../../modules/config/remove-issuer';
import { resolveLocalDataFolder } from '../../modules/local-data/local-data-files';
import { type PendingRemovalOptions, withoutOpenPendings } from '../data';

/*
 * Las carpetas de un CUIT adentro de la de datos (`datos/<CUIT>/` y `certificados/<CUIT>/`), para borrarlas. Solo se
 * borra lo que ARCLI sabe que es suyo, por su nombre y su lugar: un enlace simbólico no se sigue ni se borra, y lo que no
 * reconoce queda y se dice.
 */

const ENVIRONMENT = `(?:${arcliEnvironmentSchema.options.join('|')})`;
/** Una base, una copia, una apartada (`clientes.rota-….db`) y lo que SQLite deja al lado. */
const DATABASE = String.raw`(?:clientes|comprobantes|pendientes|recibidos)(?:[.-][\w.-]+)?\.db(?:-journal|-shm|-wal)?`;
const TEMPORARY = String.raw`\.nueva-[0-9a-f]+(?:-journal)?`;
/** Lo que deja el sistema al abrir una carpeta. */
const SYSTEM = String.raw`\.DS_Store|Thumbs\.db`;

const inData = (pattern: string) => new RegExp(`^(?:${pattern})$`);

/** Rutas desde la carpeta del CUIT, con `/`. */
const DATA_FILES = inData(
  [
    String.raw`config\.json`,
    CONFIG_COPY_FILE_NAME.replaceAll('.', String.raw`\.`),
    String.raw`\.turno-config\.db(?:-journal)?`,
    String.raw`email\.clave`,
    `(?:copias/|${ENVIRONMENT}/(?:copias/)?)?(?:${DATABASE}|${TEMPORARY}|${SYSTEM})`,
  ].join('|'),
);
const DATA_FOLDERS = inData(`copias|${ENVIRONMENT}(?:/copias)?`);
const CERTIFICATE_FILES = inData(String.raw`${ENVIRONMENT}(?:\.nueva|\.anterior)?\.(?:crt|csr|key)|${SYSTEM}`);

interface Found {
  readonly files: string[];
  /** Las de adentro, antes que la que las contiene. */
  readonly folders: string[];
  readonly left: LeftFile[];
}

function walk(root: string, isFile: RegExp, isFolder: RegExp | undefined, used: ReadonlySet<string>): Found {
  const found: Found = { files: [], folders: [], left: [] };

  const visit = (folder: string): void => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      const name = relative(root, path).split(sep).join('/');

      if (entry.isSymbolicLink()) {
        found.left.push({ motivo: 'enlace', ruta: path });
      } else if (entry.isDirectory() && isFolder?.test(name)) {
        visit(path);
      } else if (!entry.isFile() || !isFile.test(name)) {
        found.left.push({ motivo: 'no-reconocido', ruta: path });
      } else if (used.has(realpathSync(path))) {
        found.left.push({ motivo: 'lo-usa-otro-cuit', ruta: path });
      } else {
        found.files.push(path);
      }
    }

    found.folders.push(folder);
  };

  visit(root);

  return found;
}

const realPathOf = (path: string): string | undefined => {
  try {
    return realpathSync(path);
  } catch {
    return undefined;
  }
};

const copyOwner = z.object({ cuit: z.string() });

/** La copia de cuando había uno solo, si era este: está afuera de sus carpetas, así que queda y se dice. */
function configCopyOf(dataDirectory: string, cuit: string): LeftFile[] {
  const path = join(dataDirectory, CONFIG_COPY_FILE_NAME);

  try {
    const { cuit: owner } = copyOwner.parse(JSON.parse(readFileSync(path, 'utf8')));

    return owner.replace(/\D/g, '') === cuit ? [{ motivo: 'copia-de-la-config', ruta: path }] : [];
  } catch {
    return [];
  }
}

/** Qué hay en las carpetas de ese CUIT. `used`: las rutas que nombra la config de los otros, que no se borran. */
function scanIssuerFolders(dataDirectory: string, cuit: string, used: readonly string[]): IssuerFilesScan {
  const usedFiles = new Set(used.flatMap((path) => realPathOf(path) ?? []));
  const data = resolveLocalDataFolder(dataDirectory, cuit);
  const certificates = join(dataDirectory, 'certificados', basename(data));
  const scans = [
    { isFile: DATA_FILES, isFolder: DATA_FOLDERS, root: data },
    { isFile: CERTIFICATE_FILES, isFolder: undefined, root: certificates },
  ].flatMap(({ isFile, isFolder, root }): Found[] => {
    const stats = lstatSync(root, { throwIfNoEntry: false });

    if (!stats) {
      return [];
    }

    // También si el enlace es una carpeta de más arriba (`datos`): lo que hay ahí no está en la carpeta de ARCLI.
    const isInside = realpathSync(root) === join(realpathSync(dataDirectory), relative(dataDirectory, root));

    return stats.isDirectory() && isInside
      ? [walk(root, isFile, isFolder, usedFiles)]
      : [
          {
            files: [],
            folders: [],
            left: [{ motivo: stats.isDirectory() || !isInside ? 'enlace' : 'no-reconocido', ruta: root }],
          },
        ];
  });

  return {
    files: scans.flatMap(({ files }) => files),
    folders: scans.flatMap(({ folders }) => folders),
    left: [...scans.flatMap(({ left }) => left), ...configCopyOf(dataDirectory, basename(data))],
  };
}

/** La config al final: si se corta antes, todavía dice dónde están los certificados de afuera. */
const isConfigFile = (path: string) => /^(?:\.turno-)?config\./.test(basename(path));

/** Borra lo de `scanIssuerFolders` y las carpetas que quedan vacías. Si algo no se puede, lanza; se puede repetir. */
function removeIssuerFiles({ files, folders }: IssuerFilesScan): void {
  for (const path of [...files.filter((file) => !isConfigFile(file)), ...files.filter(isConfigFile)]) {
    // En Windows un antivirus puede tenerlo abierto un momento.
    rmSync(path, { force: true, maxRetries: 3 });
  }

  for (const folder of folders) {
    if (existsSync(folder) && readdirSync(folder).length === 0) {
      rmdirSync(folder);
    }
  }
}

/** Los CUIT que tienen algo guardado en `datos/` o en `certificados/`. */
export function cuitsWithFolders(dataDirectory: string): string[] {
  const names = ['datos', 'certificados'].flatMap((folder) => {
    try {
      return readdirSync(join(dataDirectory, folder));
    } catch {
      return [];
    }
  });

  return [...new Set(names)].filter((name) => /^\d{11}$/.test(name) && parseCuit(name).ok).sort();
}

export const openIssuerFolders = (
  options: Pick<PendingRemovalOptions, 'busyTimeoutMs' | 'clock' | 'dataDirectory' | 'onCounted'>,
): IssuerFolders => ({
  remove: removeIssuerFiles,
  scan: (cuit, used) => scanIssuerFolders(options.dataDirectory, cuit, used),
  withoutOpenPendings: (cuit, environment, work) => withoutOpenPendings({ ...options, cuit }, environment, work),
});
