import { spawnSync } from 'node:child_process';

import { windowsProgram } from '../../lib/paths/windows-program';

type ClipboardCommand = readonly [command: string, ...args: string[]];

/** Lo que espera cada herramienta, como mucho: si se cuelga, cuenta como que no copio. */
const CLIPBOARD_TIMEOUT_MS = 2000;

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

/**
 * Copia el texto al portapapeles con la herramienta del sistema. Sin shell: el texto va por la entrada del programa,
 * nunca como argumento. Devuelve `false` si ninguna herramienta funciono.
 */
export function copyToClipboard(
  text: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const input = clipboardInput(text, platform);

  return clipboardCommands(platform, env).some(([command, ...args]) => {
    const result = spawnSync(command, args, {
      input,
      shell: false,
      stdio: ['pipe', 'ignore', 'ignore'],
      timeout: CLIPBOARD_TIMEOUT_MS,
      windowsHide: true,
    });

    return !result.error && result.status === 0;
  });
}
