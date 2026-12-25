// Prueba el programa que dejó `bun run programa:armar`: los tests de punta a punta de siempre, pero lanzando el programa
// sin Node, Bun ni npm en el PATH, y el asistente en una terminal. Los tests corren con Node; el programa no lo ve.
import { existsSync } from 'node:fs';

import { PROGRAM, ROOT } from './rutas.mjs';

if (!existsSync(PROGRAM)) {
  throw new Error(`No está ${PROGRAM}: corré \`bun run programa:armar\` antes.`);
}

const checks = [
  ['bun', 'run', 'vitest', 'run', '--config', 'vitest.e2e.config.ts', 'src/cli'],
  ['bun', 'scripts/programa/terminal.mjs'],
];

for (const command of checks) {
  const { exitCode } = Bun.spawnSync(command, {
    cwd: ROOT,
    env: { ...process.env, ARCLI_PROGRAMA: PROGRAM },
    stdio: ['inherit', 'inherit', 'inherit'],
  });

  if (exitCode !== 0) {
    process.exit(exitCode ?? 1);
  }
}
