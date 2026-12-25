import Big from 'big.js';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { resolveBillingInput } from '../../billing/billing.input';
import { BillingService } from '../../billing/billing.service';
import { BILLING_IVA_RATES } from '../../catalog/arca-codes';
import { arcliConfigSchema } from '../../config/config.schemas';
import { billingPdfVoucher, pdfVoucherData } from '../pdf-generation';

/** Con ítems, los renglones del PDF suman exacto lo que dice el comprobante, aunque el precio escrito lleve IVA. */

const NOW = new Date('2026-11-18T15:00:00.000Z');
const service = new BillingService({ clock: { now: () => NOW } });
const config = arcliConfigSchema.parse({
  cuit: '20111111112',
  emisor: { domicilio: 'Calle 123', inicioActividades: '20200301', razonSocial: 'Ana Gomez' },
  puntoVentaPorDefecto: 3,
});

const item = fc.record({
  cantidad: fc.integer({ max: 5_000_000, min: 1 }).map((units) => new Big(units).div(1000).toNumber()),
  descripcion: fc.constantFrom('Remera', 'Envío', 'Hora de trabajo'),
  precioUnitario: fc.integer({ max: 100_000_000, min: 0 }).map((cents) => new Big(cents).div(100).toNumber()),
});
const items = fc.array(item, { maxLength: 30, minLength: 1 });
const rate = fc.constantFrom(...BILLING_IVA_RATES);
const currency = fc.constantFrom({}, { codigoMoneda: 'USD', cotizacionMoneda: 1450.25 });

const sum = (values: readonly number[]) => values.reduce((total, value) => total.plus(value), new Big(0)).toNumber();
const gross = (written: ReadonlyArray<{ cantidad: number; precioUnitario: number }>) =>
  written.map(({ cantidad, precioUnitario }) =>
    new Big(cantidad).times(precioUnitario).round(2, Big.roundHalfUp).toNumber(),
  );

/** El comprobante y su PDF, desde lo que se escribe en `--cargar`. */
function issue(shortcut: 'fa' | 'fb' | 'fc' | 'fcea' | 'nca' | 'ra' | 'rb' | 'rc', file: object) {
  const { input } = resolveBillingInput({
    defaults: {},
    file: {
      cbu: shortcut === 'fcea' ? '0110599520000012345678' : undefined,
      concepto: 'servicios',
      ivaReceptor: 'responsable-inscripto',
      numeroDocumento: 30709965812,
      tipoDocumento: 'cuit',
      ...file,
    },
    now: NOW,
    shortcut,
  });
  const preview = service.preview({
    input,
    runtime: { cuit: 20111111112, environment: 'testing', pointOfSale: 3 },
  });
  const result = {
    ...preview,
    response: { ...preview.response, arcaNumber: 42, cae: '75123456789012', caeVencimiento: '20261128' },
  };

  return { payload: preview.payload, pdf: pdfVoucherData(billingPdfVoucher(result, input, config), config) };
}

describe('los renglones del PDF (propiedades)', () => {
  it('en B, C y los recibos cada uno es cantidad por el precio escrito y todos suman el total', async () => {
    await fc.assert(
      fc.property(
        fc.constantFrom('fb' as const, 'fc' as const, 'ra' as const, 'rb' as const, 'rc' as const),
        items,
        rate,
        currency,
        (shortcut, written, tasa, money) => {
          fc.pre(sum(gross(written)) > 0);

          const { payload, pdf } = issue(shortcut, {
            ...money,
            ...(shortcut.endsWith('c') ? {} : { alicuotaIva: tasa }),
            ...(shortcut.endsWith('b') ? { ivaReceptor: 'sujeto-exento' } : {}),
            items: written,
          });

          expect(pdf.items.map(({ precioUnitario }) => precioUnitario)).toEqual(
            written.map(({ precioUnitario }) => precioUnitario),
          );
          expect(pdf.items.map(({ subtotal }) => subtotal)).toEqual(gross(written));
          expect(sum(pdf.items.map(({ subtotal }) => subtotal))).toBe(payload.ImpTotal);
          expect(pdf.importeTotal).toBe(payload.ImpTotal);
        },
      ),
    );
  });

  it('en la A suman el neto que recibió ARCA, y cada uno queda a menos de un centavo por renglón del suyo', async () => {
    await fc.assert(
      fc.property(
        fc.constantFrom('fa' as const, 'fcea' as const),
        items,
        rate,
        currency,
        (shortcut, written, tasa, money) => {
          fc.pre(sum(gross(written)) > 0);

          const { payload, pdf } = issue(shortcut, { ...money, alicuotaIva: tasa, items: written });
          const subtotals = pdf.items.map(({ subtotal }) => subtotal);

          expect(sum(subtotals)).toBe(payload.ImpNeto);
          expect(pdf.importeNetoGravado).toBe(payload.ImpNeto);
          expect(sum([...subtotals, ...(pdf.iva ?? []).map(({ importe }) => importe)])).toBe(payload.ImpTotal);
          subtotals.forEach((subtotal, index) => {
            const exact = new Big(gross(written)[index] ?? 0).div(new Big(tasa).div(100).plus(1));

            expect(new Big(subtotal).minus(exact).abs().toNumber()).toBeLessThanOrEqual(0.01 * written.length);
          });
        },
      ),
    );
  });

  /** Los decimales con que se escribe un precio, sin los ceros de más. */
  const decimalsOf = (price: number) => new Big(price).toFixed().split('.')[1]?.length ?? 0;
  const cents = (quantity: number, price: Big | number) =>
    new Big(quantity).times(price).round(2, Big.roundHalfUp).toNumber();

  /** Hasta esta cantidad, 6 decimales alcanzan siempre: medio millonésimo por unidad es menos de medio centavo. */
  const EXACT_UP_TO = 10_000;
  const quantity = fc.oneof(
    fc.integer({ max: EXACT_UP_TO * 1000, min: 1 }).map((units) => new Big(units).div(1000).toNumber()),
    fc.integer({ max: 1_000_000, min: EXACT_UP_TO }),
    fc.constant(EXACT_UP_TO),
  );
  const manyUnits = fc.array(
    fc.record({
      cantidad: quantity,
      descripcion: fc.constant('Tornillo'),
      precioUnitario: fc.integer({ max: 10_000_000, min: 0 }).map((price) => new Big(price).div(100).toNumber()),
    }),
    { maxLength: 10, minLength: 1 },
  );

  it('en la A, cantidad por precio unitario da el renglón hasta 10.000 unidades, con los menos decimales posibles; con más, a centavos', async () => {
    await fc.assert(
      fc.property(fc.oneof(items, manyUnits), rate, (written, tasa) => {
        fc.pre(sum(gross(written)) > 0);

        const { pdf } = issue('fa', { alicuotaIva: tasa, items: written });

        for (const { cantidad, precioUnitario, subtotal } of pdf.items) {
          const decimals = decimalsOf(precioUnitario);

          expect(decimals).toBeLessThanOrEqual(6);

          if (cantidad > EXACT_UP_TO) {
            // Medio millonésimo por unidad, más el redondeo: 51 centavos con un millón de unidades.
            const difference = new Big(cents(cantidad, precioUnitario)).minus(subtotal).abs();

            expect(difference.toNumber()).toBeLessThanOrEqual(cantidad * 0.0000005 + 0.01);
            continue;
          }

          expect(cents(cantidad, precioUnitario)).toBe(subtotal);

          if (decimals > 2) {
            // Con un decimal menos, ni el precio más cercano por abajo ni el de arriba dan.
            const shorter = new Big(precioUnitario).round(decimals - 1, Big.roundDown);

            for (const price of [shorter, shorter.plus(new Big(10).pow(1 - decimals))]) {
              expect(cents(cantidad, price)).not.toBe(subtotal);
            }
          }
        }
      }),
    );
  });

  it.each([
    ['5000 a $ 12', { cantidad: 5000, precioUnitario: 12 }, 9.917356, 49_586.78],
    ['con 2 ya da', { cantidad: 2, precioUnitario: 121 }, 100, 200],
    ['una sola unidad', { cantidad: 1, precioUnitario: 12 }, 9.92, 9.92],
    [
      'menos de una unidad: el precio es el neto, no el que sale del renglón',
      { cantidad: 0.01, precioUnitario: 100 },
      82.64,
      0.83,
    ],
    ['tantas que ni con 6 da: el más cercano', { cantidad: 50_000, precioUnitario: 12 }, 9.917355, 495_867.77],
  ])('el precio unitario de la A: %s', (_, line, precioUnitario, subtotal) => {
    const { pdf } = issue('fa', { alicuotaIva: '21', items: [{ ...line, descripcion: 'Tornillo' }] });

    expect(pdf.items).toMatchObject([{ precioUnitario, subtotal }]);
  });

  it('el renglón que lleva los centavos del redondeo también va con el precio más cercano con 6', () => {
    const { pdf } = issue('fa', {
      alicuotaIva: '21',
      items: [
        ...['Remera', 'Media', 'Gorra'].map((descripcion) => ({ cantidad: 1, descripcion, precioUnitario: 0.33 })),
        { cantidad: 50_000, descripcion: 'Tornillo', precioUnitario: 12 },
      ],
    });

    // El suyo sería 495.867,77: lleva un centavo más.
    expect(pdf.items.at(-1)).toMatchObject({ precioUnitario: 9.917356, subtotal: 495_867.78 });
  });

  it('las notas A van como la factura', () => {
    const file = { alicuotaIva: '21', items: [{ cantidad: 5000, descripcion: 'Tornillo', precioUnitario: 12 }] };
    const { pdf } = issue('nca', { ...file, periodoAsociado: { desde: '01/10/2026', hasta: '31/10/2026' } });

    expect(pdf.items).toEqual(issue('fa', file).pdf.items);
  });

  it('solo un recibo con ítems escritos detalla su concepto', () => {
    const written = { items: [{ cantidad: 2, descripcion: 'Clase', precioUnitario: 100 }] };

    expect(issue('rc', written).pdf.conceptoDetallado).toBe(true);
    expect(issue('rc', { montoTotal: 200 }).pdf).not.toHaveProperty('conceptoDetallado');
    expect(issue('fc', written).pdf).not.toHaveProperty('conceptoDetallado');
  });

  it('un ítem sin cargo queda en 0, aunque sea el último', () => {
    const { pdf } = issue('fa', {
      alicuotaIva: '21',
      items: [
        { cantidad: 3, descripcion: 'Remera', precioUnitario: 0.35 },
        { cantidad: 7, descripcion: 'Media', precioUnitario: 0.33 },
        { cantidad: 1, descripcion: 'Bolsa', precioUnitario: 0 },
      ],
    });

    expect(pdf.items.at(-1)).toMatchObject({ precioUnitario: 0, subtotal: 0 });
  });
});
