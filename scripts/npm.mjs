// Cómo correr npm desde los scripts del repo sin depender de cuál `npm` encuentra el PATH.
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

const isWindows = process.platform === 'win32';

// El npm que viene con este Node, corrido con node: bajo un gestor de paquetes en Windows, `npm.cmd` puede resolver a otra copia, y
// llamarlo con `shell: true` y argumentos da el aviso DEP0190 desde Node 24.
const npmCli = [
  join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  join(dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
].find((path) => existsSync(path));

/** `[comando, argumentos]` para correr npm con `spawnSync`. Si el comando es un `.cmd`, necesita shell. */
export const npm = (args) => (npmCli ? [process.execPath, [npmCli, ...args]] : [isWindows ? 'npm.cmd' : 'npm', args]);
