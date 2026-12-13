import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { StoredVoucherRecord } from '../../vouchers/voucher-record-store';

import { abRecord, exportRecord, foreignCurrency } from './fixtures/vat-book-arbitraries';
import { byteLines, field } from './fixtures/vat-book-lines';
import { novemberBook } from './fixtures/vat-book-month';

/*
 * Los importes de un mes con comprobantes en moneda extranjera, en el archivo y en pesos.
 *
 * - En el archivo van en la moneda del comprobante, con el tipo de cambio en el campo 18: ahí no se redondea nada, y
 *   es lo que valida ARCA (campo 9 = la suma de los importes del comprobante, con el neto y el impuesto de sus
 *   alícuotas).
 * - En pesos están solo los totales que muestra ARCLI (texto y `--json`): cada importe pasado a pesos y redondeado al
 *   centavo. Que sumen igual que el total no puede depender de para qué lado redondea cada parte.
 */

/** Notas de crédito del libro (Tablas del Sistema): en el archivo van en positivo, en los totales restan. */
const CREDIT_NOTE_TYPES = new Set([3, 8, 21, 203, 208]);

const PESOS = { cotizacion: '1.000000', moneda: 'PES' };

/** Un mes con al menos un comprobante en moneda extranjera; puede tener también en pesos. */
const foreignMonth = fc
  .tuple(
    fc.oneof(abRecord(foreignCurrency), exportRecord(foreignCurrency)),
    fc.array(fc.oneof(abRecord(foreignCurrency), exportRecord(foreignCurrency), abRecord(fc.constant(PESOS))), {
      maxLength: 11,
    }),
  )
  .map(([first, rest]) => [first, ...rest]);

/** Un importe de 15 posiciones (13 enteros y 2 decimales) en centavos. */
const centavos = (text: string) => Number(text);

/**
 * Un importe del archivo pasado a pesos, sin decimales binarios: centavos × tipo de cambio (los 10 dígitos del campo
 * 18, 4 enteros y 6 decimales), redondeado al centavo con el medio centavo para arriba.
 */
function toPesos(amount: number, rate: string): number {
  return Number((BigInt(amount) * BigInt(rate) + 500_000n) / 1_000_000n);
}

/** Una A o B sin alícuotas: solo exento y no gravado (al menos uno, para que tenga código de operación). */
function withoutTaxedAmounts(record: StoredVoucherRecord): StoredVoucherRecord {
  const exentoCentavos = record.exentoCentavos ?? 0;
  const noGravadoCentavos = (record.noGravadoCentavos ?? 0) || (exentoCentavos === 0 ? 1 : 0);

  return {
    ...record,
    alicuotasIva: [],
    exentoCentavos,
    ivaCentavos: 0,
    netoCentavos: 0,
    noGravadoCentavos,
    totalCentavos: exentoCentavos + noGravadoCentavos,
  };
}

/** Los campos de importe de una línea del CBTE (posiciones del diseño de registro, Anexo I). */
function cbteAmounts(line: Buffer) {
  return {
    cantidadAlicuotas: Number(field(line, 242, 242)),
    clave: field(line, 9, 36),
    exento: centavos(field(line, 154, 168)), // 12
    noGravado: centavos(field(line, 124, 138)), // 10
    otrosTributos: [
      field(line, 139, 153), // 11 percepción a no categorizados
      field(line, 169, 183), // 13 percepciones nacionales
      field(line, 184, 198), // 14 ingresos brutos
      field(line, 199, 213), // 15 municipales
      field(line, 214, 228), // 16 impuestos internos
      field(line, 244, 258), // 21 otros tributos
    ].map(centavos),
    tipo: Number(field(line, 9, 11)),
    tipoDeCambio: field(line, 232, 241), // 18
    total: centavos(field(line, 109, 123)), // 9
  };
}

describe('Libro IVA en moneda extranjera: los importes cierran', () => {
  it('en el archivo, el total de cada comprobante es la suma de sus importes y de sus alícuotas, como valida ARCA', async () => {
    await fc.assert(
      fc.asyncProperty(foreignMonth, async (records) => {
        const { files } = await novemberBook(records);
        const alicuotas = byteLines(files.alicuotas).map((line) => ({
          clave: field(line, 1, 28),
          impuesto: centavos(field(line, 48, 62)), // 6
          neto: centavos(field(line, 29, 43)), // 4
        }));

        for (const line of byteLines(files.cbte)) {
          const cbte = cbteAmounts(line);
          const own = alicuotas.filter(({ clave }) => clave === cbte.clave);
          const parts =
            cbte.noGravado +
            cbte.exento +
            cbte.otrosTributos.reduce((sum, value) => sum + value, 0) +
            own.reduce((sum, { impuesto, neto }) => sum + neto + impuesto, 0);

          expect(own).toHaveLength(cbte.cantidadAlicuotas);
          expect({ clave: cbte.clave, total: parts }).toEqual({ clave: cbte.clave, total: cbte.total });
        }
      }),
      { numRuns: 100 },
    );
  });

  it('en pesos, neto + IVA + exento + no gravado da el total, aunque cada parte redondee para otro lado', async () => {
    await fc.assert(
      fc.asyncProperty(foreignMonth, async (records) => {
        const { exento, iva, neto, noGravado, total } = (await novemberBook(records)).summary.totales;

        expect(neto + iva + exento + noGravado).toBe(total);
      }),
      { numRuns: 200 },
    );
  });

  it('en pesos, el total y el IVA son los del archivo por su tipo de cambio, con el medio centavo para arriba y las notas restando', async () => {
    await fc.assert(
      fc.asyncProperty(foreignMonth, async (records) => {
        const { files, summary } = await novemberBook(records);
        const taxes = byteLines(files.alicuotas).map((line) => ({
          clave: field(line, 1, 28),
          impuesto: centavos(field(line, 48, 62)), // 6
        }));
        const expected = { iva: 0, total: 0 };

        for (const line of byteLines(files.cbte)) {
          const cbte = cbteAmounts(line);
          const sign = CREDIT_NOTE_TYPES.has(cbte.tipo) ? -1 : 1;
          const iva = taxes
            .filter(({ clave }) => clave === cbte.clave)
            .reduce((sum, { impuesto }) => sum + impuesto, 0);

          expected.iva += sign * toPesos(iva, cbte.tipoDeCambio);
          expected.total += sign * toPesos(cbte.total, cbte.tipoDeCambio);
        }

        expect({ iva: summary.totales.iva, total: summary.totales.total }).toEqual(expected);
      }),
      { numRuns: 200 },
    );
  });

  it('en pesos, el exento y el no gravado quedan a menos de un centavo por comprobante de su conversión', async () => {
    await fc.assert(
      fc.asyncProperty(foreignMonth, async (records) => {
        const { files, summary } = await novemberBook(records);
        const lines = byteLines(files.cbte);
        const expected = { exento: 0, noGravado: 0 };

        for (const line of lines) {
          const cbte = cbteAmounts(line);
          const sign = CREDIT_NOTE_TYPES.has(cbte.tipo) ? -1 : 1;

          expected.exento += sign * toPesos(cbte.exento, cbte.tipoDeCambio);
          expected.noGravado += sign * toPesos(cbte.noGravado, cbte.tipoDeCambio);
        }

        // El centavo que sobra al redondear cada parte va a una sola: a lo sumo uno por comprobante.
        expect(Math.abs(summary.totales.exento - expected.exento)).toBeLessThanOrEqual(lines.length);
        expect(Math.abs(summary.totales.noGravado - expected.noGravado)).toBeLessThanOrEqual(lines.length);
      }),
      { numRuns: 200 },
    );
  });

  it('sin neto ni IVA en ningún comprobante, el neto y el IVA en pesos son 0', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(abRecord(foreignCurrency).map(withoutTaxedAmounts), { minLength: 1, maxLength: 12 }),
        async (records) => {
          const { iva, neto } = (await novemberBook(records)).summary.totales;

          expect({ iva, neto }).toEqual({ iva: 0, neto: 0 });
        },
      ),
      { numRuns: 200 },
    );
  });
});
