import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { buildArcaQrUrl, generateInvoicePdf } from '../index.js';
import { qrMatrix } from '../qr.js';

import { FAMILIES } from './fixtures.js';
import { drawnQr, type ReadPdf, readPdf } from './read-pdf.js';

/**
 * Una prueba golden por familia: el texto del PDF terminado, página por página y en el orden en que se dibuja, contra
 * el archivo de `golden/`, y el QR dibujado contra el del comprobante. Compara texto y estructura, no bytes (el PDF
 * lleva la fecha de creación). Para regenerarlos después de un cambio buscado:
 * `UPDATE_GOLDEN=1 bun run test packages/pdf`, y revisar el diff.
 */
const GOLDEN = new URL('./golden/', import.meta.url);
const PDF_TIMEOUT = 30_000;

function render({ pages, texts }: ReadPdf): string {
  return `páginas: ${pages}\n${texts.map((entry) => `${entry.page} | ${entry.text}`).join('\n')}\n`;
}

describe('golden por familia', () => {
  it.each(Object.entries(FAMILIES))(
    '%s',
    async (name, data) => {
      const pdf = readPdf(await generateInvoicePdf(data, { copies: ['ORIGINAL'] }));
      const actual = render(pdf);
      const file = new URL(`${name}.txt`, GOLDEN);

      if (process.env.UPDATE_GOLDEN) {
        mkdirSync(GOLDEN, { recursive: true });
        writeFileSync(file, actual);
      }

      expect(existsSync(file), `falta golden/${name}.txt: generalo con UPDATE_GOLDEN=1`).toBe(true);
      expect(actual).toBe(readFileSync(file, 'utf8'));
      expect(drawnQr(pdf, 1)).toEqual(qrMatrix(buildArcaQrUrl(data)));
    },
    PDF_TIMEOUT,
  );
});
