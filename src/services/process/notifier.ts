import { spawn } from 'node:child_process';

import { windowsProgram } from '../../lib/paths/windows-program';
import { powerShellArguments } from '../../lib/shell/powershell';

import { assertSystemAllowed } from './system-guard';

/** Más que esto es que algo quedó trabado: en Windows el globo tarda unos 10 s. */
const NOTIFY_TIMEOUT_MS = 20_000;

/** Los textos llegan como argumentos de `run` (osascript(1)), nunca pegados en el script. */
const MAC_SCRIPT = ['on run argv', 'display notification (item 2 of argv) with title (item 1 of argv)', 'end run'];

/**
 * Con `-EncodedCommand` no hay argumentos: los textos van en dos variables, y PowerShell los lee como texto. El proceso
 * tiene que seguir vivo mientras el globo se ve.
 */
const WINDOWS_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  'Add-Type -AssemblyName System.Windows.Forms, System.Drawing',
  '$icon = New-Object System.Windows.Forms.NotifyIcon',
  '$icon.Icon = [System.Drawing.SystemIcons]::Information',
  '$icon.Visible = $true',
  "$icon.ShowBalloonTip(10000, $env:ARCLI_AVISO_TITULO, $env:ARCLI_AVISO_TEXTO, 'Info')",
  'Start-Sleep -Seconds 10',
  '$icon.Dispose()',
].join('\n');

interface NotifyCommand {
  readonly args: readonly string[];
  readonly command: string;
  readonly environment?: Readonly<Record<string, string>>;
}

function notifyCommand(title: string, text: string, platform: NodeJS.Platform): NotifyCommand {
  if (platform === 'darwin') {
    return {
      args: [...MAC_SCRIPT.flatMap((line) => ['-e', line]), title, text],
      command: '/usr/bin/osascript',
    };
  }

  if (platform === 'win32') {
    return {
      args: powerShellArguments(WINDOWS_SCRIPT),
      command: windowsProgram(process.env, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      environment: { ARCLI_AVISO_TEXTO: text, ARCLI_AVISO_TITULO: title },
    };
  }

  return { args: ['--app-name=ARCLI', '--', title, text], command: 'notify-send' };
}

/** Muestra una notificación del sistema y espera a que el programa termine. `false` si no se pudo; nunca falla. */
export function notify(title: string, text: string, platform: NodeJS.Platform = process.platform): Promise<boolean> {
  const { args, command, environment } = notifyCommand(title, text, platform);

  return new Promise((resolve) => {
    try {
      assertSystemAllowed(`correr ${command}`);

      spawn(command, args, {
        env: { ...process.env, ...environment },
        stdio: 'ignore',
        timeout: NOTIFY_TIMEOUT_MS,
        windowsHide: true,
      })
        .once('error', () => resolve(false))
        .once('close', (code) => resolve(code === 0));
    } catch {
      resolve(false);
    }
  });
}
