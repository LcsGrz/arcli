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
function issue(shortcut: 'fa' | 'fb' | 'fc' | 'fcea' | 'ra', file: object) {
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
  it('en B y C cada uno es cantidad por precio y todos suman el total', async () => {
    await fc.assert(
      fc.property(
        fc.constantFrom('fb' as const, 'fc' as const),
        items,
        rate,
        currency,
        (shortcut, written, tasa, money) => {
          fc.pre(sum(gross(written)) > 0);

          const { payload, pdf } = issue(shortcut, {
            ...money,
            ...(shortcut === 'fb' ? { alicuotaIva: tasa, ivaReceptor: 'sujeto-exento' } : {}),
            items: written,
          });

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
        fc.constantFrom('fa' as const, 'fcea' as const, 'ra' as const),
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
