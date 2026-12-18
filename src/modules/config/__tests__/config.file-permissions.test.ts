import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import type { LocalFiles } from '../../../lib/files/local-files';
import { nodeLocalFiles } from '../../../services/files/local-files';
import { serializeConfigDoctor } from '../config.presenter';
import type { ArcliConfig } from '../config.schemas';
import { buildConfigDoctorReport } from '../config-doctor';

// Tests primero: `config revisar` avisa si otros usuarios pueden leer el config.json (CUIT, cuentas bancarias), con el
// `chmod 600` exacto, como con la clave privada. La config es un archivo falso en una carpeta temporal.

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

/** Un config.json falso con esos permisos, en una carpeta con espacio para que el comando vaya entre comillas. */
function fakeConfigFile(mode: number): string {
  const directory = mkdtempSync(join(tmpdir(), 'arcli config perms-'));
  const path = join(directory, 'config.json');

  directories.push(directory);
  writeFileSync(path, '{}', 'utf8');
  chmodSync(path, mode);

  return path;
}

const config: ArcliConfig = {
  cert: {},
  emisor: {},
  entornoPorDefecto: 'testing',
  key: {},
  output: { brutoPorDefecto: false, emitirPorDefecto: false, jsonPorDefecto: false },
};

function configFileChecks(configPath: string, files: LocalFiles = nodeLocalFiles) {
  return buildConfigDoctorReport(config, new Date(), files, [], undefined, configPath).checks.filter((check) =>
    check.detail.includes('chmod 600'),
  );
}

describe.skipIf(process.platform === 'win32')('config.json legible por otros usuarios', () => {
  it('config revisar avisa con el chmod 600 exacto y los permisos que tiene', () => {
    const path = fakeConfigFile(0o644);
    const checks = configFileChecks(path);

    expect(checks).toEqual([
      {
        category: 'warning',
        detail: `Otros usuarios de esta computadora pueden leer la configuración (permisos 644). Dejala solo para vos con \`chmod 600 '${path}'\`.`,
        label: 'Permisos config',
        section: 'cuenta',
      },
    ]);
  });

  it('en --json es un chequeo más, con la forma de siempre', () => {
    const path = fakeConfigFile(0o640);
    const report = buildConfigDoctorReport(config, new Date(), nodeLocalFiles, [], undefined, path);

    expect(serializeConfigDoctor(report).chequeos).toContainEqual({
      categoria: 'warning',
      detalle: expect.stringContaining('permisos 640'),
      etiqueta: 'Permisos config',
    });
    expect(report.ok).toBe(false);
  });

  it('config revisar no avisa con el config.json en 0600, sin la ruta o en Windows', () => {
    const path = fakeConfigFile(0o644);

    expect(configFileChecks(fakeConfigFile(0o600))).toEqual([]);
    expect(
      buildConfigDoctorReport(config, new Date(), nodeLocalFiles).checks.filter((check) =>
        check.detail.includes('chmod 600'),
      ),
    ).toEqual([]);
    expect(configFileChecks(path, { exists: nodeLocalFiles.exists, readText: nodeLocalFiles.readText })).toEqual([]);
  });
});
