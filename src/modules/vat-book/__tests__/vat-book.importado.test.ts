import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { StoredVoucherRecord } from '../../vouchers/voucher-record-store';
import { checkVatBookCompleteness } from '../vat-book.completeness';
import { vatBookRecord } from '../vat-book.records';

import { abRecord } from './fixtures/vat-book-arbitraries';
import { storedExportRecord, storedRecord } from './fixtures/vat-book-records';

/*
 * La suma que decide si una A o B importada entra en el libro sin el detalle de ARCA. Las líneas y lo que falta se
 * controlan juntos: si no coinciden, el libro sale incompleto o frena sin decir por qué.
 */

/** El comprobante como lo deja importar un archivo: con sus importes y sin saber si el detalle está entero. */
function imported(record: StoredVoucherRecord): StoredVoucherRecord {
  const copy = { ...record, fuente: 'importado' };
  delete (copy as { detalleCompleto?: boolean }).detalleCompleto;

  return copy;
}

/** Los números que `checkVatBookCompleteness` manda a completar. */
function missingDetail(record: StoredVoucherRecord): number[] {
  const result = checkVatBookCompleteness({
    boundaries: [],
    environment: 'produccion',
    lastNumbers: [],
    periodo: { desde: '2026-11-01', hasta: '2026-11-30' },
    records: [record],
  });

  return result.completo ? [] : result.sinDetalle.map(({ numero }) => numero);
}

/** Con el total en 0, la suma no prueba nada: ese frena. */
const anyInvoice = abRecord(fc.constant({ cotizacion: '1.000000', moneda: 'PES' })).filter(
  ({ totalCentavos }) => totalCentavos !== 0,
);

describe('una A o B importada que cierra', () => {
  it('cualquiera: las mismas líneas que con el detalle completo, y no falta su detalle', async () => {
    await fc.assert(
      fc.property(anyInvoice, (record) => {
        expect(vatBookRecord(imported(record))).toEqual(vatBookRecord(record));
        expect(missingDetail(imported(record))).toEqual([]);
      }),
      { numRuns: 50 },
    );
  });

  it('un importe sin guardar vale 0', () => {
    const record = storedRecord({ fecha: '2026-11-10', numero: 101, tipo: 1 });
    const copy: Partial<Record<keyof StoredVoucherRecord, unknown>> = imported(record);
    delete copy.exentoCentavos;
    delete copy.noGravadoCentavos;
    delete copy.tributosCentavos;

    expect(vatBookRecord(copy as unknown as StoredVoucherRecord)).toEqual(vatBookRecord(record));
  });
});

describe('una A importada a 1 centavo de cerrar', () => {
  // $ 10.000 + 21 % en dos filas, con exento, no gravado y tributos en 0.
  const rows = (base: number, iva: number) => [
    { alicuotaId: 5, baseCentavos: 600_000 + base, importeCentavos: 126_000 + iva },
    { alicuotaId: 4, baseCentavos: 400_000, importeCentavos: 84_000 },
  ];

  it.each([
    ['las bases, 1 más que el neto', { alicuotasIva: rows(1, 0) }],
    ['las bases, 1 menos que el neto', { alicuotasIva: rows(-1, 0) }],
    ['los importes, 1 más que el IVA', { alicuotasIva: rows(0, 1) }],
    ['los importes, 1 menos que el IVA', { alicuotasIva: rows(0, -1) }],
    ['las bases y los importes, compensados', { alicuotasIva: rows(1, -1) }],
    ['el total, 1 más que la suma', { totalCentavos: 1_210_001 }],
    ['el total, 1 menos que la suma', { totalCentavos: 1_209_999 }],
  ])('%s: sin detalle, en las líneas y en lo que falta', (_name, changes) => {
    const record = imported(
      storedRecord({ alicuotasIva: rows(0, 0), fecha: '2026-11-10', numero: 101, tipo: 1, ...changes }),
    );

    expect(vatBookRecord(record)).toEqual({ kind: 'unrepresentable', motivo: 'sin-detalle' });
    expect(missingDetail(record)).toEqual([101]);
  });
});

it('una E importada necesita el detalle, aunque la suma dé el total', () => {
  const record = imported(
    storedExportRecord({ exentoCentavos: 100_000, fecha: '2026-11-10', numero: 31, totalCentavos: 100_000 }),
  );

  expect(vatBookRecord(record)).toEqual({ kind: 'unrepresentable', motivo: 'sin-detalle' });
  expect(missingDetail(record)).toEqual([31]);
});
