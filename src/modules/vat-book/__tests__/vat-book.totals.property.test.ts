import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { StoredVoucherRecord, VoucherRecordStore } from '../../vouchers/voucher-record-store';
import { buildVatBook, type VatBookResult } from '../vat-book';

import { abRecord, exportRecord, foreignCurrency } from './fixtures/vat-book-arbitraries';
import { byteLines, field } from './fixtures/vat-book-lines';

/*
 * Los importes de un mes con comprobantes en moneda extranjera, en el archivo y en pesos.
 *
 * - En el archivo van en la moneda del comprobante, con el tipo de cambio en el campo 18: ahí no se redondea nada, y
 *   es lo que valida ARCA (campo 9 = la suma de los importes del comprobante, con el neto y el impuesto de sus
 *   alícuotas).
 * - En pesos están solo los totales que muestra ARCLI (texto y `--json`): cada importe pasado a pesos y redondeado al
 *   centavo. Que sumen igual que el total no puede depender de para qué lado redondea cada parte.
 */

const NOVEMBER = { desde: '2026-11-01', hasta: '2026-11-30', periodo: '2026-11' } as const;

/** Notas de crédito del libro (Tablas del Sistema): en el archivo van en positivo, en los totales restan. */
const CREDIT_NOTE_TYPES = new Set([3, 8, 21, 203, 208]);

/**
 * Un mes entero: cada comprobante, solo en su serie con el número 1 (un punto de venta por comprobante), y `ultimos`
 * consultado en diciembre dice que es el último. Así no hay huecos ni bordes sin confirmar, tampoco en la E.
 */
function completeMonth(
  records: readonly StoredVoucherRecord[],
): Pick<VoucherRecordStore, 'findByNumbers' | 'readPeriod'> {
  const month = records.map((record, index) => ({ ...record, numero: 1, puntoVenta: index + 1 }));

  return {
    findByNumbers: async () => [],
    readPeriod: async () => ({
      boundaries: [],
      lastNumbers: month.map(({ puntoVenta, tipo }) => ({
        consultadoEl: '2026-12-20T12:00:00.000Z',
        numero: 1,
        puntoVenta,
        tipo,
      })),
      records: month,
    }),
  };
}

async function book(records: readonly StoredVoucherRecord[]): Promise<Extract<VatBookResult, { kind: 'book' }>> {
  const result = await buildVatBook({
    findClient: async () => undefined,
    issuerIvaCondition: 'responsable-inscripto',
    period: NOVEMBER,
    store: completeMonth(records),
  });

  if (result.kind !== 'book') {
    throw new Error(`No armó el libro: ${JSON.stringify(result)}.`);
  }

  return result;
}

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
 * 18, 4 enteros y 6 decimales), redondeado al centavo. `half` dice si cayó justo en medio centavo.
 */
function toPesos(amount: number, rate: string): { readonly half: boolean; readonly value: number } {
  const micros = BigInt(amount) * BigInt(rate);
  const rest = micros % 1_000_000n;

  return { half: rest === 500_000n, value: Number((micros + 500_000n) / 1_000_000n) };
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
        const { files } = await book(records);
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
        const { exento, iva, neto, noGravado, total } = (await book(records)).summary.totales;

        expect(neto + iva + exento + noGravado).toBe(total);
      }),
      { numRuns: 200 },
    );
  });

  it('en pesos, el total, el exento y el no gravado son los del archivo por su tipo de cambio, con las notas restando', async () => {
    await fc.assert(
      fc.asyncProperty(foreignMonth, async (records) => {
        const { files, summary } = await book(records);
        const expected = { exento: 0, noGravado: 0, total: 0 };

        for (const line of byteLines(files.cbte)) {
          const cbte = cbteAmounts(line);
          const sign = CREDIT_NOTE_TYPES.has(cbte.tipo) ? -1 : 1;

          for (const key of ['exento', 'noGravado', 'total'] as const) {
            const pesos = toPesos(cbte[key], cbte.tipoDeCambio);

            // Justo en medio centavo, el redondeo de ARCLI (con decimales binarios) puede ir para abajo: queda afuera.
            fc.pre(!pesos.half);
            expected[key] += sign * pesos.value;
          }
        }

        const { exento, noGravado, total } = summary.totales;

        expect({ exento, noGravado, total }).toEqual(expected);
      }),
      { numRuns: 200 },
    );
  });
});
