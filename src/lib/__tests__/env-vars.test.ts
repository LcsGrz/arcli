import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { DOCUMENTED_ENV_VARS } from '../env-vars';

/** La lista de variables del código es la de la tabla "Variables de entorno" de docs/configuration.md. */
describe('DOCUMENTED_ENV_VARS', () => {
  it('coincide con la tabla de docs/configuration.md', () => {
    const doc = readFileSync(join(process.cwd(), 'docs/configuration.md'), 'utf8');
    const section = doc.slice(doc.indexOf('## Variables de entorno'));
    const table = section.slice(0, section.indexOf('\n## ', 1) === -1 ? undefined : section.indexOf('\n## ', 1));
    const documented = [...table.matchAll(/^\| `([A-Z_]+)/gm)].map((match) => match[1]);

    expect([...documented].sort()).toEqual([...DOCUMENTED_ENV_VARS].sort());
  });
});
