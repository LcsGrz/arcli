import { spawnSync } from 'node:child_process';

type ClipboardCommand = readonly [command: string, ...args: string[]];

/** Lo que espera cada herramienta, como mucho: si se cuelga, cuenta como que no copio. */
const CLIPBOARD_TIMEOUT_MS = 2000;

/** Herramientas del sistema para copiar, en orden de preferencia. En Linux depende de lo que este instalado. */
function clipboardCommands(platform: NodeJS.Platform): readonly ClipboardCommand[] {
  if (platform === 'darwin') return [['pbcopy']];
  if (platform === 'win32') return [['clip.exe']];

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
export function copyToClipboard(text: string, platform: NodeJS.Platform = process.platform): boolean {
  const input = clipboardInput(text, platform);

  return clipboardCommands(platform).some(([command, ...args]) => {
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

/** Como termino un pedido de copiar: `copiado` si la herramienta del sistema dijo que si, `fallo` si no. */
export type CopyOutcome = 'copiado' | 'fallo';

/** Copia con la herramienta del sistema (`copyToClipboard`) y dice como salio. */
export function copyText(text: string, platform: NodeJS.Platform = process.platform): CopyOutcome {
  return copyToClipboard(text, platform) ? 'copiado' : 'fallo';
}
