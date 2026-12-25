import { readFileSync } from 'node:fs';
import { format, resolveConfig } from 'prettier';
import { expect, it } from 'vitest';

import { DEFINITIONS } from '../../src/arca/services/index.ts';
import { reference } from '../reference.mjs';
import { SERVICES } from '../services.mjs';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

it('la referencia es la que sale del código: si no, `bun run --filter @arcli/sdk referencia`', async () => {
  const titles = Object.fromEntries(Object.entries(SERVICES).map(([name, { title }]) => [name, title]));
  const files = reference({ definitions: DEFINITIONS, readme: read('README.md'), titles });
  const options = await resolveConfig(new URL('../../docs/arca.md', import.meta.url));

  expect(Object.keys(files)).toEqual(['arca.md', 'ayudas.md']);

  for (const [name, text] of Object.entries(files)) {
    expect(await format(text, { ...options, parser: 'markdown' }), name).toBe(read(`docs/${name}`));
  }
}, 30_000);
