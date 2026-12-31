import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { vatBookFiles } from '../vat-book.records';

import { abRecord, anyCurrency, exportRecord } from './fixtures/vat-book-arbitraries';
import { byteLines } from './fixtures/vat-book-lines';

/*
 * Para cualquier mes que entra en el libro: cada línea mide 266 o 62 bytes antes del CRLF (un nombre con cualquier
 * carácter no la alarga ni la corta) y hay tantas líneas de alícuotas como dice el campo 19 de cada comprobante.
 */

describe('vatBookFiles: propiedades', () => {
  it('266 y 62 bytes por línea antes del CRLF, y tantas alícuotas como suma el campo 19', async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.oneof(abRecord(anyCurrency), exportRecord(anyCurrency)), { maxLength: 12, minLength: 1 }),
        (records) => {
          const result = vatBookFiles(records);

          if (result.kind !== 'files') {
            throw new Error(`No generó los archivos: ${JSON.stringify(result.noRepresentables)}.`);
          }

          const cbte = byteLines(result.cbte);
          const alicuotas = byteLines(result.alicuotas);
          const declared = cbte.reduce((sum, line) => sum + Number(line.toString('latin1', 241, 242)), 0);

          expect(cbte).toHaveLength(records.length);
          expect(cbte.map((line) => line.length)).toEqual(records.map(() => 266));
          expect(alicuotas.map((line) => line.length)).toEqual(alicuotas.map(() => 62));
          expect(alicuotas).toHaveLength(declared);
        },
      ),
      { numRuns: 100 },
    );
  });
});
