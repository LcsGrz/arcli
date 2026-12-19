// El script que descarga el navegador (assets/plugin-pdf/descargar-navegador.mjs), corrido con node de verdad contra un
// @puppeteer/browsers y un puppeteer-core falsos en la carpeta del plugin: lo que recibe install() y como sale.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { removeFolder } from '../../../testing/remove-folder';
import {
  BROWSER_DOWNLOAD_EXIT,
  PDF_BROWSER_DOWNLOADER,
  PDF_BROWSER_VERIFIED_FILE,
  PDF_PLUGIN_LOCK_FOLDER,
} from '../pdf-plugin';

const BUILD_ID = '158.0.8127.88';
const HASHES = { linux: 'a'.repeat(64), mac_arm: 'b'.repeat(64), win64: 'c'.repeat(64) };

const temporaryDirectories: string[] = [];

afterEach(async () => {
  for (const directory of temporaryDirectories.splice(0)) {
    await removeFolder(directory);
  }
});

function writeJson(path: string, value: unknown): void {
  writeFileSync(path, JSON.stringify(value));
}

/**
 * Una carpeta de plugin con los dos paquetes que usa el script. El install() falso anota lo que recibe en
 * `install.json` y, segun `FAKE_INSTALL`, termina bien o falla como el de verdad.
 */
function fakePlugin(revision = BUILD_ID): string {
  const root = mkdtempSync(join(tmpdir(), 'arcli-pdf-downloader-'));
  const browsers = join(root, 'node_modules', '@puppeteer', 'browsers');
  const revisions = join(root, 'node_modules', 'puppeteer-core', 'lib', 'puppeteer');

  temporaryDirectories.push(root);
  mkdirSync(browsers, { recursive: true });
  mkdirSync(revisions, { recursive: true });
  writeJson(join(root, 'package.json'), { private: true });
  writeJson(join(browsers, 'package.json'), { main: './main.js', name: '@puppeteer/browsers', type: 'module' });
  writeFileSync(
    join(browsers, 'main.js'),
    `import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
export const Browser = { CHROMEHEADLESSSHELL: 'chrome-headless-shell' };
export const detectBrowserPlatform = () => process.env.FAKE_PLATFORM || undefined;
export async function install(options) {
  writeFileSync(${JSON.stringify(join(root, 'install.json'))}, JSON.stringify(options));
  const buildFolder = options.cacheDir + '/chrome-headless-shell/' + options.platform + '-' + options.buildId;
  // El atajo de la libreria: con la carpeta del build, la da por instalada sin bajar ni verificar nada.
  if (process.env.FAKE_INSTALL === 'atajo' && existsSync(buildFolder)) return { executablePath: buildFolder + '/x/chrome-headless-shell' };
  mkdirSync(options.cacheDir + '/chrome-headless-shell', { recursive: true });
  if (process.env.FAKE_INSTALL === 'atajo') throw new Error('Integrity check failed for downloaded browser archive.');
  if (process.env.FAKE_INSTALL === 'hash') throw new Error('All providers failed for chrome-headless-shell:\\n  - DefaultProvider: Integrity check failed for downloaded browser archive.');
  if (process.env.FAKE_INSTALL === 'red') throw new Error('Download failed: server returned code 503.');
  return { executablePath: buildFolder + '/x/chrome-headless-shell' };
}
`,
  );
  writeJson(join(root, 'node_modules', 'puppeteer-core', 'package.json'), {
    exports: { './internal/*': { import: './lib/puppeteer/*', require: './lib/puppeteer/*' } },
    name: 'puppeteer-core',
    type: 'module',
  });
  writeFileSync(
    join(revisions, 'revisions.js'),
    `export const PUPPETEER_REVISIONS = { 'chrome-headless-shell': '${revision}' };`,
  );
  writeJson(join(root, 'checksums.json'), { buildId: BUILD_ID, sha256: HASHES });

  return root;
}

function runDownloader(root: string, env: Record<string, string>) {
  const result = spawnSync(
    process.execPath,
    [join(PDF_PLUGIN_LOCK_FOLDER, PDF_BROWSER_DOWNLOADER), root, join(root, 'browsers'), join(root, 'checksums.json')],
    { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } },
  );

  return { code: result.status, stderr: result.stderr };
}

function readInstallOptions(root: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(root, 'install.json'), 'utf8')) as Record<string, unknown>;
}

describe('descargar-navegador.mjs', () => {
  it.each(Object.entries(HASHES))(
    'installs the build Puppeteer pins with the hash of the platform (%s), without another host',
    (platform, hash) => {
      const root = fakePlugin();

      expect(runDownloader(root, { FAKE_PLATFORM: platform })).toMatchObject({ code: 0 });
      // Sin baseUrl ni providers: @puppeteer/browsers baja de Chrome for Testing.
      expect(readInstallOptions(root)).toEqual({
        browser: 'chrome-headless-shell',
        buildId: BUILD_ID,
        cacheDir: join(root, 'browsers'),
        expectedHash: hash,
        platform,
      });
      // La marca con la que el plugin acepta el navegador descargado.
      expect(JSON.parse(readFileSync(join(root, 'browsers', PDF_BROWSER_VERIFIED_FILE), 'utf8'))).toEqual({
        buildId: BUILD_ID,
        executable: join('chrome-headless-shell', `${platform}-${BUILD_ID}`, 'x', 'chrome-headless-shell'),
        platform,
        sha256: hash,
      });
    },
  );

  it('borra lo que había antes de instalar: el atajo de install() sin verificar no deja la marca', () => {
    const root = fakePlugin();

    mkdirSync(join(root, 'browsers', 'chrome-headless-shell', `linux-${BUILD_ID}`, 'x'), { recursive: true });
    writeFileSync(
      join(root, 'browsers', 'chrome-headless-shell', `linux-${BUILD_ID}`, 'x', 'chrome-headless-shell'),
      '',
    );

    const result = runDownloader(root, { FAKE_INSTALL: 'atajo', FAKE_PLATFORM: 'linux' });

    expect(result.code).toBe(BROWSER_DOWNLOAD_EXIT.checksumMismatch);
    expect(existsSync(join(root, 'browsers', PDF_BROWSER_VERIFIED_FILE))).toBe(false);
    expect(existsSync(join(root, 'browsers', 'chrome-headless-shell'))).toBe(false);
  });

  it('a SHA-256 mismatch exits with its own code', () => {
    const root = fakePlugin();
    const result = runDownloader(root, { FAKE_INSTALL: 'hash', FAKE_PLATFORM: 'mac_arm' });

    expect(result.code).toBe(BROWSER_DOWNLOAD_EXIT.checksumMismatch);
    expect(result.stderr).toMatch(/Integrity check failed/);
    expect(existsSync(join(root, 'browsers', PDF_BROWSER_VERIFIED_FILE))).toBe(false);
    // La carpeta que install() crea antes de bajar no queda.
    expect(existsSync(join(root, 'browsers', 'chrome-headless-shell'))).toBe(false);
  });

  it('any other download failure exits with 1', () => {
    const result = runDownloader(fakePlugin(), { FAKE_INSTALL: 'red', FAKE_PLATFORM: 'linux' });

    expect(result).toMatchObject({ code: 1, stderr: expect.stringMatching(/503/) });
  });

  it('does not download when the hashes are for another Chromium build', () => {
    const root = fakePlugin('159.0.0.1');
    const result = runDownloader(root, { FAKE_PLATFORM: 'linux' });

    expect(result.code).toBe(BROWSER_DOWNLOAD_EXIT.checksumsDoNotApply);
    expect(result.stderr).toMatch(/158\.0\.8127\.88 y Puppeteer usa 159\.0\.0\.1/);
    expect(() => readInstallOptions(root)).toThrow();
  });

  it.each([
    ['a platform without a hash', 'win32'],
    ['an unknown platform', ''],
  ])('does not download for %s', (_name, platform) => {
    const root = fakePlugin();
    const result = runDownloader(root, { FAKE_PLATFORM: platform });

    expect(result.code).toBe(BROWSER_DOWNLOAD_EXIT.checksumsDoNotApply);
    expect(result.stderr).toMatch(/no trae el hash/);
    expect(() => readInstallOptions(root)).toThrow();
  });
});
