#!/usr/bin/env node
// Vuelve a armar la referencia de `docs/` desde el código. Usa los servicios compilados, así que antes los compila.
//
// Uso: bun run --filter @arcli/sdk referencia
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { format, resolveConfig } from 'prettier';

import { DEFINITIONS } from '../dist/arca/services/index.js';

import { reference } from './reference.mjs';
import { SERVICES } from './services.mjs';

const directory = fileURLToPath(new URL('../docs', import.meta.url));
const titles = Object.fromEntries(Object.entries(SERVICES).map(([name, { title }]) => [name, title]));
const readme = readFileSync(join(directory, '../README.md'), 'utf8');
const files = reference({ definitions: DEFINITIONS, readme, titles });
const options = await resolveConfig(join(directory, 'arca.md'));

mkdirSync(directory, { recursive: true });

for (const [name, text] of Object.entries(files)) {
  writeFileSync(join(directory, name), await format(text, { ...options, parser: 'markdown' }));
}

console.log(`${Object.keys(files).length} archivos en docs.`);
