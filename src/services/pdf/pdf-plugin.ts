import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { errorText, withFilePath } from '../../lib/files/file-error';
import { PDF_INSTALL_SUGGESTION, PdfError } from '../../modules/pdf/pdf.errors';
import type { InvoicePdfData, InvoicePdfOptions } from '../../modules/pdf/pdf.types';

import { findDownloadedBrowser, findSystemBrowser } from './pdf-browser';

const PDF_PLUGIN_PACKAGE = '@arcasdk/pdf';
/**
 * Version probada con arcli. Se sube a mano despues de revisar los PDFs que genera.
 *
 * @internal Exportado para los tests.
 */
export const PDF_PLUGIN_VERSION = '0.2.1';

/**
 * `package.json` y `package-lock.json` del plugin, que viajan en el paquete de arcli (`assets` en `files`). Se copian a
 * la carpeta del plugin y se instala con `npm ci`: las dependencias de `@arcasdk/pdf` (puppeteer, jsdom, handlebars)
 * usan caret, y sin el lockfile cada instalacion podria traer versiones nuevas al proceso que lee la clave privada.
 * Al subir `PDF_PLUGIN_VERSION`, `yarn pdf:lockfile` los regenera.
 *
 * @internal Exportado para los tests.
 */
export const PDF_PLUGIN_LOCK_FOLDER = fileURLToPath(new URL('../../../assets/plugin-pdf/', import.meta.url));
/** @internal Exportado para los tests. */
export const PDF_PLUGIN_LOCK_FILES = ['package.json', 'package-lock.json'] as const;
/**
 * SHA-256 del zip de chrome-headless-shell por plataforma, del build que fija el Puppeteer del lockfile. Lo regenera
 * `yarn pdf:lockfile` junto con el lockfile.
 *
 * @internal Exportado para los tests.
 */
export const PDF_BROWSER_CHECKSUMS_FILE = 'chrome-headless-shell.json';
/**
 * Descarga el navegador con `install({ expectedHash })` de @puppeteer/browsers. Se corre desde `assets/` (no se copia):
 * es parte de arcli, no del plugin.
 *
 * @internal Exportado para los tests.
 */
export const PDF_BROWSER_DOWNLOADER = 'descargar-navegador.mjs';
/**
 * Como sale el script de descarga cuando no es un error de red: los hashes no son del Puppeteer instalado o no hay
 * hash para la plataforma, o lo descargado no coincide con el hash.
 *
 * @internal Exportado para los tests.
 */
export const BROWSER_DOWNLOAD_EXIT = { checksumMismatch: 3, checksumsDoNotApply: 2 } as const;
/**
 * Lo que deja el script de descarga en `browsers/` cuando el navegador quedo instalado con su hash verificado:
 * `{ buildId, executable, platform, sha256 }`. Mismo nombre que en `descargar-navegador.mjs`.
 *
 * @internal Exportado para los tests.
 */
export const PDF_BROWSER_VERIFIED_FILE = 'verificado.json';

interface BrowserChecksums {
  readonly buildId: string;
  readonly sha256: Readonly<Record<string, string>>;
}

interface VerifiedBrowser {
  readonly buildId?: unknown;
  /** Ruta del ejecutable, relativa a `browsers/`. */
  readonly executable?: unknown;
  readonly platform?: unknown;
  readonly sha256?: unknown;
}

/** Que no pudo borrar `fill`, para decirlo con el nombre que corresponde. */
interface FillLeftover {
  readonly message: string;
  readonly suggestion: string;
}

const REPLACING_DOWNLOAD: FillLeftover = {
  message: 'No se pudo reemplazar el navegador para PDFs que se descargó antes',
  suggestion:
    'Cerrá lo que lo esté usando (otro ARCLI generando un PDF, o el navegador) y volvé a correr `arcli pdf instalar`.',
};

const HALF_INSTALLED: FillLeftover = {
  message: 'No se pudo borrar la instalación a medias',
  suggestion: 'Esperá unos segundos y volvé a correr `arcli pdf instalar`.',
};

function readBundledChecksums(): BrowserChecksums {
  const path = join(PDF_PLUGIN_LOCK_FOLDER, PDF_BROWSER_CHECKSUMS_FILE);

  return JSON.parse(withFilePath(path, () => readFileSync(path, 'utf8'))) as BrowserChecksums;
}

export type PdfBrowserSource = 'config' | 'descargado' | 'entorno' | 'sistema';

export interface PdfPluginStatus {
  readonly browser?: string;
  readonly browserSource?: PdfBrowserSource;
  readonly installed: boolean;
  /** Version instalada, aunque no sea la que espera arcli. */
  readonly installedVersion?: string;
  readonly path: string;
  /**
   * Esta la version que espera arcli, pero sus dependencias no salen del lockfile de esta version de arcli (se instalo
   * con `npm install`, antes de que hubiera lockfile, o con el de otra version) o usa un navegador descargado sin
   * verificar. Se usa igual, para no pedirle nada a quien ya lo tenia; `install` lo rehace con lo que fija arcli.
   */
  readonly staleInstall?: boolean;
  readonly version: string;
}

interface ProcessResult {
  readonly code: number | null;
  readonly output: string;
  /** Se corto por `timeoutMs`. */
  readonly timedOut?: boolean;
}

export type ProcessRunner = (
  command: string,
  args: readonly string[],
  options: {
    readonly cwd: string;
    readonly env: NodeJS.ProcessEnv;
    /** Al abortarse, lo corta y espera a que termine, hasta `STOP_TIMEOUT_MS`. */
    readonly signal?: AbortSignal;
    readonly timeoutMs: number;
  },
) => Promise<ProcessResult>;

/**
 * Limites de la instalacion: con un proxy colgado, npm o la descarga no terminan nunca.
 *
 * @internal Exportado para los tests.
 */
export const NPM_INSTALL_TIMEOUT_MS = 5 * 60_000;
/** @internal Exportado para los tests. */
export const BROWSER_DOWNLOAD_TIMEOUT_MS = 15 * 60_000;

export interface PdfRenderer {
  render(data: InvoicePdfData, options: InvoicePdfOptions): Promise<Uint8Array>;
}

interface InvoicePdfGeneratorModule {
  readonly InvoicePdfGenerator: new (options?: InvoicePdfOptions) => {
    generate(data: InvoicePdfData): Promise<Uint8Array>;
  };
}

export interface PdfPluginOptions {
  /** Ruta de `pdfNavegador` en la config. */
  readonly configuredBrowser?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly findSystemBrowser?: () => string | undefined;
  /** Carpeta del plugin: `<carpeta de config>/plugins/pdf`. */
  readonly path: string;
  readonly runProcess?: ProcessRunner;
}

/** Cuanto se espera a que un proceso cortado por `signal` termine por las suyas. */
const STOP_TIMEOUT_MS = 2_000;

/** @internal Exportado para los tests. */
export const runProcessWithSpawn: ProcessRunner = (command, args, options) =>
  new Promise((resolve) => {
    // En Windows npm es un .cmd y necesita shell. Solo ese caso: con shell, una ruta con espacios (node.exe en
    // C:\Program Files) se corta en el espacio.
    const shell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(command);
    const child = spawn(command, args, { cwd: options.cwd, env: options.env, shell });
    let output = '';
    let stopTimer: NodeJS.Timeout | undefined;
    const stop = (timedOut: boolean, signal?: NodeJS.Signals) => {
      child.kill(signal);
      // Con shell, el kill no llega a los nietos y sus pipes mantendrian vivo el proceso: se sueltan.
      child.stdout.destroy();
      child.stderr.destroy();
      child.unref();
      finish({ code: null, output, timedOut });
    };
    const onAbort = () => {
      child.kill();
      stopTimer = setTimeout(() => stop(false, 'SIGKILL'), STOP_TIMEOUT_MS);
    };
    const timer = setTimeout(() => stop(true), options.timeoutMs);
    const finish = (result: ProcessResult) => {
      clearTimeout(timer);
      clearTimeout(stopTimer);
      options.signal?.removeEventListener('abort', onAbort);
      resolve(result);
    };

    if (options.signal?.aborted) {
      onAbort();
    }

    options.signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.on('error', (error) => finish({ code: 1, output: `${output}${error.message}` }));
    child.on('close', (code) => finish({ code, output }));
  });

function describeTimeout(timeoutMs: number): string {
  return `no terminó en ${timeoutMs / 60_000} minutos y se cortó`;
}

function lastLines(output: string, count = 5): string {
  return output.trim().split('\n').slice(-count).join('\n');
}

const incompleteMark = (target: string): string => `${target}.incompleto`;

/**
 * El entorno sin las variables de Puppeteer: `PUPPETEER_*_DOWNLOAD_BASE_URL` podria cambiar de donde se descarga. La
 * descarga no las lee (usa `install()` sin `baseUrl`), pero asi no dependemos de eso.
 *
 * @internal Exportado para los tests.
 */
export function withoutPuppeteerVariables(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !/^PUPPETEER_/i.test(name)));
}

function describeDownloadFailure(result: ProcessResult): string {
  if (result.timedOut) {
    return `La descarga del navegador para generar PDFs ${describeTimeout(BROWSER_DOWNLOAD_TIMEOUT_MS)}.`;
  }

  if (result.code === BROWSER_DOWNLOAD_EXIT.checksumMismatch) {
    return 'El navegador descargado no coincide con el que espera ARCLI (su SHA-256 es otro) y se descartó.';
  }

  if (result.code === BROWSER_DOWNLOAD_EXIT.checksumsDoNotApply) {
    return 'ARCLI no puede verificar el navegador para generar PDFs en esta computadora y no lo descargó.';
  }

  return 'No se pudo descargar el navegador para generar PDFs.';
}

/** En Windows, un antivirus que revisa lo recien instalado puede tenerlo tomado un momento (EPERM, EBUSY). */
async function renameWithRetry(from: string, to: string, attempts = 10): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      renameSync(from, to);

      return;
    } catch (error) {
      if (attempt >= attempts) {
        throw error;
      }

      await delay(200);
    }
  }
}

export class PdfPlugin {
  private readonly env: NodeJS.ProcessEnv;
  private readonly findSystemBrowser: () => string | undefined;
  private readonly runProcess: ProcessRunner;

  public constructor(private readonly options: PdfPluginOptions) {
    this.env = options.env ?? process.env;
    this.findSystemBrowser = options.findSystemBrowser ?? (() => findSystemBrowser());
    this.runProcess = options.runProcess ?? runProcessWithSpawn;
  }

  private get browsersPath(): string {
    return join(this.options.path, 'browsers');
  }

  /** Donde se arma la instalacion que va a reemplazar a una que anda. */
  private get stagingPath(): string {
    return `${this.options.path}.nuevo`;
  }

  private get previousPath(): string {
    return `${this.options.path}.anterior`;
  }

  private get modulesPath(): string {
    return join(this.options.path, 'node_modules');
  }

  private isIncomplete(target: string): boolean {
    return existsSync(incompleteMark(target));
  }

  /** Los archivos de la carpeta del plugin son, byte a byte, los que trae esta version de arcli. */
  private matchesBundledLock(): boolean {
    return PDF_PLUGIN_LOCK_FILES.every((name) => {
      const installed = join(this.options.path, name);

      return (
        existsSync(installed) &&
        readFileSync(installed).equals(
          withFilePath(join(PDF_PLUGIN_LOCK_FOLDER, name), () => readFileSync(join(PDF_PLUGIN_LOCK_FOLDER, name))),
        )
      );
    });
  }

  /** La version esperada, instalada con el lockfile de arcli: `install` no tiene que rehacerla. */
  private isPinned(installedVersion: string | undefined): boolean {
    return installedVersion === PDF_PLUGIN_VERSION && this.matchesBundledLock();
  }

  /**
   * Deja `target` marcado hasta que `run` termina bien: cortado a la mitad (una señal, el plazo, la luz) no pasa por
   * instalado, y la proxima vez empieza de cero.
   */
  private async fill(
    target: string,
    run: () => Promise<ProcessResult>,
    leftover: FillLeftover = HALF_INSTALLED,
  ): Promise<ProcessResult> {
    if (this.isIncomplete(target)) {
      try {
        rmSync(target, { force: true, maxRetries: 5, recursive: true, retryDelay: 200 });
      } catch (error) {
        // En Windows, un proceso que todavia lo usa no deja borrarlo (EBUSY, EPERM).
        throw new PdfError('PDF_PLUGIN_INSTALL_ERROR', `${leftover.message}: ${errorText(error)}`, {
          suggestion: leftover.suggestion,
        });
      }
    }

    writeFileSync(incompleteMark(target), '');

    const result = await run();

    if (result.code === 0) {
      rmSync(incompleteMark(target), { force: true });
    }

    return result;
  }

  private readInstalledVersion(): string | undefined {
    const manifest = join(this.modulesPath, ...PDF_PLUGIN_PACKAGE.split('/'), 'package.json');

    if (!existsSync(manifest)) {
      return undefined;
    }

    const readVersion = () =>
      (JSON.parse(withFilePath(manifest, () => readFileSync(manifest, 'utf8'))) as { version?: string }).version;

    if (!this.isIncomplete(this.modulesPath)) {
      return readVersion();
    }

    // A medias, la version que se estaba instalando no cuenta; una anterior se informa: igual no sirve.
    try {
      const version = readVersion();

      return version === PDF_PLUGIN_VERSION ? undefined : version;
    } catch {
      return undefined;
    }
  }

  /** Orden: config, variable de entorno de Puppeteer, navegador del sistema y, por ultimo, el descargado. */
  private resolveBrowser():
    { readonly path: string; readonly source: PdfBrowserSource; readonly unverified?: boolean } | undefined {
    if (this.options.configuredBrowser) {
      return { path: this.options.configuredBrowser, source: 'config' };
    }

    if (this.env.PUPPETEER_EXECUTABLE_PATH) {
      return { path: this.env.PUPPETEER_EXECUTABLE_PATH, source: 'entorno' };
    }

    const system = this.findSystemBrowser();

    if (system) {
      return { path: system, source: 'sistema' };
    }

    if (this.isIncomplete(this.browsersPath)) {
      return undefined;
    }

    const verified = this.findVerifiedDownload();

    if (verified) {
      return { path: verified, source: 'descargado' };
    }

    // El que bajo una version anterior, sin verificar o de otro build: se usa hasta que `install` lo reemplace.
    const previous = findDownloadedBrowser(this.browsersPath);

    return previous ? { path: previous, source: 'descargado', unverified: true } : undefined;
  }

  /**
   * El ejecutable del navegador de `browsers/` que se bajo con el hash que trae esta version de arcli: el de la marca,
   * dentro de `chrome-headless-shell/<plataforma>-<build>/`. Uno sin la marca (lo bajaba sin verificar el CLI de
   * Puppeteer, en versiones anteriores), de otro build o de otra carpeta no cuenta, e `install` lo vuelve a bajar.
   */
  private findVerifiedDownload(): string | undefined {
    const marker = join(this.browsersPath, PDF_BROWSER_VERIFIED_FILE);

    if (!existsSync(marker)) {
      return undefined;
    }

    let verified: VerifiedBrowser;

    try {
      verified = JSON.parse(readFileSync(marker, 'utf8')) as VerifiedBrowser;
    } catch {
      return undefined;
    }

    const checksums = readBundledChecksums();
    const { buildId, executable, platform, sha256 } = verified;

    if (
      buildId !== checksums.buildId ||
      typeof platform !== 'string' ||
      !Object.hasOwn(checksums.sha256, platform) ||
      checksums.sha256[platform] !== sha256 ||
      typeof executable !== 'string'
    ) {
      return undefined;
    }

    const buildFolder = join(this.browsersPath, 'chrome-headless-shell', `${platform}-${buildId}`);
    const binary = resolve(this.browsersPath, executable);
    const binaryName = platform.startsWith('win') ? 'chrome-headless-shell.exe' : 'chrome-headless-shell';

    return binary.startsWith(buildFolder + sep) && basename(binary) === binaryName && existsSync(binary)
      ? binary
      : undefined;
  }

  public getStatus(): PdfPluginStatus {
    const installedVersion = this.readInstalledVersion();
    const browser = this.resolveBrowser();
    const expected = installedVersion === PDF_PLUGIN_VERSION;

    return {
      browser: browser?.path,
      browserSource: browser?.source,
      installed: expected && Boolean(browser),
      installedVersion,
      path: this.options.path,
      ...(expected && (!this.isPinned(installedVersion) || browser?.unverified) ? { staleInstall: true } : {}),
      version: PDF_PLUGIN_VERSION,
    };
  }

  /** Instala el paquete y, si no hay un navegador para usar, descarga chrome-headless-shell. */
  public async install(
    onStep: (message: string) => void = () => undefined,
    signal?: AbortSignal,
  ): Promise<PdfPluginStatus> {
    const current = this.getStatus();

    if (current.installed && current.staleInstall) {
      await this.replaceWorkingInstall(onStep, signal);

      return this.getStatus();
    }

    mkdirSync(this.options.path, { recursive: true });

    if (!this.isPinned(this.readInstalledVersion())) {
      onStep(`Descargando ${PDF_PLUGIN_PACKAGE}@${PDF_PLUGIN_VERSION}...`);

      // `npm ci` instala exactamente el lockfile (y borra antes `node_modules`, asi una instalacion vieja con
      // `npm install` no deja nada). Los archivos se copian dentro de `fill`: cortado a la mitad, queda la marca.
      // --ignore-scripts: npm 12 ya los bloquea; asi se comporta igual con cualquier version y el navegador lo
      // resolvemos nosotros.
      const result = await this.fill(this.modulesPath, () => {
        for (const name of PDF_PLUGIN_LOCK_FILES) {
          withFilePath(join(PDF_PLUGIN_LOCK_FOLDER, name), () =>
            copyFileSync(join(PDF_PLUGIN_LOCK_FOLDER, name), join(this.options.path, name)),
          );
        }

        return this.runProcess(
          process.platform === 'win32' ? 'npm.cmd' : 'npm',
          ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'],
          { cwd: this.options.path, env: this.env, signal, timeoutMs: NPM_INSTALL_TIMEOUT_MS },
        );
      });

      if (result.code !== 0) {
        const message = result.timedOut
          ? `La instalación de ${PDF_PLUGIN_PACKAGE} ${describeTimeout(NPM_INSTALL_TIMEOUT_MS)}.`
          : `npm no pudo instalar ${PDF_PLUGIN_PACKAGE}.`;

        throw new PdfError('PDF_PLUGIN_INSTALL_ERROR', message, {
          details: { salida: lastLines(result.output) },
          suggestion: 'Revisá la conexión a internet o el proxy de npm y volvé a correr `arcli pdf instalar`.',
        });
      }
    }

    const browser = this.resolveBrowser();

    if (!browser || browser.unverified) {
      onStep('Descargando el navegador para generar PDFs (unos 200 MB)...');
      await this.downloadBrowser(signal);
    }

    return this.getStatus();
  }

  /**
   * Rehace una instalacion que anda: arma la nueva en otra carpeta y las cambia recien cuando esta completa. Sin
   * internet, o cortado a la mitad, la anterior sigue como estaba.
   */
  private async replaceWorkingInstall(onStep: (message: string) => void, signal?: AbortSignal): Promise<void> {
    const { path } = this.options;

    this.removeFolder(this.stagingPath);

    try {
      await new PdfPlugin({ ...this.options, path: this.stagingPath }).install(onStep, signal);
      this.removeFolder(this.previousPath);
      await renameWithRetry(path, this.previousPath);

      try {
        await renameWithRetry(this.stagingPath, path);
      } catch (error) {
        await renameWithRetry(this.previousPath, path);

        throw error;
      }
    } catch (error) {
      this.discardFolder(this.stagingPath);

      throw error instanceof PdfError
        ? error
        : new PdfError('PDF_PLUGIN_INSTALL_ERROR', `No se pudo reemplazar el plugin de PDF: ${errorText(error)}`, {
            suggestion: REPLACING_DOWNLOAD.suggestion,
          });
    }

    this.discardFolder(this.previousPath);
  }

  private removeFolder(path: string): void {
    rmSync(path, { force: true, maxRetries: 5, recursive: true, retryDelay: 200 });
  }

  /** Como `removeFolder`, pero si algo la esta usando (Windows) queda, y la borra la proxima instalacion. */
  private discardFolder(path: string): void {
    try {
      this.removeFolder(path);
    } catch {
      // No se usa: solo ocupa lugar.
    }
  }

  /**
   * Descarga chrome-headless-shell y verifica su SHA-256 contra el que trae arcli. Si falla, no deja nada: ni el zip
   * (lo borra @puppeteer/browsers) ni la carpeta de descarga.
   */
  private async downloadBrowser(signal: AbortSignal | undefined): Promise<void> {
    // Lo que haya en `browsers/` se reemplaza (sin verificar, de otro build o a medias): con la marca, `fill` lo borra.
    const replacing = existsSync(this.browsersPath) && !this.isIncomplete(this.browsersPath);

    if (existsSync(this.browsersPath)) {
      writeFileSync(incompleteMark(this.browsersPath), '');
    }

    const result = await this.fill(
      this.browsersPath,
      () =>
        this.runProcess(
          process.execPath,
          [
            join(PDF_PLUGIN_LOCK_FOLDER, PDF_BROWSER_DOWNLOADER),
            this.options.path,
            this.browsersPath,
            join(PDF_PLUGIN_LOCK_FOLDER, PDF_BROWSER_CHECKSUMS_FILE),
          ],
          {
            cwd: this.options.path,
            env: withoutPuppeteerVariables(this.env),
            signal,
            timeoutMs: BROWSER_DOWNLOAD_TIMEOUT_MS,
          },
        ),
      replacing ? REPLACING_DOWNLOAD : HALF_INSTALLED,
    );

    if (result.code === 0 && this.findVerifiedDownload()) {
      return;
    }

    this.discardDownload();

    throw new PdfError('PDF_PLUGIN_INSTALL_ERROR', describeDownloadFailure(result), {
      details: { salida: lastLines(result.output) },
      suggestion:
        'Si ya tenés Chrome, Chromium o Edge, indicá su ruta con `arcli config establecer pdfNavegador <ruta>`.',
    });
  }

  /** Borra la carpeta de descarga y su marca. Si no se puede (Windows, un proceso que la usa), queda la marca. */
  private discardDownload(): void {
    try {
      rmSync(this.browsersPath, { force: true, maxRetries: 5, recursive: true, retryDelay: 200 });
      rmSync(incompleteMark(this.browsersPath), { force: true });
    } catch {
      // Con la marca no se usa, y la proxima instalacion lo borra.
    }
  }

  public uninstall(): void {
    for (const path of [this.options.path, this.stagingPath, this.previousPath]) {
      rmSync(path, { force: true, recursive: true });
    }
  }

  public load(): PdfRenderer {
    const installedVersion = this.readInstalledVersion();

    if (installedVersion !== PDF_PLUGIN_VERSION) {
      throw new PdfError(
        'PDF_PLUGIN_MISSING',
        installedVersion
          ? `El plugin de PDF está en la versión ${installedVersion} y ARCLI usa la ${PDF_PLUGIN_VERSION}.`
          : 'Para generar PDFs falta instalar el plugin de PDF.',
        { suggestion: PDF_INSTALL_SUGGESTION },
      );
    }

    const browser = this.resolveBrowser();

    if (!browser) {
      throw new PdfError('PDF_PLUGIN_MISSING', 'No se encontró un navegador para generar PDFs.', {
        suggestion: `${PDF_INSTALL_SUGGESTION} Descarga uno, o indicá Chrome con \`arcli config establecer pdfNavegador <ruta>\`.`,
      });
    }

    // El SDK no deja elegir el ejecutable (llama a `puppeteer.launch({ headless: true })`); Puppeteer lo toma de esta
    // variable, que es de todo el proceso: con dos pedidos a la vez y navegadores distintos gana el ultimo. El CLI
    // genera de a uno; para `arcli servir` es un riesgo anotado en API-1.
    process.env.PUPPETEER_EXECUTABLE_PATH = browser.path;

    const require = createRequire(join(this.options.path, 'package.json'));
    const sdk = require(PDF_PLUGIN_PACKAGE) as InvoicePdfGeneratorModule;

    return {
      render: async (data, options) => {
        try {
          return await new sdk.InvoicePdfGenerator(options).generate(data);
        } catch (error) {
          throw new PdfError('PDF_GENERATION_ERROR', `No se pudo generar el PDF: ${errorText(error)}`, {
            suggestion: 'Si el navegador falla, probá con otro: `arcli config establecer pdfNavegador <ruta>`.',
          });
        }
      },
    };
  }
}
