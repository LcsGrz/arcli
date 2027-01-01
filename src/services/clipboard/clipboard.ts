import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

import { windowsProgram } from '../../lib/paths/windows-program';
import { powerShellArguments } from '../../lib/shell/powershell';
import { assertSystemAllowed } from '../process/system-guard';

type ClipboardCommand = readonly [command: string, ...args: string[]];

/** Lo que espera cada herramienta, como mucho: si se cuelga, cuenta como que no copio. */
const CLIPBOARD_TIMEOUT_MS = 2000;

/** Un archivo lo copian `osascript` y PowerShell, que la primera vez pueden tardar varios segundos en arrancar. */
const FILE_TIMEOUT_MS = 10_000;

/**
 * El archivo va como `NSURL`, igual que al copiarlo en Finder: así lo pegan también los navegadores. La ruta llega como
 * argumento de `run` (osascript(1)), nunca pegada en el script.
 */
const MAC_FILE_SCRIPT = [
  'use framework "AppKit"',
  'on run argv',
  "set board to current application's NSPasteboard's generalPasteboard()",
  "board's clearContents()",
  "set copied to board's writeObjects:{current application's NSURL's fileURLWithPath:(item 1 of argv)}",
  'if not (copied as boolean) then error "No se pudo copiar"',
  'end run',
];

/** `-LiteralPath`, solo en Windows PowerShell 5.1, copia el archivo y no lee `[` ni `*` como comodines. */
const WINDOWS_FILE_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  'Set-Clipboard -LiteralPath $env:ARCLI_COPIAR_ARCHIVO',
].join('\n');

/** Herramientas del sistema para copiar, en orden de preferencia. En Linux depende de lo que este instalado. */
function clipboardCommands(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): readonly ClipboardCommand[] {
  if (platform === 'darwin') return [['pbcopy']];
  if (platform === 'win32') return [[windowsProgram(env, 'System32', 'clip.exe')]];

  return [['wl-copy'], ['xclip', '-selection', 'clipboard'], ['xsel', '--clipboard', '--input']];
}

/**
 * `clip.exe` lee la entrada con la pagina de codigos de la consola: un texto con tildes se pegaria roto. En UTF-16LE
 * con su BOM lo toma como Unicode. Las demas herramientas leen UTF-8.
 */
function clipboardInput(text: string, platform: NodeJS.Platform): Buffer | string {
  return platform === 'win32' ? Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]) : text;
}

interface ClipboardRun {
  readonly environment?: NodeJS.ProcessEnv;
  readonly input?: Buffer | string;
  readonly timeout: number;
}

/** Prueba cada herramienta, sin shell, hasta que una funcione. Desde un test no corre ninguna. */
function runFirst(commands: readonly ClipboardCommand[], { environment, input, timeout }: ClipboardRun): boolean {
  return commands.some(([command, ...args]) => {
    try {
      assertSystemAllowed(`correr ${command}`);
    } catch {
      return false;
    }

    const result = spawnSync(command, args, {
      env: environment,
      input,
      shell: false,
      stdio: ['pipe', 'ignore', 'ignore'],
      timeout,
      windowsHide: true,
    });

    return !result.error && result.status === 0;
  });
}

/**
 * Copia el texto al portapapeles con la herramienta del sistema. Sin shell: el texto va por la entrada del programa,
 * nunca como argumento. Devuelve `false` si ninguna herramienta funciono.
 */
export function copyToClipboard(
  text: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return runFirst(clipboardCommands(platform, env), {
    input: clipboardInput(text, platform),
    timeout: CLIPBOARD_TIMEOUT_MS,
  });
}

/**
 * Copia el archivo mismo, no su ruta, para pegarlo en otro programa. Reemplaza lo que estuviera copiado. Devuelve
 * `false` si no se pudo.
 */
export function copyFileToClipboard(
  path: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (platform === 'darwin') {
    return runFirst([['/usr/bin/osascript', ...MAC_FILE_SCRIPT.flatMap((line) => ['-e', line]), '--', path]], {
      timeout: FILE_TIMEOUT_MS,
    });
  }

  if (platform === 'win32') {
    const powerShell = windowsProgram(env, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

    return runFirst([[powerShell, ...powerShellArguments(WINDOWS_FILE_SCRIPT)]], {
      environment: { ...env, ARCLI_COPIAR_ARCHIVO: path },
      timeout: FILE_TIMEOUT_MS,
    });
  }

  // El formato con el que Chrome y Firefox reciben un archivo en Linux (RFC 2483). `xsel` no deja elegir el formato.
  return runFirst(
    [
      ['wl-copy', '--type', 'text/uri-list'],
      ['xclip', '-selection', 'clipboard', '-t', 'text/uri-list'],
    ],
    { input: `${pathToFileURL(path, { windows: false }).href}\r\n`, timeout: FILE_TIMEOUT_MS },
  );
}
