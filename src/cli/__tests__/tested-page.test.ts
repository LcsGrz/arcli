import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { CLI_VERSION } from '../version';

const page = readFileSync('docs/que-se-probo.md', 'utf8');
const minorOf = (version: string | undefined) => version?.split('.').slice(0, 2).join('.');

describe('docs/que-se-probo.md', () => {
  it('se revisó para esta versión (los parches no hacen falta): poné la fecha y la versión después de mirar la tabla', () => {
    const [, version] = /\*\*Revisada el \d{2}\/\d{2}\/\d{4}, con la versión (\d+\.\d+\.\d+)\.\*\*/.exec(page) ?? [];

    expect(minorOf(version)).toBe(minorOf(CLI_VERSION));
  });
});
