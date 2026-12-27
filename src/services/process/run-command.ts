import { spawnSync } from 'node:child_process';

export interface CommandResult {
  /** `null` si no se pudo correr. */
  readonly status: number | null;
  readonly stderr: string;
  readonly stdout: string;
}

/** Corre un programa del sistema, sin shell, y espera a que termine. */
export function runCommand(command: string, args: readonly string[]): CommandResult {
  const { status, stderr, stdout } = spawnSync(command, args, { encoding: 'utf8', windowsHide: true });

  return { status, stderr: stderr ?? '', stdout: stdout ?? '' };
}
