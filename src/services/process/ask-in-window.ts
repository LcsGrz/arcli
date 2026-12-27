import { execFile } from 'node:child_process';

import { windowsProgram } from '../../lib/paths/windows-program';
import { powerShellArguments } from '../../lib/shell/powershell';

import { assertSystemAllowed } from './system-guard';

/*
 * Una pregunta de sí o no en una ventana del sistema, con lo que ya trae cada uno. "No" es la opción por defecto. Los
 * textos van como argumentos o variables, nunca pegados en el script: el nombre de un cliente no puede correr nada ni
 * cambiar los botones.
 */

/** `sin-respuesta`: venció el tiempo o se canceló. `sin-ventana`: no se pudo abrir, o contestó algo que no se entiende. */
export type WindowAnswer = 'no' | 'si' | 'sin-respuesta' | 'sin-ventana';

export interface WindowQuestion {
  /** El botón del sí. En Windows los botones son los del sistema, y va escrito al final del texto. */
  readonly accept: string;
  /** Cierra la ventana. */
  readonly signal: AbortSignal;
  readonly text: string;
  readonly timeoutMs: number;
}

/** Cerrarla con Esc es el botón de cancelar, que AppleScript da como el error -128. */
const MAC_SCRIPT = [
  'on run argv',
  'set accept to item 2 of argv',
  'try',
  'set reply to display dialog (item 1 of argv) with title "ARCLI" buttons {"No", accept} default button 1 cancel button 1',
  'on error number -128',
  'return "no"',
  'end try',
  'if button returned of reply is accept then return "si"',
  'end run',
];

/**
 * La dueña, invisible, es la que deja la pregunta adelante de todo. Se muestra antes: con `windowsHide`, la primera ventana
 * del proceso puede quedar oculta. Aceptar y Cancelar, y no Sí y No: esos se contestan con una letra sola, y la ventana
 * puede aparecer mientras la persona escribe.
 */
const WINDOWS_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  'Add-Type -AssemblyName System.Windows.Forms',
  '$owner = New-Object System.Windows.Forms.Form -Property @{ Opacity = 0; ShowInTaskbar = $false; TopMost = $true }',
  '$owner.Show()',
  "$reply = [System.Windows.Forms.MessageBox]::Show($owner, $env:ARCLI_VENTANA_TEXTO, 'ARCLI', 'OKCancel', 'Question', 'Button2')",
  "if ($reply -eq 'OK') { 'si' } elseif ($reply -eq 'Cancel') { 'no' }",
].join('\n');

/** Qué hace cada botón: al cancelar uno programado, "Cancelar" es el no. */
const windowsText = ({ accept, text }: WindowQuestion): string =>
  `${text}\n\nAceptar: ${accept}. Cancelar: no se hace nada.`;

interface WindowCommand {
  readonly args: readonly string[];
  readonly command: string;
  readonly environment?: Readonly<Record<string, string>>;
  /** Lo que quiere decir cómo terminó; otra cosa es que no se pudo. `code` no es un número si lo cortó una señal. */
  readonly read: (code: unknown, output: string) => 'no' | 'si' | undefined;
}

const readOutput: WindowCommand['read'] = (code, output) => {
  const answer = output.trim();

  return code === 0 && (answer === 'si' || answer === 'no') ? answer : undefined;
};

function windowCommand(question: WindowQuestion, platform: NodeJS.Platform, env: NodeJS.ProcessEnv): WindowCommand {
  const { accept, text } = question;

  if (platform === 'darwin') {
    return {
      args: [...MAC_SCRIPT.flatMap((line) => ['-e', line]), '--', text, accept],
      command: '/usr/bin/osascript',
      read: readOutput,
    };
  }

  if (platform === 'win32') {
    return {
      args: powerShellArguments(WINDOWS_SCRIPT),
      command: windowsProgram(env, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      environment: { ARCLI_VENTANA_TEXTO: windowsText(question) },
      read: readOutput,
    };
  }

  // Solo zenity: kdialog deja el sí por defecto y puede leer el texto como HTML.
  return {
    args: [
      ...['--question', '--title=ARCLI', '--no-markup', '--default-cancel', '--width=480'],
      ...[`--ok-label=${accept}`, '--cancel-label=No', `--text=${text}`],
    ],
    command: 'zenity',
    read: (code) => (code === 0 ? 'si' : code === 1 ? 'no' : undefined),
  };
}

/** Si hay una pantalla delante de la persona: no por SSH, en un CI ni en un Linux sin escritorio. */
const hasDesktop = (platform: NodeJS.Platform, env: NodeJS.ProcessEnv): boolean =>
  !env['SSH_CONNECTION'] &&
  !env['CI'] &&
  (platform === 'darwin' || platform === 'win32' || Boolean(env['DISPLAY'] || env['WAYLAND_DISPLAY']));

/** Abre la ventana y espera. Nunca falla: solo `si` es que la persona eligió el botón del sí. */
export function askInWindow(
  question: WindowQuestion,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): Promise<WindowAnswer> {
  const { signal, timeoutMs } = question;
  const { args, command, environment, read } = windowCommand(question, platform, env);

  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve('sin-respuesta');

      return;
    }

    if (!hasDesktop(platform, env)) {
      resolve('sin-ventana');

      return;
    }

    try {
      assertSystemAllowed(`correr ${command}`);

      const child = execFile(
        command,
        args,
        { env: { ...env, ...environment }, signal, timeout: timeoutMs, windowsHide: true },
        (error, stdout) => {
          if (signal.aborted || error?.killed) {
            resolve('sin-respuesta');
          } else {
            resolve(read(error ? error.code : 0, stdout) ?? 'sin-ventana');
          }
        },
      );

      // PowerShell puede quedarse esperando la entrada.
      child.stdin?.end();
    } catch {
      resolve('sin-ventana');
    }
  });
}
