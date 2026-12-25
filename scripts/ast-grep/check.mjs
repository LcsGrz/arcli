#!/usr/bin/env node
// Las reglas de ast-grep que bloquean: primero sus casos de prueba (lo que tienen que marcar y lo que no) y después el
// código. Sale con error si falla un caso o aparece una coincidencia. Corre en `bun run lint` (guardarraíles).
//
// Uso: node scripts/ast-grep/check.mjs [carpeta …]
import { globSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { runAstGrep } from './binary.mjs';

const CONFIG = fileURLToPath(new URL('../../sgconfig.yml', import.meta.url));

const paths = process.argv.slice(2);
const steps = [
  ['test', '--config', CONFIG, '--skip-snapshot-tests'],
  ['scan', '--config', CONFIG, ...(paths.length > 0 ? paths : ['src', ...globSync('packages/*/src')])],
];

for (const args of steps) {
  const { status } = runAstGrep(args, { inherit: true });
  if (status !== 0) process.exit(status);
}
