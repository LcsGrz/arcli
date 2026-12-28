import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { LocalFiles } from '../../../lib/files/local-files';
import { openConfigFileStore } from '../../../services/files/conf-config-store';
import { nodeLocalFiles } from '../../../services/files/local-files';
import { buildEmailStatus } from '../../email/email-account';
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
  it('los archivos dicen los permisos de un archivo común y nada de una carpeta', () => {
    expect(nodeLocalFiles.permissions?.(fakeKey(0o644))).toBe(0o644);
    expect(nodeLocalFiles.permissions?.(fakeKey(0o600))).toBe(0o600);
    expect(nodeLocalFiles.permissions?.(temporaryDirectory())).toBeUndefined();
    expect(nodeLocalFiles.permissions?.(join(temporaryDirectory(), 'no-existe.key'))).toBeUndefined();
  });

  it('config revisar avisa con el chmod 600 exacto, la ruta entre comillas', () => {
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

  it('config revisar avisa una vez por clave, también las de exportación', () => {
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

  it('config revisar no avisa si los archivos no dicen permisos', () => {
    const { exists, readBytes, readText } = nodeLocalFiles;
    const files: LocalFiles = { exists, readBytes, readText };

    expect(permissionChecks(configWithKeys({ testing: fakeKey(0o644) }), files)).toEqual([]);
  });

  it('config establecer guarda la clave y suma el mismo aviso a los avisos', () => {
    const path = fakeKey(0o644);
    const doctorDetail = permissionChecks(configWithKeys({ testing: path }))[0]?.detail;
    const service = new ConfigService({ files: nodeLocalFiles, store: openConfigFileStore(temporaryDirectory()) });

    const change = service.repairValue('key.testing', path);

    expect(change.config.key.testing).toBe(path);
    expect(change.warnings).toEqual([doctorDetail]);
    expect(
      serializeConfig(change.config, service.resolvePaths(change.config), undefined, change.warnings),
    ).toMatchObject({ avisos: [doctorDetail] });
    expect(service.getConfig().key.testing).toBe(path);
  });

  it('config establecer no avisa con la clave en 0600', () => {
    const service = new ConfigService({ files: nodeLocalFiles, store: openConfigFileStore(temporaryDirectory()) });

    expect(service.repairValue('exportacion.key.produccion', fakeKey(0o600)).warnings).toBeUndefined();
  });
});

describe('clave privada fuera de la carpeta del usuario, en Windows', () => {
  const WARNING =
    'Otros usuarios de esta computadora podrían leer la clave privada: está fuera de tu carpeta de usuario. Copiala a una carpeta tuya, configurá esa ruta y borrá la original.';
  const platform = Object.getOwnPropertyDescriptor(process, 'platform') as PropertyDescriptor;

  beforeEach(() => {
    Object.defineProperty(process, 'platform', { value: 'win32' });
  });

  afterEach(() => {
    Object.defineProperty(process, 'platform', platform);
  });

  const details = (config: ArcliConfig) =>
    buildConfigDoctorReport(config, new Date(), nodeLocalFiles)
      .checks.filter((check) => check.label.startsWith('Permisos'))
      .map(({ category, detail, label }) => ({ category, detail, label }));

  /** Una carpeta de adentro de la del usuario, que en los tests es una temporal (setup.ts). */
  function userDirectory(): string {
    const directory = mkdtempSync(join(homedir(), 'claves-'));

    directories.push(directory);

    return directory;
  }

  it('config revisar avisa una vez por clave, con qué pasa y qué hacer', () => {
    const shared = fakeKey(0o644);

    expect(details(configWithKeys({ produccion: shared, testing: shared }))).toEqual([
      { category: 'warning', detail: WARNING, label: 'Permisos clave testing' },
    ]);
  });

  it('config establecer guarda la clave igual y da el mismo aviso', () => {
    const path = fakeKey(0o644);
    const service = new ConfigService({ files: nodeLocalFiles, store: openConfigFileStore(temporaryDirectory()) });
    const change = service.repairValue('key.testing', path);

    expect(change.warnings).toEqual([WARNING]);
    expect(service.getConfig().key.testing).toBe(path);
  });

  it('la contraseña del email da el mismo aviso', () => {
    const path = fakeKey(0o644, 'email.clave');

    expect(buildEmailStatus({ email: { claveArchivo: path } }, nodeLocalFiles).notices).toEqual([
      WARNING.replace('la clave privada', 'la contraseña del email'),
    ]);
  });

  it('sin aviso adentro de la carpeta del usuario, aunque el archivo tenga otros permisos', () => {
    const path = join(userDirectory(), 'clave.key');

    writeFileSync(path, 'falsa', { mode: 0o644 });

    expect(nodeLocalFiles.permissions?.(path)).toBeUndefined();
    expect(details(configWithKeys({ testing: path }))).toEqual([]);
  });

  it('sin aviso si la ruta no existe o es una carpeta', () => {
    const folder = temporaryDirectory();

    expect(details(configWithKeys({ produccion: join(folder, 'no-existe.key'), testing: folder }))).toEqual([]);
  });

  it.skipIf(platform.value === 'win32')('compara las rutas reales, no los enlaces', () => {
    const link = join(userDirectory(), 'enlace.key');

    symlinkSync(fakeKey(0o644), link);

    expect(details(configWithKeys({ testing: link }))).toHaveLength(1);
  });
});

it.skipIf(process.platform === 'win32')('en macOS y Linux no importa en qué carpeta está la clave', () => {
  const path = fakeKey(0o600);

  expect(nodeLocalFiles.outsideUserFolder?.(path)).toBe(false);
  expect(permissionChecks(configWithKeys({ testing: path }))).toEqual([]);
});
