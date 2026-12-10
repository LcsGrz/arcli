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

/**
 * Como termino un pedido de copiar: `copiado` si la herramienta del sistema dijo que si; `enviado` si se mando a la
 * terminal por OSC 52 (en SSH), que no confirma si la terminal lo acepto; `fallo` si no se pudo de ninguna forma.
 */
export type CopyOutcome = 'copiado' | 'enviado' | 'fallo';

export interface CopyTextOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
  /** Donde va la secuencia OSC 52; por defecto, la salida si es una terminal. `undefined`, no hay donde mandarla. */
  readonly terminal?: ((sequence: string) => void) | undefined;
}

/**
 * Por SSH el portapapeles de la herramienta del sistema es el de la otra computadora, si lo hay.
 *
 * @internal Exportado para los tests.
 */
export function isSshSession(env: NodeJS.ProcessEnv): boolean {
  return Boolean(env['SSH_TTY'] || env['SSH_CONNECTION']);
}

/**
 * OSC 52: le pide a la terminal que ponga el texto en su portapapeles (`c`), en base64.
 *
 * @internal Exportado para los tests.
 */
export function osc52Sequence(text: string): string {
  return `\u001B]52;c;${Buffer.from(text, 'utf8').toString('base64')}\u0007`;
}

function defaultTerminal(): ((sequence: string) => void) | undefined {
  return process.stdout.isTTY ? (sequence) => process.stdout.write(sequence) : undefined;
}

/**
 * Copia con la herramienta del sistema y, si no se pudo y es una sesion SSH, como respaldo le pide a la terminal que
 * lo copie con OSC 52. Ese pedido no tiene respuesta: por eso es `enviado` y no `copiado`.
 */
export function copyText(text: string, options: CopyTextOptions = {}): CopyOutcome {
  const { env = process.env, platform = process.platform } = options;

  if (copyToClipboard(text, platform)) {
    return 'copiado';
  }

  const terminal = 'terminal' in options ? options.terminal : defaultTerminal();

  if (terminal && isSshSession(env)) {
    terminal(osc52Sequence(text));

    return 'enviado';
  }

  return 'fallo';
}
