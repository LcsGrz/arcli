import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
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
   * con `npm install`, antes de que hubiera lockfile, o con el de otra version): no se usa hasta reinstalarlo.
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

  /** La version esperada, instalada con el lockfile de arcli: lo unico que se carga. */
  private isReady(installedVersion: string | undefined): boolean {
    return installedVersion === PDF_PLUGIN_VERSION && this.matchesBundledLock();
  }

  /**
   * Deja `target` marcado hasta que `run` termina bien: cortado a la mitad (una señal, el plazo, la luz) no pasa por
   * instalado, y la proxima vez empieza de cero.
   */
  private async fill(target: string, run: () => Promise<ProcessResult>): Promise<ProcessResult> {
    if (this.isIncomplete(target)) {
      try {
        rmSync(target, { force: true, maxRetries: 5, recursive: true, retryDelay: 200 });
      } catch (error) {
        // En Windows, un proceso de la instalacion cortada puede seguir usandolo (EBUSY, EPERM).
        throw new PdfError(
          'PDF_PLUGIN_INSTALL_ERROR',
          `No se pudo borrar la instalación a medias: ${errorText(error)}`,
          {
            suggestion: 'Esperá unos segundos y volvé a correr `arcli pdf instalar`.',
          },
        );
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
  private resolveBrowser(): { readonly path: string; readonly source: PdfBrowserSource } | undefined {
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

    const downloaded = findDownloadedBrowser(this.browsersPath);

    return downloaded && !this.isIncomplete(this.browsersPath) ? { path: downloaded, source: 'descargado' } : undefined;
  }

  public getStatus(): PdfPluginStatus {
    const installedVersion = this.readInstalledVersion();
    const browser = this.resolveBrowser();
    const ready = this.isReady(installedVersion);

    return {
      browser: browser?.path,
      browserSource: browser?.source,
      installed: ready && Boolean(browser),
      installedVersion,
      path: this.options.path,
      ...(installedVersion === PDF_PLUGIN_VERSION && !ready ? { staleInstall: true } : {}),
      version: PDF_PLUGIN_VERSION,
    };
  }

  /** Instala el paquete y, si no hay un navegador para usar, descarga chrome-headless-shell. */
  public async install(
    onStep: (message: string) => void = () => undefined,
    signal?: AbortSignal,
  ): Promise<PdfPluginStatus> {
    mkdirSync(this.options.path, { recursive: true });

    if (!this.isReady(this.readInstalledVersion())) {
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

    if (!this.resolveBrowser()) {
      onStep('Descargando el navegador para generar PDFs (unos 200 MB)...');

      const require = createRequire(join(this.options.path, 'package.json'));
      const puppeteerCli = join(require.resolve('puppeteer/package.json'), '..', 'lib', 'puppeteer', 'node', 'cli.js');
      const result = await this.fill(this.browsersPath, () =>
        this.runProcess(process.execPath, [puppeteerCli, 'browsers', 'install', 'chrome-headless-shell'], {
          cwd: this.options.path,
          env: { ...this.env, PUPPETEER_CACHE_DIR: this.browsersPath },
          signal,
          timeoutMs: BROWSER_DOWNLOAD_TIMEOUT_MS,
        }),
      );

      if (result.code !== 0 || !findDownloadedBrowser(this.browsersPath)) {
        const message = result.timedOut
          ? `La descarga del navegador para generar PDFs ${describeTimeout(BROWSER_DOWNLOAD_TIMEOUT_MS)}.`
          : 'No se pudo descargar el navegador para generar PDFs.';

        throw new PdfError('PDF_PLUGIN_INSTALL_ERROR', message, {
          details: { salida: lastLines(result.output) },
          suggestion:
            'Si ya tiene Chrome, Chromium o Edge, indicá su ruta con `arcli config establecer pdfNavegador <ruta>`.',
        });
      }
    }

    return this.getStatus();
  }

  public uninstall(): void {
    rmSync(this.options.path, { force: true, recursive: true });
  }

  public load(): PdfRenderer {
    const installedVersion = this.readInstalledVersion();

    if (installedVersion === PDF_PLUGIN_VERSION && !this.matchesBundledLock()) {
      throw new PdfError(
        'PDF_PLUGIN_MISSING',
        'El plugin de PDF se instaló con otra versión de ARCLI y hay que reinstalarlo para usar las versiones que ARCLI fija.',
        { suggestion: PDF_INSTALL_SUGGESTION },
      );
    }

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
