import { spawn } from 'node:child_process';
import { win32 } from 'node:path';

function openCommand(url: string, platform: NodeJS.Platform, env: NodeJS.ProcessEnv): readonly [string, string[]] {
  if (platform === 'win32') {
    // Por su ruta: por el nombre solo, Windows busca primero en la carpeta actual.
    return [win32.join(env['SystemRoot'] ?? 'C:\\Windows', 'explorer.exe'), [url]];
  }

  return [platform === 'darwin' ? '/usr/bin/open' : 'xdg-open', [url]];
}

/** Abre una página de `lib` o `modules` en el navegador, sin shell y sin esperar. Si no se puede, no pasa nada: el link ya está a la vista. */
export function openUrl(
  url: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): void {
  spawn(...openCommand(url, platform, env), { detached: true, shell: false, stdio: 'ignore' })
    .on('error', () => undefined)
    .unref();
}
