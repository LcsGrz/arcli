// Regenera assets/plugin-pdf/: package.json y package-lock.json, lo que `arcli pdf instalar` copia a la carpeta del
// plugin para instalarlo con `npm ci`, y chrome-headless-shell.json, el SHA-256 del navegador que fija ese Puppeteer
// para cada plataforma, con el que `arcli pdf instalar` verifica lo que descarga. Correlo despues de subir
// PDF_PLUGIN_VERSION en src/services/pdf/pdf-plugin.ts, o para tomar arreglos de seguridad de sus dependencias:
//   bun run pdf:lockfile
// Baja el navegador de cada plataforma (unos 600 MB en total) para calcular los hashes. Con --solo-hashes recalcula
// chrome-headless-shell.json para el lockfile que ya esta, sin tocarlo:
//   bun run pdf:lockfile --solo-hashes
// Revisa el diff antes de commitearlo: cada version nueva entra al proceso que lee la clave privada.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { npm } from '../npm.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const target = join(root, 'assets', 'plugin-pdf');
const source = readFileSync(join(root, 'src', 'services', 'pdf', 'pdf-plugin.ts'), 'utf8');
const version = /export const PDF_PLUGIN_VERSION = '([^']+)'/.exec(source)?.[1];
const DOWNLOAD_HOST = 'storage.googleapis.com';

if (!version) {
  throw new Error('No se encontró PDF_PLUGIN_VERSION en src/services/pdf/pdf-plugin.ts.');
}

const manifest = {
  name: 'arcli-plugin-pdf',
  description: 'Plugin de PDF de arcli',
  private: true,
  dependencies: { '@arcasdk/pdf': version },
};

function runNpm(cwd, args) {
  const [command, commandArgs] = npm([...args, '--ignore-scripts', '--no-audit', '--no-fund']);
  const result = spawnSync(command, commandArgs, {
    cwd,
    encoding: 'utf8',
    shell: process.platform === 'win32' && /\.cmd$/i.test(command),
    stdio: 'inherit',
  });

  if (result.status !== 0) {
    throw new Error(`npm ${args[0]} salió con ${result.status ?? result.error?.message}.`);
  }
}

/** SHA-256 de lo que devuelve `url`, sin guardarlo. */
async function sha256Of(url) {
  // Sin seguir redirecciones: se hashea solo lo que responde DOWNLOAD_HOST.
  const response = await fetch(url, { redirect: 'error' });

  if (!response.ok || !response.body) {
    throw new Error(`${url} respondió ${response.status}.`);
  }

  const hash = createHash('sha256');

  for await (const chunk of response.body) {
    hash.update(chunk);
  }

  return hash.digest('hex');
}

/** El build de chrome-headless-shell que fija el Puppeteer del lockfile y el hash de su zip en cada plataforma. */
async function browserChecksums(work, lock) {
  const coreEntries = Object.entries(lock.packages).filter(([path]) => path.endsWith('node_modules/puppeteer-core'));

  if (coreEntries.length !== 1 || coreEntries[0][0] !== 'node_modules/puppeteer-core') {
    throw new Error('Se esperaba un solo puppeteer-core, en node_modules/puppeteer-core del lockfile.');
  }

  const [, core] = coreEntries[0];
  // Para leer la version de Chromium y armar las URLs con el mismo codigo que usa `arcli pdf instalar`.
  runNpm(work, ['ci', '--omit=dev']);

  const requireFromWork = createRequire(join(work, 'package.json'));
  const load = (specifier) => import(pathToFileURL(requireFromWork.resolve(specifier)).href);
  const browsers = await load('@puppeteer/browsers');
  const { PUPPETEER_REVISIONS } = await load('puppeteer-core/internal/revisions.js');
  const buildId = PUPPETEER_REVISIONS['chrome-headless-shell'];
  const sha256 = {};

  for (const platform of Object.values(browsers.BrowserPlatform)) {
    // Sin baseUrl: la de Chrome for Testing, la misma que usa `arcli pdf instalar`.
    const url = browsers.getDownloadUrl(browsers.Browser.CHROMEHEADLESSSHELL, platform, buildId);

    if (url.protocol !== 'https:' || url.host !== DOWNLOAD_HOST) {
      throw new Error(`URL inesperada para ${platform}: ${url.href}`);
    }

    console.log(`Calculando el SHA-256 de ${url.href}...`);
    sha256[platform] = await sha256Of(url);
  }

  return { buildId, puppeteerCore: { integrity: core.integrity, version: core.version }, sha256 };
}

// Afuera del repo, para que no lo afecten su .npmrc ni el bun.lock.
const work = mkdtempSync(join(tmpdir(), 'arcli-plugin-pdf-'));

const onlyChecksums = process.argv.includes('--solo-hashes');

try {
  if (onlyChecksums) {
    copyFileSync(join(target, 'package.json'), join(work, 'package.json'));
    copyFileSync(join(target, 'package-lock.json'), join(work, 'package-lock.json'));
  } else {
    writeFileSync(join(work, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    runNpm(work, ['install', '--package-lock-only', '--registry=https://registry.npmjs.org/']);
  }

  // Se copian al final, juntos: si algo falla, assets/plugin-pdf/ queda como estaba.
  const lockfile = readFileSync(join(work, 'package-lock.json'), 'utf8');
  const checksums = await browserChecksums(work, JSON.parse(lockfile));

  mkdirSync(target, { recursive: true });
  copyFileSync(join(work, 'package.json'), join(target, 'package.json'));
  writeFileSync(join(target, 'package-lock.json'), lockfile);
  writeFileSync(join(target, 'chrome-headless-shell.json'), `${JSON.stringify(checksums, null, 2)}\n`);
  console.log(
    `assets/plugin-pdf/ regenerado para @arcasdk/pdf ${version} y chrome-headless-shell ${checksums.buildId}.`,
  );
} finally {
  rmSync(work, { force: true, maxRetries: 5, recursive: true, retryDelay: 200 });
}
