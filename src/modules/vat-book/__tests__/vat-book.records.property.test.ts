import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { StoredVoucherRecord } from '../../vouchers/voucher-record-store';
import { vatBookFiles } from '../vat-book.records';

import { storedExportRecord, storedRecord } from './fixtures/vat-book-records';

/*
 * Para cualquier mes que entra en el libro: cada línea mide 266 o 62 bytes antes del CRLF (un nombre con cualquier
 * carácter no la alarga ni la corta) y hay tantas líneas de alícuotas como dice el campo 19 de cada comprobante.
 */

/** Las líneas del archivo en bytes, sin el CRLF; tira si el archivo no termina en CRLF. */
function byteLines(file: Buffer): Buffer[] {
  const result: Buffer[] = [];
  let start = 0;

  for (let index = 0; index < file.length - 1; index += 1) {
    if (file[index] === 0x0d && file[index + 1] === 0x0a) {
      result.push(file.subarray(start, index));
      start = index + 2;
      index += 1;
    }
  }

  if (start !== file.length) {
    throw new Error('El archivo no termina en CRLF.');
  }

  return result;
}

const AB_TYPES = [1, 2, 3, 4, 6, 7, 8, 9, 201, 202, 203, 206, 207, 208] as const;
const IVA_IDS = [3, 4, 5, 6, 8, 9] as const;
const amount = fc.integer({ max: 1_000_000_000, min: 0 });

/** Cualquier nombre que no quede vacío: una letra y después cualquier cosa, también fuera de Latin-1 y de más de 30. */
const name = fc.string({ maxLength: 60, unit: 'binary' }).map((rest) => `N${rest}`);

const receiver = fc.oneof(
  fc.constant({ receptorNumeroDocumento: '0', receptorTipoDocumento: 99 }),
  fc
    .tuple(fc.stringMatching(/^(20|23|27|30|33)\d{9}$/), name)
    .map(([cuit, receptorNombre]) => ({ receptorNombre, receptorNumeroDocumento: cuit, receptorTipoDocumento: 80 })),
  fc.tuple(fc.integer({ max: 99_999_999, min: 1_000_000 }), name).map(([dni, receptorNombre]) => ({
    receptorNombre,
    receptorNumeroDocumento: String(dni),
    receptorTipoDocumento: 96,
  })),
);

const currency = fc.oneof(
  fc.constant({ cotizacion: '1.000000', moneda: 'PES' }),
  fc
    .tuple(fc.integer({ max: 9999, min: 1 }), fc.integer({ max: 999_999, min: 0 }))
    .map(([units, micros]) => ({ cotizacion: `${units}.${String(micros).padStart(6, '0')}`, moneda: 'DOL' })),
);

/** Hasta tres alícuotas distintas, con el IVA menor o igual que su base. */
const aliquots = fc
  .uniqueArray(fc.record({ alicuotaId: fc.constantFrom(...IVA_IDS), base: amount, tax: amount }), {
    maxLength: 3,
    selector: (row) => row.alicuotaId,
  })
  .map((rows) =>
    rows.map(({ alicuotaId, base, tax }) => ({ alicuotaId, baseCentavos: base, importeCentavos: Math.min(tax, base) })),
  );

const number = { numero: fc.integer({ max: 99_999_999, min: 1 }), puntoVenta: fc.integer({ max: 9997, min: 1 }) };
const day = fc.integer({ max: 30, min: 1 }).map((value) => `2026-11-${String(value).padStart(2, '0')}`);

/**
 * Si el código de operación sale de la fuente: hay IVA gravado, o solo 0 % sin neto y con exento o no gravado. Una
 * fila del 0 % con neto, o nada, no tiene código y no se escribe (`sin-codigo-de-operacion`).
 */
const hasOperationCode = ({
  alicuotasIva,
  exentoCentavos,
  noGravadoCentavos,
}: {
  alicuotasIva: readonly { alicuotaId: number; baseCentavos: number }[];
  exentoCentavos: number;
  noGravadoCentavos: number;
}) =>
  alicuotasIva.some((row) => row.alicuotaId !== 3) ||
  (alicuotasIva.every((row) => row.baseCentavos === 0) && exentoCentavos + noGravadoCentavos > 0);

/** Una A, B, FCE A/B o recibo, con el total igual a la suma de sus partes y un código de operación. */
const abRecord = fc
  .record({
    alicuotasIva: aliquots,
    currency,
    exentoCentavos: amount,
    fecha: day,
    noGravadoCentavos: amount,
    receiver,
    tipo: fc.constantFrom(...AB_TYPES),
    ...number,
  })
  .filter(hasOperationCode)
  .map(({ alicuotasIva, currency: money, receiver: buyer, ...rest }): StoredVoucherRecord => {
    const netoCentavos = alicuotasIva.reduce((sum, row) => sum + row.baseCentavos, 0);
    const ivaCentavos = alicuotasIva.reduce((sum, row) => sum + row.importeCentavos, 0);

    return storedRecord({
      ...rest,
      ...money,
      ...buyer,
      alicuotasIva,
      ivaCentavos,
      netoCentavos,
      totalCentavos: netoCentavos + ivaCentavos + rest.exentoCentavos + rest.noGravadoCentavos,
    });
  });

/** Una E, NC E o ND E en dólares. */
const exportRecord = fc
  .record({
    cotizacion: currency.map(({ cotizacion }) => cotizacion),
    fecha: day,
    receptorCuitPais: fc.stringMatching(/^5\d{10}$/),
    receptorNombre: name,
    tipo: fc.constantFrom(19, 20, 21),
    totalCentavos: amount,
    ...number,
  })
  .map((fields) => storedExportRecord(fields));

describe('vatBookFiles: propiedades', () => {
  it('266 y 62 bytes por línea antes del CRLF, y tantas alícuotas como suma el campo 19', async () => {
    fc.assert(
      fc.property(fc.array(fc.oneof(abRecord, exportRecord), { maxLength: 12, minLength: 1 }), (records) => {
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
      }),
      { numRuns: 100 },
    );
  });
});
