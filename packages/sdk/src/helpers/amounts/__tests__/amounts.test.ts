import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { ArcaError } from '../../../arca/transport/errors.js';
import { type AlicuotaIva, calcularImportes, type VentaConIva } from '../amounts.js';

const invoice = (items: VentaConIva['items'], extra: Partial<VentaConIva> = {}) =>
  calcularImportes({ items, letra: 'A', preciosConIva: true, ...extra });

describe('los importes de una venta', () => {
  it('con el IVA adentro: el total es lo que se cobra', () => {
    expect(invoice([{ cantidad: 2, iva: 21, precio: '60.50' }])).toEqual({
      alicuotas: [{ importe: 21, iva: 21, neto: 100 }],
      exento: 0,
      items: [121],
      iva: 21,
      neto: 100,
      noGravado: 0,
      total: 121,
    });
  });

  it('sin el IVA: se suma', () => {
    expect(invoice([{ iva: 10.5, precio: 1000 }], { preciosConIva: false })).toMatchObject({
      iva: 105,
      neto: 1000,
      total: 1105,
    });
  });

  it('varias alícuotas, exento y no gravado, cada uno en su lugar', () => {
    const result = invoice([
      { iva: 21, precio: 121 },
      { iva: 'exento', precio: 50 },
      { iva: 10.5, precio: 110.5 },
      { iva: 'no gravado', precio: 30 },
      { iva: 21, precio: 242 },
      { iva: 0, precio: 10 },
    ]);

    expect(result.alicuotas).toEqual([
      { importe: 0, iva: 0, neto: 10 },
      { importe: 10.5, iva: 10.5, neto: 100 },
      { importe: 63, iva: 21, neto: 300 },
    ]);
    expect(result).toMatchObject({ exento: 50, iva: 73.5, neto: 410, noGravado: 30, total: 563.5 });
  });

  it('el IVA se calcula una vez por alícuota, no por ítem', () => {
    const items = Array.from({ length: 10 }, () => ({ iva: 21, precio: 0.03 }) as const);

    // Por ítem daría 0 de cada uno.
    expect(invoice(items, { preciosConIva: false })).toMatchObject({ iva: 0.06, neto: 0.3 });
    expect(invoice([{ iva: 21, precio: 0.01 }], { preciosConIva: false })).toMatchObject({ iva: 0, total: 0.01 });
  });

  it('en una C todo es neto', () => {
    expect(calcularImportes({ items: [{ cantidad: 3, precio: 500 }], letra: 'C' })).toEqual({
      alicuotas: [],
      exento: 0,
      items: [1500],
      iva: 0,
      neto: 1500,
      noGravado: 0,
      total: 1500,
    });
  });
});

describe('los descuentos', () => {
  it('por ítem, en porcentaje o en pesos', () => {
    const { items, total } = invoice([
      { descuento: { porcentaje: 10 }, iva: 21, precio: 200 },
      { cantidad: 2, descuento: { importe: '50' }, iva: 21, precio: 100 },
    ]);

    expect(items).toEqual([180, 150]);
    expect(total).toBe(330);
  });

  it('sobre el total, repartido entre las alícuotas según lo que pesan', () => {
    const result = invoice(
      [
        { iva: 21, precio: 300 },
        { iva: 'exento', precio: 100 },
      ],
      { descuento: { importe: 100 } },
    );

    expect(result).toMatchObject({ exento: 75, items: [300, 100], total: 300 });
    expect(result.iva + result.neto).toBe(225);
  });

  it('un centavo que no se puede repartir va a una sola parte', () => {
    const items = [
      { iva: 21, precio: 10 },
      { iva: 'exento', precio: 10 },
      { iva: 'no gravado', precio: 10 },
    ] as const;

    expect(invoice(items, { descuento: { importe: 0.01 } }).total).toBe(29.99);
  });

  it('uno del 100 % deja todo en cero, sin alícuotas', () => {
    expect(invoice([{ iva: 21, precio: 100 }], { descuento: { porcentaje: 100 } })).toMatchObject({
      alicuotas: [],
      total: 0,
    });
  });
});

it.each([
  // La mitad exacta va al par: 0,105 a 0,10 y 0,315 a 0,32.
  [1, 0.1],
  [3, 0.32],
  [1.01, 0.11],
])('redondea la mitad al par: el 10,5 % de %s es %s', (precio, iva) => {
  expect(invoice([{ iva: 10.5, precio }], { preciosConIva: false }).iva).toBe(iva);
});

it('no arrastra el error del punto flotante', () => {
  // En JavaScript 1.005 * 100 da 100,49999999999999 y 0.1 * 3, 0,30000000000000004.
  expect(invoice([{ cantidad: 100, iva: 'exento', precio: 1.005 }]).total).toBe(100.5);
  expect(invoice([{ cantidad: 3, iva: 'exento', precio: 0.1 }]).total).toBe(0.3);
});

describe('lo que no se puede calcular', () => {
  it.each([
    ['sin ítems', [], {}, 'Falta al menos un ítem.'],
    ['un precio negativo', [{ iva: 21, precio: -1 }], {}, 'El precio del ítem 1 tiene que ser un número sin signo'],
    ['con coma', [{ iva: 21, precio: '1500,50' }], {}, 'El precio del ítem 1 tiene que ser un número sin signo'],
    ['NaN', [{ iva: 21, precio: Number.NaN }], {}, 'El precio del ítem 1 tiene que ser un número sin signo'],
    ['de más decimales', [{ iva: 21, precio: '1.1234567' }], {}, 'El precio del ítem 1 puede tener hasta 6 decimales.'],
    [
      'un descuento mayor al ítem',
      [{ descuento: { importe: 11 }, iva: 21, precio: 10 }],
      {},
      'El descuento del ítem 1 es más que su importe.',
    ],
    ['más del 100 %', [{ iva: 21, precio: 10 }], { descuento: { porcentaje: 100.5 } }, 'no puede pasar el 100 %'],
    ['14 enteros', [{ iva: 21, precio: '10000000000000' }], {}, 'más de 13 enteros'],
    [
      'un descuento con importe y porcentaje',
      [{ iva: 21, precio: 10 }],
      { descuento: { importe: 1, porcentaje: 10 } },
      'uno de los dos',
    ],
    [
      'desde JavaScript, sin decir si llevan IVA',
      [{ iva: 21, precio: 10 }],
      { preciosConIva: undefined },
      '`preciosConIva`',
    ],
    ['desde JavaScript, con un texto', [{ iva: 21, precio: 10 }], { preciosConIva: 'false' }, '`preciosConIva`'],
    ['desde JavaScript, sin alícuota', [{ precio: 10 }], {}, 'El `iva` del ítem 1 tiene que ser'],
    ['desde JavaScript, una alícuota que no hay', [{ iva: 20, precio: 10 }], {}, 'El `iva` del ítem 1 tiene que ser'],
    ['desde JavaScript, IVA en una C', [{ iva: 21, precio: 10 }], { letra: 'C' }, 'una C no lo discrimina'],
  ])('%s', (_case, items, extra, message) => {
    const attempt = () => invoice(items as never, extra as never);

    expect(attempt).toThrow(ArcaError);
    expect(attempt).toThrow(message);
  });
});

describe('para cualquier venta', () => {
  const rate = fc.constantFrom<AlicuotaIva | 'exento' | 'no gravado'>(0, 2.5, 5, 10.5, 21, 27, 'exento', 'no gravado');
  const decimal = (max: number, scale: number) =>
    fc.integer({ max, min: 0 }).map((units) => (units / scale).toFixed(4));
  const percentage = fc.record({ porcentaje: decimal(1_000_000, 10_000) });
  const item = fc.record(
    { cantidad: decimal(1_000_000, 10_000), descuento: percentage, iva: rate, precio: decimal(1_000_000_000, 10_000) },
    { requiredKeys: ['iva', 'precio'] },
  );
  const sale = fc.record(
    {
      descuento: percentage,
      items: fc.array(item, { maxLength: 12, minLength: 1 }),
      letra: fc.constantFrom('A' as const, 'B' as const),
      preciosConIva: fc.boolean(),
    },
    { requiredKeys: ['items', 'letra', 'preciosConIva'] },
  );
  const cents = (value: number) => Math.round(value * 100);
  const total = (values: readonly number[]) => values.reduce((sum, value) => sum + cents(value), 0);

  it('las partes suman el total, y las alícuotas, el neto y el IVA', async () => {
    await fc.assert(
      fc.property(sale, (venta) => {
        const { alicuotas, exento, iva, neto, noGravado, total: sum } = calcularImportes(venta);

        expect(total([neto, iva, exento, noGravado])).toBe(cents(sum));
        expect(total(alicuotas.map((entry) => entry.neto))).toBe(cents(neto));
        expect(total(alicuotas.map((entry) => entry.importe))).toBe(cents(iva));
      }),
      { numRuns: 2000 },
    );
  });

  it('con el IVA adentro y sin descuento, el total es la suma de los ítems', async () => {
    await fc.assert(
      fc.property(sale, ({ descuento: _descuento, ...venta }) => {
        const result = calcularImportes({ ...venta, preciosConIva: true });

        expect(cents(result.total)).toBe(total(result.items));
      }),
    );
  });

  it('el IVA de cada alícuota queda a menos de un centavo del que calcula ARCA', async () => {
    await fc.assert(
      fc.property(sale, (venta) => {
        for (const { importe, iva, neto } of calcularImportes(venta).alicuotas) {
          expect(Math.abs(importe - (neto * iva) / 100)).toBeLessThan(0.0101);
        }
      }),
    );
  });
});

it('los tipos: lo que ARCA no aprobaría no compila', () => {
  // Nada de esto corre: lo controla el typecheck.
  const check = () => [
    // @ts-expect-error Una C no lleva IVA.
    calcularImportes({ items: [{ iva: 21, precio: 1 }], letra: 'C' }),
    // @ts-expect-error Falta la alícuota.
    calcularImportes({ items: [{ precio: 1 }], letra: 'A', preciosConIva: true }),
    // @ts-expect-error Hay que decir si los precios tienen el IVA.
    calcularImportes({ items: [{ iva: 21, precio: 1 }], letra: 'B' }),
  ];

  expect(check).toBeTypeOf('function');
});
