import { describe, expect, it } from 'vitest';

import { novemberBook } from './fixtures/vat-book-month';
import { storedExportRecord, storedRecord } from './fixtures/vat-book-records';

/*
 * Los totales en pesos del libro (texto y `--json`) con comprobantes en moneda extranjera: el medio centavo exacto y
 * el centavo que sobra al redondear cada parte. Los importes de `totales` van en centavos.
 */

const dollars = (cotizacion: string) => ({ cotizacion, moneda: 'DOL' });

/** Una Factura A en dólares sin IVA: solo exento y no gravado, sin neto. */
const exemptInvoice = (exentoCentavos: number, noGravadoCentavos: number, cotizacion: string) =>
  storedRecord({
    ...dollars(cotizacion),
    alicuotasIva: [],
    exentoCentavos,
    ivaCentavos: 0,
    netoCentavos: 0,
    noGravadoCentavos,
    tipo: 1,
    totalCentavos: exentoCentavos + noGravadoCentavos,
  });

describe('totales en pesos del Libro IVA', () => {
  it('USD 0,45 a 1450,10 son $ 652,55: el medio centavo exacto redondea para arriba', async () => {
    const { totales } = (await novemberBook([exemptInvoice(45, 0, '1450.100000')])).summary;

    expect(totales).toEqual({ exento: 65_255, iva: 0, neto: 0, noGravado: 0, total: 65_255 });
  });

  it('sin neto, el neto en pesos es 0: el centavo que sobra va a la parte que más cerca quedó de redondear', async () => {
    // USD 0,01 exento + USD 0,01 no gravado a 1450,50: cada uno es $ 14,505 y el total $ 29,01.
    const { totales } = (await novemberBook([exemptInvoice(1, 1, '1450.500000')])).summary;

    expect(totales).toEqual({ exento: 1451, iva: 0, neto: 0, noGravado: 1450, total: 2901 });
  });

  it('el IVA es su conversión directa, como en el Portal; el neto se queda con el centavo del redondeo', async () => {
    // USD 1.000 + 21 % a 1452,123456: total $ 1.757.069,38176 e IVA $ 304.945,92576. Cada parte por su lado daría
    // neto $ 1.452.123,46 e IVA $ 304.945,93, un centavo más que el total: lo pierde el neto, no el IVA.
    const invoice = storedRecord({
      ...dollars('1452.123456'),
      alicuotasIva: [{ alicuotaId: 5, baseCentavos: 100_000, importeCentavos: 21_000 }],
      ivaCentavos: 21_000,
      netoCentavos: 100_000,
      totalCentavos: 121_000,
    });
    const { totales } = (await novemberBook([invoice])).summary;

    expect(totales).toEqual({ exento: 0, iva: 30_494_593, neto: 145_212_345, noGravado: 0, total: 175_706_938 });
  });

  it('una nota de crédito resta lo mismo que suma su factura', async () => {
    const invoice = exemptInvoice(1, 1, '1450.500000');
    const note = { ...exemptInvoice(1, 1, '1450.500000'), tipo: 3 };
    const { totales } = (await novemberBook([invoice, note])).summary;

    expect(totales).toEqual({ exento: 0, iva: 0, neto: 0, noGravado: 0, total: 0 });
  });

  it('en pesos, cada importe pasa tal cual', async () => {
    const pesos = storedRecord({
      alicuotasIva: [{ alicuotaId: 5, baseCentavos: 1_000_001, importeCentavos: 210_000 }],
      ivaCentavos: 210_000,
      netoCentavos: 1_000_001,
      totalCentavos: 1_210_001,
    });
    const { totales } = (await novemberBook([pesos])).summary;

    expect(totales).toEqual({ exento: 0, iva: 210_000, neto: 1_000_001, noGravado: 0, total: 1_210_001 });
  });

  it('una E en dólares va entera al neto, con el medio centavo para arriba', async () => {
    const exportInvoice = storedExportRecord({ ...dollars('1450.100000'), totalCentavos: 85 });
    const { totales } = (await novemberBook([exportInvoice])).summary;

    expect(totales).toEqual({ exento: 0, iva: 0, neto: 123_259, noGravado: 0, total: 123_259 });
  });
});
