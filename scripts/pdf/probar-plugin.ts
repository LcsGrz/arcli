// Prueba de punta a punta del plugin de PDF, con red: `arcli pdf instalar` (el dist/ compilado) en una carpeta de
// config vacía y un PDF de ejemplo con lo instalado. Después, como si no hubiera navegador en el sistema, descarga
// chrome-headless-shell verificando su SHA-256 y genera otro PDF con él. Corre en el CI de Windows (`npm.cmd`, Chrome
// del runner) y sirve para probar a mano un lockfile nuevo:
//   bun run build && node --import tsx scripts/pdf/probar-plugin.ts
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import {
  BROWSER_DOWNLOAD_EXIT,
  PDF_BROWSER_CHECKSUMS_FILE,
  PDF_BROWSER_DOWNLOADER,
  PDF_BROWSER_VERIFIED_FILE,
  PDF_PLUGIN_LOCK_FOLDER,
  PdfPlugin,
  withoutPuppeteerVariables,
} from '../../src/services/pdf/pdf-plugin';

import { generateSamplePdf } from './pdf-ejemplo';

function assertPdf(pdf: string): void {
  const header = readFileSync(pdf).subarray(0, 5).toString();

  if (header !== '%PDF-') {
    throw new Error(`${pdf} no es un PDF (empieza con "${header}").`);
  }

  console.log(`Plugin de PDF ok: ${pdf}`);
}

/**
 * Con la librería real: el mismo navegador, con un carácter del hash de esta plataforma cambiado, sale con
 * `checksumMismatch` ("Integrity check failed") y no deja nada desempaquetado.
 */
function rejectsTamperedChecksum(pluginPath: string): void {
  const { platform } = JSON.parse(readFileSync(join(pluginPath, 'browsers', PDF_BROWSER_VERIFIED_FILE), 'utf8')) as {
    platform: string;
  };
  const checksums = JSON.parse(readFileSync(join(PDF_PLUGIN_LOCK_FOLDER, PDF_BROWSER_CHECKSUMS_FILE), 'utf8')) as {
    sha256: Record<string, string>;
  };
  const hash = checksums.sha256[platform] ?? '';

  checksums.sha256[platform] = `${hash.startsWith('0') ? '1' : '0'}${hash.slice(1)}`;

  const folder = join(configDir, 'hash-alterado');
  const cacheDir = join(folder, 'browsers');

  mkdirSync(folder);
  writeFileSync(join(folder, PDF_BROWSER_CHECKSUMS_FILE), JSON.stringify(checksums));

  const result = spawnSync(
    process.execPath,
    [
      join(PDF_PLUGIN_LOCK_FOLDER, PDF_BROWSER_DOWNLOADER),
      pluginPath,
      cacheDir,
      join(folder, PDF_BROWSER_CHECKSUMS_FILE),
    ],
    { encoding: 'utf8', env: withoutPuppeteerVariables(process.env) },
  );

  console.log(result.stderr);

  if (result.status !== BROWSER_DOWNLOAD_EXIT.checksumMismatch || !/Integrity check failed/.test(result.stderr)) {
    throw new Error(`Con un hash alterado, la descarga salió con ${result.status} y no con el rechazo por hash.`);
  }

  if (existsSync(join(cacheDir, 'chrome-headless-shell')) || existsSync(join(cacheDir, PDF_BROWSER_VERIFIED_FILE))) {
    throw new Error(`Con un hash alterado, la descarga dejó algo en ${cacheDir}.`);
  }

  console.log(`Hash alterado de ${platform}: rechazado, sin nada desempaquetado.`);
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
  rejectsTamperedChecksum(pluginPath);
} finally {
  rmSync(configDir, { force: true, maxRetries: 10, recursive: true, retryDelay: 200 });
}
