import { ESLint } from 'eslint';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Las reglas que usan los tipos valen igual en src/ y en los paquetes. Mira la config que le toca a cada archivo, como
 * core-files-boundary.test.mjs.
 */
const ERROR = 2;
const OFF = 0;
const EVERYWHERE = ['no-explicit-any', 'no-floating-promises', 'switch-exhaustiveness-check'];
const PRODUCTION = [
  'explicit-module-boundary-types',
  'no-misused-promises',
  'no-non-null-assertion',
  'no-unsafe-assignment',
  'no-unsafe-type-assertion',
  'return-await',
];

const eslint = new ESLint();

async function severities(file, rules) {
  const config = await eslint.calculateConfigForFile(file);

  return Object.fromEntries(rules.map((rule) => [rule, config.rules[`@typescript-eslint/${rule}`]?.[0] ?? OFF]));
}

const all = (rules, severity) => Object.fromEntries(rules.map((rule) => [rule, severity]));

describe('reglas que usan los tipos', () => {
  it.each(['src/lib/objects/expected.ts', 'packages/pdf/src/context.ts', 'packages/otro/src/index.ts'])(
    'en %s frenan todas',
    async (file) => {
      const rules = [...EVERYWHERE, ...PRODUCTION];

      expect(await severities(file, rules)).toEqual(all(rules, ERROR));
    },
  );

  it.each(['src/lib/objects/__tests__/expected.test.ts', 'packages/pdf/src/__tests__/read-pdf.ts'])(
    'en %s, que es de tests, solo las comunes',
    async (file) => {
      expect(await severities(file, EVERYWHERE)).toEqual(all(EVERYWHERE, ERROR));
      expect(await severities(file, PRODUCTION)).toEqual(all(PRODUCTION, OFF));
    },
  );

  it.each(['tsconfig.json', 'packages/pdf/tsconfig.json'])('%s usa la base común', (file) => {
    expect(JSON.parse(readFileSync(file, 'utf8')).extends).toMatch(/tsconfig\.base\.json$/);
  });

  it('el SDK no arrastra deuda de lint: ahí se arregla o se desactiva con motivo', () => {
    const files = Object.keys(JSON.parse(readFileSync('eslint-suppressions.json', 'utf8')));

    expect(files.filter((file) => file.startsWith('packages/sdk/'))).toEqual([]);
  });

  it('el control al terminar mira también los paquetes', () => {
    expect(readFileSync('scripts/agent/stop-check.mjs', 'utf8')).toContain("['src', ':(glob)packages/*/src/**']");
  });
});
