// Prueba de punta a punta del plugin de PDF, con red: `arcli pdf instalar` (el dist/ compilado) en una carpeta de
// config vacía y un PDF de ejemplo con lo instalado. Corre en el CI de Windows (`npm.cmd`, Chrome del runner) y sirve
// para probar a mano un lockfile nuevo:
//   yarn build && node --import tsx scripts/pdf/probar-plugin.ts
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { generateSamplePdf } from './pdf-ejemplo';

const configDir = mkdtempSync(join(tmpdir(), 'arcli-probar-plugin-'));

try {
  const install = spawnSync(process.execPath, [resolve('dist/cli/index.js'), 'pdf', 'instalar', '--json'], {
    encoding: 'utf8',
    // Se le da al CLI una carpeta temporal vacía, nunca la real: es lo que la regla quiere asegurar.
    // eslint-disable-next-line arcli/data-directory
    env: { ...process.env, ARCLI_CONFIG_DIR: configDir, NO_UPDATE_NOTIFIER: '1' },
  });

  console.log(install.stdout, install.stderr);

  if (install.status !== 0 || !(JSON.parse(install.stdout) as { instalado?: boolean }).instalado) {
    throw new Error(`arcli pdf instalar salió con ${install.status}.`);
  }

  const pdf = await generateSamplePdf(join(configDir, 'plugins', 'pdf'));
  const header = readFileSync(pdf).subarray(0, 5).toString();

  if (header !== '%PDF-') {
    throw new Error(`${pdf} no es un PDF (empieza con "${header}").`);
  }

  console.log(`Plugin de PDF ok: ${pdf}`);
} finally {
  rmSync(configDir, { force: true, maxRetries: 10, recursive: true, retryDelay: 200 });
}
