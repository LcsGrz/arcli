import { spawn } from 'node:child_process';
import { text } from 'node:stream/consumers';

import { isStandaloneProgram } from '../../lib/standalone-program';

export interface ScriptResult {
  /** `null` si lo cortó una señal. */
  readonly code: number | null;
  readonly stderr: string;
  readonly stdout: string;
}

/**
 * Corre un script con este mismo Node, sin shell y sin entrada. Con `signal` se corta, y la promesa termina recién cuando
 * el proceso ya no está. En el programa armado el script ya va adentro: se lanza el programa, solo con los argumentos.
 */
export async function runNodeScript(
  script: string,
  args: readonly string[],
  signal: AbortSignal,
): Promise<ScriptResult> {
  signal.throwIfAborted();

  const command = isStandaloneProgram() ? args : [...process.execArgv, script, ...args];
  const child = spawn(process.execPath, command, {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const stop = (): void => void child.kill();

  signal.addEventListener('abort', stop, { once: true });

  try {
    const closed = new Promise<number | null>((resolve, reject) => {
      child.once('error', reject).once('close', resolve);
    });
    const [code, stdout, stderr] = await Promise.all([closed, text(child.stdout), text(child.stderr)]);

    return { code, stderr, stdout };
  } finally {
    signal.removeEventListener('abort', stop);
  }
}
