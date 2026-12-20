import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { FAMILIES } from './fixtures.js';
import { generateAndRecord, pageCount } from './recorder.js';

/**
 * Una prueba golden por familia: el texto que se dibuja, página por página y en orden, contra el archivo de
 * `golden/`. Compara texto y estructura, no bytes (el PDF lleva la fecha de creación). Para regenerarlos después de
 * un cambio buscado: `UPDATE_GOLDEN=1 bun run test packages/pdf`, y revisar el diff.
 */
const GOLDEN = new URL('./golden/', import.meta.url);
const PDF_TIMEOUT = 30_000;

function render(texts: readonly { readonly page: number; readonly text: string }[], pages: number): string {
  const lines = texts.map((entry) => `${entry.page} | ${entry.text.replace(/\n/g, '⏎')}`);

  return `páginas: ${pages}\n${lines.join('\n')}\n`;
}

describe('golden por familia', () => {
  it.each(Object.entries(FAMILIES))(
    '%s',
    async (name, data) => {
      const { pdf, texts } = await generateAndRecord(data, { copies: ['ORIGINAL'] });
      const actual = render(texts, pageCount(pdf));
      const file = new URL(`${name}.txt`, GOLDEN);

      if (process.env.UPDATE_GOLDEN) {
        mkdirSync(GOLDEN, { recursive: true });
        writeFileSync(file, actual);
      }

      expect(existsSync(file), `falta golden/${name}.txt: generalo con UPDATE_GOLDEN=1`).toBe(true);
      expect(actual).toBe(readFileSync(file, 'utf8'));
    },
    PDF_TIMEOUT,
  );
});
