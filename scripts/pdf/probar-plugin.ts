// Prueba de punta a punta del plugin de PDF, con red: `arcli pdf instalar` (el dist/ compilado) en una carpeta de
// config vacía y un PDF de ejemplo con lo instalado. Después, como si no hubiera navegador en el sistema, descarga
// chrome-headless-shell verificando su SHA-256 y genera otro PDF con él. Corre en el CI de Windows (`npm.cmd`, Chrome
// del runner) y sirve para probar a mano un lockfile nuevo:
//   yarn build && node --import tsx scripts/pdf/probar-plugin.ts
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { PdfPlugin, withoutPuppeteerVariables } from '../../src/services/pdf/pdf-plugin';

import { generateSamplePdf } from './pdf-ejemplo';

function assertPdf(pdf: string): void {
  const header = readFileSync(pdf).subarray(0, 5).toString();

  if (header !== '%PDF-') {
    throw new Error(`${pdf} no es un PDF (empieza con "${header}").`);
  }

  console.log(`Plugin de PDF ok: ${pdf}`);
}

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

  const pluginPath = join(configDir, 'plugins', 'pdf');

  assertPdf(await generateSamplePdf(pluginPath));

  // Sin navegador del sistema ni PUPPETEER_EXECUTABLE_PATH: el plugin ya está, así que solo descarga y verifica.
  const withoutSystemBrowser = { env: withoutPuppeteerVariables(process.env), findSystemBrowser: () => undefined };
  const status = await new PdfPlugin({ ...withoutSystemBrowser, path: pluginPath }).install(console.log);

  if (status.browserSource !== 'descargado' || !status.installed) {
    throw new Error(`Después de descargar el navegador, el plugin quedó así: ${JSON.stringify(status)}`);
  }

  assertPdf(await generateSamplePdf(pluginPath, withoutSystemBrowser));
} finally {
  rmSync(configDir, { force: true, maxRetries: 10, recursive: true, retryDelay: 200 });
}
