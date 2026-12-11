// Descarga chrome-headless-shell para el plugin de PDF y verifica su SHA-256. Lo corre `arcli pdf instalar` con node,
// en un proceso aparte para poder cortarlo (plazo, Ctrl+C):
//   node descargar-navegador.mjs <carpeta del plugin> <carpeta de descarga> <chrome-headless-shell.json>
// Usa `install()` de @puppeteer/browsers, el de la carpeta del plugin (lo fija su lockfile), con `expectedHash`: el CLI
// de Puppeteer no lo expone y no verifica lo que baja. Sin `baseUrl` ni `providers`, baja siempre de la URL de Chrome
// for Testing: @puppeteer/browsers no lee las variables PUPPETEER_*_DOWNLOAD_BASE_URL (las lee el CLI de Puppeteer).
//
// Sale con 0 si quedó instalado (y deja verificado.json con el build, el ejecutable, la plataforma y el hash), 2 si los hashes no son
// de este Puppeteer o no hay hash para la plataforma, y 3 si el archivo descargado no coincide (install() ya lo borró).
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

// Los mismos que BROWSER_DOWNLOAD_EXIT en src/services/pdf/pdf-plugin.ts.
const EXIT_CHECKSUMS_DO_NOT_APPLY = 2;
const EXIT_CHECKSUM_MISMATCH = 3;

function fail(code, message) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

const [pluginPath, cacheDir, checksumsPath] = process.argv.slice(2);

if (!pluginPath || !cacheDir || !checksumsPath) {
  fail(1, 'Uso: node descargar-navegador.mjs <carpeta del plugin> <carpeta de descarga> <chrome-headless-shell.json>');
}

/** @type {{ buildId: string; sha256: Record<string, string> }} */
const checksums = JSON.parse(readFileSync(checksumsPath, 'utf8'));
const requireFromPlugin = createRequire(join(pluginPath, 'package.json'));
// Los dos son ESM: se resuelven desde la carpeta del plugin y se importan por ruta.
const load = (specifier) => import(pathToFileURL(requireFromPlugin.resolve(specifier)).href);
const browsers = await load('@puppeteer/browsers');
const { PUPPETEER_REVISIONS } = await load('puppeteer-core/internal/revisions.js');
const buildId = PUPPETEER_REVISIONS['chrome-headless-shell'];

if (buildId !== checksums.buildId) {
  fail(
    EXIT_CHECKSUMS_DO_NOT_APPLY,
    `Los hashes que trae ARCLI son de chrome-headless-shell ${checksums.buildId} y Puppeteer usa ${buildId}.`,
  );
}

const platform = browsers.detectBrowserPlatform();
const expectedHash = platform ? checksums.sha256[platform] : undefined;

if (!expectedHash) {
  fail(
    EXIT_CHECKSUMS_DO_NOT_APPLY,
    `ARCLI no trae el hash de chrome-headless-shell para ${platform ?? process.platform}.`,
  );
}

// install() no verifica nada si ya existe la carpeta del build (la toma como instalada) o el zip (lo desempaqueta sin
// hash): se borra antes, así la marca de verificado nunca depende de lo que había.
rmSync(join(cacheDir, browsers.Browser.CHROMEHEADLESSSHELL), { force: true, maxRetries: 5, recursive: true });

try {
  const installed = await browsers.install({
    browser: browsers.Browser.CHROMEHEADLESSSHELL,
    buildId,
    cacheDir,
    expectedHash,
    platform,
  });

  // La marca con la que `arcli pdf` acepta este navegador (PDF_BROWSER_VERIFIED_FILE en pdf-plugin.ts).
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(
    join(cacheDir, 'verificado.json'),
    `${JSON.stringify({ buildId, executable: relative(cacheDir, installed.executablePath), platform, sha256: expectedHash })}\n`,
  );
  process.stdout.write(`${installed.executablePath}\n`);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);

  // install() borra el zip pero deja la carpeta del navegador que creo antes de bajarlo: que no quede nada.
  rmSync(join(cacheDir, browsers.Browser.CHROMEHEADLESSSHELL), { force: true, maxRetries: 5, recursive: true });

  fail(/Integrity check failed/.test(message) ? EXIT_CHECKSUM_MISMATCH : 1, message);
}
