// Regenera assets/plugin-pdf/ (package.json y package-lock.json): lo que `arcli pdf instalar` copia a la carpeta del
// plugin para instalarlo con `npm ci`. Correlo despues de subir PDF_PLUGIN_VERSION en src/services/pdf/pdf-plugin.ts,
// o para tomar arreglos de seguridad de sus dependencias:
//   yarn pdf:lockfile
// Revisa el diff del lockfile antes de commitearlo: cada version nueva entra al proceso que lee la clave privada.
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { npm } from '../npm.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const target = join(root, 'assets', 'plugin-pdf');
const source = readFileSync(join(root, 'src', 'services', 'pdf', 'pdf-plugin.ts'), 'utf8');
const version = /export const PDF_PLUGIN_VERSION = '([^']+)'/.exec(source)?.[1];

if (!version) {
  throw new Error('No se encontró PDF_PLUGIN_VERSION en src/services/pdf/pdf-plugin.ts.');
}

const manifest = {
  name: 'arcli-plugin-pdf',
  description: 'Plugin de PDF de arcli',
  private: true,
  dependencies: { '@arcasdk/pdf': version },
};
// Afuera del repo, para que no lo afecten su .npmrc ni el yarn.lock.
const work = mkdtempSync(join(tmpdir(), 'arcli-plugin-pdf-'));

try {
  writeFileSync(join(work, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  const [command, args] = npm([
    'install',
    '--package-lock-only',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    '--registry=https://registry.npmjs.org/',
  ]);
  const result = spawnSync(command, args, {
    cwd: work,
    encoding: 'utf8',
    shell: process.platform === 'win32' && /\.cmd$/i.test(command),
    stdio: 'inherit',
  });

  if (result.status !== 0) {
    throw new Error(`npm salió con ${result.status ?? result.error?.message}.`);
  }

  mkdirSync(target, { recursive: true });
  copyFileSync(join(work, 'package.json'), join(target, 'package.json'));
  copyFileSync(join(work, 'package-lock.json'), join(target, 'package-lock.json'));
  console.log(`assets/plugin-pdf/ regenerado para @arcasdk/pdf ${version}.`);
} finally {
  rmSync(work, { force: true, recursive: true });
}
