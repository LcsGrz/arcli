import { type ChildProcess, spawn } from 'node:child_process';
import { posix, win32 } from 'node:path';

/**
 * Lo que abre algo en el programa de la persona (una página, un borrador, una carpeta), sin shell. Los programas de
 * Windows van por su ruta: por el nombre solo, busca primero en la carpeta actual.
 */

/** Cuánto se espera que el programa diga que no pudo: `xdg-open` puede quedarse mientras la aplicación siga abierta. */
const LAUNCH_GRACE_MS = 5000;

const windowsProgram = (env: NodeJS.ProcessEnv, ...path: string[]): string =>
  win32.join(env['SystemRoot'] ?? 'C:\\Windows', ...path);

function openCommand(url: string, platform: NodeJS.Platform, env: NodeJS.ProcessEnv): readonly [string, string[]] {
  if (platform === 'win32') {
    // A `explorer` las comas y los `=` de un `mailto:` le parten el argumento.
    return url.startsWith('mailto:')
      ? [windowsProgram(env, 'System32', 'rundll32.exe'), ['url.dll,FileProtocolHandler', url]]
      : [windowsProgram(env, 'explorer.exe'), [url]];
  }

  return [platform === 'darwin' ? '/usr/bin/open' : 'xdg-open', [url]];
}

function start(command: string, args: string[], windowsVerbatimArguments?: boolean): ChildProcess {
  const child = spawn(command, args, { detached: true, shell: false, stdio: 'ignore', windowsVerbatimArguments });

  child.on('error', () => undefined).unref();

  return child;
}

/** `false` si el programa no se pudo ejecutar o terminó con error. */
function launched(child: ChildProcess): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(true), LAUNCH_GRACE_MS);
    const settle = (opened: boolean) => {
      clearTimeout(timer);
      resolve(opened);
    };

    child.once('error', () => settle(false));
    child.once('exit', (code) => settle(code === 0));
  });
}

/** Abre una página de `lib` o `modules` en el navegador, sin esperar. Si no se puede, no pasa nada: el link ya está a la vista. */
export function openUrl(
  url: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): void {
  start(...openCommand(url, platform, env));
}

/** `openUrl`, diciendo si se pudo. */
export function tryOpenUrl(
  url: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): Promise<boolean> {
  return launched(start(...openCommand(url, platform, env)));
}

/** Muestra un archivo en su carpeta, marcado donde se puede. */
export async function revealFile(
  path: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  if (platform === 'win32') {
    // `explorer` lee la línea entera: las comillas van solo en la ruta, que en Windows no puede tener una.
    await launched(start(windowsProgram(env, 'explorer.exe'), [`/select,"${path}"`], true));
  } else if (platform === 'darwin') {
    await launched(start('/usr/bin/open', ['-R', path]));
  } else {
    await launched(start('xdg-open', [posix.dirname(path)]));
  }
}
