import Big from 'big.js';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { ExportIssuedItem, ExportIssuedVoucher } from '../../export/export.types';
import type { IssuedVoucher } from '../voucher-history';
import {
  exportIssuedVoucherFromRecord,
  issuedVoucherFromRecord,
  recordFromExportIssuedVoucher,
  recordFromIssuedVoucher,
} from '../voucher-record.mapping';

/*
 * LIBRO-1 PR 1: lo que trae ARCA, pasado a registro y de vuelta, es lo mismo (diseño 2.2, "ida y vuelta sin
 * pérdida"). Así lo local se muestra igual que lo de ARCA. Importes con 2 decimales, cotización y cantidades con
 * hasta 6, fechas que existen.
 */

/** Pesos con centavos, de 0 a 10 billones: exactos en un double. */
const pesos = fc.integer({ max: 1_000_000_000_000_000, min: 0 }).map((cents) => new Big(cents).div(100).toNumber());
/** Hasta 6 decimales (cotización, cantidades, precios de la E), positivos. */
const sixDecimals = fc.integer({ max: 10_000_000_000_000, min: 1 }).map((micro) => new Big(micro).div(1e6).toNumber());
/** `yyyymmdd` de una fecha que existe. */
const arcaDate = fc
  .date({ max: new Date('2099-12-31T00:00:00.000Z'), min: new Date('2000-01-01T00:00:00.000Z'), noInvalidDate: true })
  .map((date) => date.toISOString().slice(0, 10).replaceAll('-', ''));
const cae = fc.stringMatching(/^\d{14}$/);
const text = fc.string({ maxLength: 30, minLength: 1 }).filter((value) => value.trim() === value && value !== '');
const optional = <T>(arbitrary: fc.Arbitrary<T>) => fc.option(arbitrary, { nil: undefined });

/** Sin las claves en `undefined`: `toEqual` las ignora igual, pero el contraejemplo se lee mejor. */
function defined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;
}

const issuedVoucher: fc.Arbitrary<IssuedVoucher> = fc
  .record({
    associatedPeriod: optional(fc.record({ from: arcaDate, to: arcaDate })),
    associatedVouchers: fc.array(
      fc
        .record({
          arcaType: fc.integer({ max: 999, min: 1 }),
          cuit: optional(fc.constant('20111111112')),
          date: optional(arcaDate),
          number: fc.integer({ max: 99_999_999, min: 1 }),
          pointOfSale: fc.integer({ max: 99_999, min: 1 }),
        })
        .map(defined),
      { maxLength: 3 },
    ),
    cae,
    caeExpiration: optional(arcaDate),
    concept: optional(fc.constantFrom(1, 2, 3)),
    currency: optional(fc.constantFrom('PES', 'DOL', '060')),
    date: arcaDate,
    documentNumber: fc.constantFrom(0, 20111111112, 30712345671),
    documentTypeCode: fc.constantFrom(80, 86, 96, 99),
    exchangeRate: optional(sixDecimals),
    exemptAmount: optional(pesos),
    ivaAliquots: fc.array(fc.record({ amount: pesos, base: pesos, id: fc.constantFrom(3, 4, 5, 6, 8, 9) }), {
      maxLength: 3,
    }),
    ivaAmount: pesos,
    netAmount: pesos,
    number: fc.integer({ max: 99_999_999, min: 1 }),
    observations: fc.array(text, { maxLength: 2 }),
    optionals: fc.array(fc.record({ id: fc.constantFrom('2101', '2102', '22', '27'), value: text }), {
      maxLength: 3,
    }),
    paymentDueDate: optional(arcaDate),
    receiverIvaConditionCode: optional(fc.integer({ max: 16, min: 1 })),
    result: optional(fc.constantFrom('A', 'O')),
    sameCurrency: optional(fc.boolean()),
    serviceFrom: optional(arcaDate),
    serviceTo: optional(arcaDate),
    taxes: fc.array(
      fc
        .record({
          amount: pesos,
          base: pesos,
          description: optional(text),
          id: fc.integer({ max: 99, min: 1 }),
          rate: fc.integer({ max: 10_000, min: 0 }).map((hundredths) => hundredths / 100),
        })
        .map(defined),
      { maxLength: 3 },
    ),
    taxesAmount: optional(pesos),
    total: pesos,
    untaxedAmount: optional(pesos),
  })
  .map((voucher) => ({ ...defined(voucher), emissionType: 'CAE' as const }));

const exportItem: fc.Arbitrary<ExportIssuedItem> = fc
  .record({
    code: optional(text),
    description: text,
    discount: pesos,
    quantity: sixDecimals,
    total: pesos,
    unit: fc.integer({ max: 99, min: 0 }),
    unitPrice: sixDecimals,
  })
  .map(defined);

const exportIssuedVoucher: fc.Arbitrary<ExportIssuedVoucher> = fc
  .record({
    activities: fc.array(fc.integer({ max: 999_999, min: 1 }), { maxLength: 3 }),
    arcaType: fc.constantFrom(19, 20, 21),
    associatedVoucher: optional(
      fc.record({
        arcaType: fc.constantFrom(19, 20, 21),
        cuit: fc.constant(20111111112),
        number: fc.integer({ max: 99_999_999, min: 1 }),
        pointOfSale: fc.integer({ max: 99_999, min: 1 }),
      }),
    ),
    cae,
    caeExpiration: optional(arcaDate),
    clientAddress: text,
    clientCountryCuit: optional(fc.constantFrom(50000000016, 55000000018)),
    clientName: text,
    clientTaxId: optional(text),
    commercialObservations: optional(text),
    currencyCode: fc.constantFrom('DOL', '060', 'PES'),
    date: arcaDate,
    destinationCountry: fc.integer({ max: 999, min: 100 }),
    exchangeRate: sixDecimals,
    exportType: fc.constantFrom(1 as const, 2 as const, 4 as const),
    incoterm: optional(fc.constantFrom('FOB', 'CIF', 'EXW')),
    incotermDescription: optional(text),
    items: fc.array(exportItem, { maxLength: 3 }),
    language: optional(fc.constantFrom(1, 2, 3)),
    number: fc.integer({ max: 99_999_999, min: 1 }),
    observations: optional(text),
    paymentDate: optional(arcaDate),
    paymentTerms: optional(text),
    pointOfSale: fc.integer({ max: 99_999, min: 1 }),
    printedNames: optional(
      fc.record({
        associatedDate: arcaDate,
        country: text,
        countryCuit: text,
        currency: text,
        units: fc.constant({ 7: 'unidades' }),
      }),
    ),
    result: optional(fc.constant('A')),
    sameCurrency: optional(fc.boolean()),
    total: pesos,
  })
  .map(defined);

describe('mapeos de LIBRO-1: ida y vuelta (propiedades)', () => {
  it('IssuedVoucher → registro → IssuedVoucher da lo mismo', async () => {
    await fc.assert(
      fc.property(
        issuedVoucher,
        fc.integer({ max: 999, min: 1 }),
        fc.integer({ max: 99_999, min: 1 }),
        (voucher, tipo, puntoVenta) => {
          const record = recordFromIssuedVoucher(voucher, { puntoVenta, tipo });

          expect(record).toMatchObject({ fuente: 'arca', puntoVenta, servicio: 'wsfe', tipo });
          // El tipo de emisión no se guarda (solo se guarda el CAE): no se compara.
          expect({ ...(record && issuedVoucherFromRecord(record)), emissionType: undefined }).toEqual({
            ...voucher,
            emissionType: undefined,
          });
        },
      ),
      { numRuns: 200, seed: 20261130 },
    );
  });

  it('ExportIssuedVoucher → registro → ExportIssuedVoucher da lo mismo', async () => {
    await fc.assert(
      fc.property(exportIssuedVoucher, (voucher) => {
        const record = recordFromExportIssuedVoucher(voucher, {
          puntoVenta: voucher.pointOfSale,
          tipo: voucher.arcaType,
        });

        expect(record).toMatchObject({ fuente: 'arca', servicio: 'wsfex' });
        expect(record && exportIssuedVoucherFromRecord(record)).toEqual(voucher);
      }),
      { numRuns: 200, seed: 20261131 },
    );
  });

  // Los centavos del registro son la suma exacta: total en pesos × 100 sin errores de double.
  it('los centavos son enteros exactos y la cotización tiene 6 decimales', async () => {
    await fc.assert(
      fc.property(issuedVoucher, (voucher) => {
        const record = recordFromIssuedVoucher(voucher, { puntoVenta: 1, tipo: 11 });

        expect(record?.totalCentavos).toBe(new Big(voucher.total).times(100).toNumber());
        expect(Number.isSafeInteger(record?.totalCentavos)).toBe(true);
        if (voucher.exchangeRate !== undefined) {
          expect(record?.cotizacion).toBe(new Big(voucher.exchangeRate).toFixed(6));
        }
      }),
      { numRuns: 200, seed: 20261132 },
    );
  });
});
