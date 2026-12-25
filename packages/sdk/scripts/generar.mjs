#!/usr/bin/env node
// Vuelve a generar los servicios desde los WSDL guardados. Usa el lector de XML del SDK, así que antes lo compila.
//
// Uso: bun run --filter @arcli/sdk generar
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { format, resolveConfig } from 'prettier';

import { findCredential, readWsdl, toDefinition } from '../dist/arca/services/wsdl.js';
import { parseXml } from '../dist/arca/transport/xml-reader.js';

import { generate } from './generate.mjs';

const directory = fileURLToPath(new URL('../src/arca/services', import.meta.url));
const files = generate({
  findCredential,
  parseXml,
  readWsdl,
  toDefinition,
  read: (path) => readFileSync(join(directory, path), 'utf8'),
});
const options = await resolveConfig(join(directory, 'index.ts'));

for (const [path, text] of Object.entries(files)) {
  const target = join(directory, path);

  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, await format(text, { ...options, parser: 'typescript' }));
}

console.log(`${Object.keys(files).length} archivos en src/arca/services.`);
