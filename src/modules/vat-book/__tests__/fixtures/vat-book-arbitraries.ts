import * as fc from 'fast-check';

import type { StoredVoucherRecord } from '../../../vouchers/voucher-record-store';

import { storedExportRecord, storedRecord } from './vat-book-records';

/*
 * Comprobantes al azar que entran en el Libro IVA (fast-check), para los tests de propiedades. Todo ficticio: CUITs y
 * DNI inventados, CUIT de país de prueba.
 */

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

interface Currency {
  readonly cotizacion: string;
  readonly moneda: string;
}

/**
 * Una cotización entre `min` y `max` enteros, escrita con 6 decimales como la guarda ARCLI. Con `decimals` 2 (como
 * publica el BNA el dólar), los últimos cuatro son 0: así 1 de cada 10 importes cae justo en medio centavo.
 */
const quote = (min: number, max: number, decimals = 6) =>
  fc
    .tuple(fc.integer({ max, min }), fc.integer({ max: 10 ** decimals - 1, min: 0 }))
    .map(([units, fraction]) => `${units}.${String(fraction).padStart(decimals, '0').padEnd(6, '0')}`);

/** Pesos, o dólares con cualquier cotización que entra en el campo 18 (de 1 a 9999,999999). */
export const anyCurrency: fc.Arbitrary<Currency> = fc.oneof(
  fc.constant({ cotizacion: '1.000000', moneda: 'PES' }),
  quote(1, 9999).map((cotizacion) => ({ cotizacion, moneda: 'DOL' })),
);

/**
 * Monedas extranjeras de la tabla del Libro con cotizaciones del orden de las reales (dólar y euro de cuatro cifras,
 * real de tres, peso uruguayo y yuan de dos; el dólar también con 2 decimales), y también menores a 1 (yen, guaraní, peso chileno y colombiano), donde el
 * redondeo al centavo pesa más.
 */
export const foreignCurrency: fc.Arbitrary<Currency> = fc.oneof(
  quote(800, 2500).map((cotizacion) => ({ cotizacion, moneda: 'DOL' })),
  quote(800, 2500, 2).map((cotizacion) => ({ cotizacion, moneda: 'DOL' })),
  quote(900, 2800).map((cotizacion) => ({ cotizacion, moneda: '060' })),
  quote(150, 450).map((cotizacion) => ({ cotizacion, moneda: '012' })),
  quote(20, 60).map((cotizacion) => ({ cotizacion, moneda: '011' })),
  quote(100, 300).map((cotizacion) => ({ cotizacion, moneda: '064' })),
  quote(0, 0)
    .filter((cotizacion) => cotizacion !== '0.000000')
    .chain((cotizacion) => fc.constantFrom('019', '029', '033', '032').map((moneda) => ({ cotizacion, moneda }))),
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
export const abRecord = (currency: fc.Arbitrary<Currency>): fc.Arbitrary<StoredVoucherRecord> =>
  fc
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

/** Una E, NC E o ND E en esa moneda; de `currency` se toman solo las extranjeras. */
export const exportRecord = (currency: fc.Arbitrary<Currency>): fc.Arbitrary<StoredVoucherRecord> =>
  fc
    .record({
      currency: currency.filter(({ moneda }) => moneda !== 'PES'),
      fecha: day,
      receptorCuitPais: fc.stringMatching(/^5\d{10}$/),
      receptorNombre: name,
      tipo: fc.constantFrom(19, 20, 21),
      totalCentavos: amount,
      ...number,
    })
    .map(({ currency: money, ...fields }) => storedExportRecord({ ...fields, ...money }));
