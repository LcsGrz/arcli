import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import type { LocalFiles } from '../../../lib/files/local-files';
import { openConfigFileStore } from '../../../services/files/conf-config-store';
import { nodeLocalFiles } from '../../../services/files/local-files';
import { serializeConfig } from '../config.presenter';
import type { ArcliConfig } from '../config.schemas';
import { ConfigService } from '../config.service';
import { buildConfigDoctorReport } from '../config-doctor';

// Tests primero: la clave privada legible por otros usuarios se avisa en `config revisar` y al guardarla con
// `config establecer`, con el mismo texto y el `chmod 600` exacto. Las claves son archivos falsos en una carpeta temporal.

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'arcli-key-perms-'));

  directories.push(directory);

  return directory;
}

/** Una clave falsa con esos permisos; el nombre lleva un espacio para que el comando sugerido vaya entre comillas. */
function fakeKey(mode: number, name = 'clave privada.key'): string {
  const path = join(temporaryDirectory(), name);

  writeFileSync(path, '-----BEGIN PRIVATE KEY-----\nfalsa\n-----END PRIVATE KEY-----\n', 'utf8');
  chmodSync(path, mode);

  return path;
}

function configWithKeys(key: ArcliConfig['key'], exportacion?: ArcliConfig['exportacion']): ArcliConfig {
  return {
    cert: {},
    emisor: {},
    entornoPorDefecto: 'testing',
    ...(exportacion ? { exportacion } : {}),
    key,
    output: { brutoPorDefecto: false, emitirPorDefecto: false, jsonPorDefecto: false },
  };
}

function permissionChecks(config: ArcliConfig, files: LocalFiles = nodeLocalFiles) {
  return buildConfigDoctorReport(config, new Date(), files).checks.filter((check) =>
    check.detail.includes('chmod 600'),
  );
}

describe.skipIf(process.platform === 'win32')('clave privada legible por otros usuarios', () => {
  it.fails('los archivos dicen los permisos de un archivo común y nada de una carpeta', () => {
    expect(nodeLocalFiles.permissions?.(fakeKey(0o644))).toBe(0o644);
    expect(nodeLocalFiles.permissions?.(fakeKey(0o600))).toBe(0o600);
    expect(nodeLocalFiles.permissions?.(temporaryDirectory())).toBeUndefined();
    expect(nodeLocalFiles.permissions?.(join(temporaryDirectory(), 'no-existe.key'))).toBeUndefined();
  });

  it.fails('config revisar avisa con el chmod 600 exacto, la ruta entre comillas', () => {
    const path = fakeKey(0o644);
    const [check, ...rest] = permissionChecks(configWithKeys({ testing: path }));

    expect(rest).toEqual([]);
    expect(check).toMatchObject({ category: 'warning', section: 'certificados' });
    expect(check?.detail).toContain(`\`chmod 600 '${path}'\``);
    expect(check?.detail).toContain('644');
  });

  it('config revisar no avisa con la clave en 0600', () => {
    expect(permissionChecks(configWithKeys({ testing: fakeKey(0o600) }))).toEqual([]);
  });

  it.fails('config revisar avisa una vez por clave, también las de exportación', () => {
    const shared = fakeKey(0o640, 'clave.key');
    const exportKey = fakeKey(0o604, 'wsfex.key');
    const checks = permissionChecks(
      configWithKeys({ produccion: shared, testing: shared }, { cert: {}, key: { testing: exportKey } }),
    );

    expect(checks.map((check) => check.detail)).toEqual([
      expect.stringContaining(`chmod 600 ${shared}`),
      expect.stringContaining(`chmod 600 ${exportKey}`),
    ]);
  });

  it('config revisar no avisa si la ruta no es un archivo o no existe', () => {
    const folder = join(temporaryDirectory(), 'carpeta');

    mkdirSync(folder, { mode: 0o755 });

    expect(permissionChecks(configWithKeys({ produccion: join(folder, 'no-existe.key'), testing: folder }))).toEqual(
      [],
    );
  });

  it('config revisar no avisa si los archivos no dicen permisos (Windows)', () => {
    const files: LocalFiles = { exists: nodeLocalFiles.exists, readText: nodeLocalFiles.readText };

    expect(permissionChecks(configWithKeys({ testing: fakeKey(0o644) }), files)).toEqual([]);
  });

  it.fails('config establecer guarda la clave y suma el mismo aviso a los avisos', () => {
    const path = fakeKey(0o644);
    const doctorDetail = permissionChecks(configWithKeys({ testing: path }))[0]?.detail;
    const service = new ConfigService({ files: nodeLocalFiles, store: openConfigFileStore(temporaryDirectory()) });

    try {
      const change = service.repairValue('key.testing', path);

      expect(change.config.key.testing).toBe(path);
      expect(change.warnings).toEqual([doctorDetail]);
      expect(
        serializeConfig(change.config, service.resolvePaths(change.config), undefined, change.warnings),
      ).toMatchObject({ avisos: [doctorDetail] });
      expect(service.getConfig().key.testing).toBe(path);
    } finally {
      service.close();
    }
  });

  it('config establecer no avisa con la clave en 0600', () => {
    const service = new ConfigService({ files: nodeLocalFiles, store: openConfigFileStore(temporaryDirectory()) });

    try {
      expect(service.repairValue('exportacion.key.produccion', fakeKey(0o600)).warnings).toBeUndefined();
    } finally {
      service.close();
    }
  });
});

describe('permisos de los archivos locales', () => {
  it('en Windows no dice permisos: no se avisa', () => {
    const path = fakeKey(0o644);
    const platform = Object.getOwnPropertyDescriptor(process, 'platform');

    Object.defineProperty(process, 'platform', { value: 'win32' });

    try {
      expect(nodeLocalFiles.permissions?.(path)).toBeUndefined();
      expect(permissionChecks(configWithKeys({ testing: path }))).toEqual([]);
    } finally {
      Object.defineProperty(process, 'platform', platform as PropertyDescriptor);
    }
  });
});
