import { describe, expect, it } from 'vitest';

import { EXPORT_VOUCHER_KIND } from '../../catalog/export-kinds';
import { buildExportItems, completeExportAmount, exportItemsTotalProblem, resolveUnitCode } from '../export.items';
import { assertExportLocalFields } from '../export.resolve.local';
import type { ExportUnit } from '../export.types';

const UNITS: readonly ExportUnit[] = [
  { id: 1, name: 'kilogramos' },
  { id: 7, name: 'unidades' },
];

describe('resolveUnitCode', () => {
  it('busca el nombre en la tabla de ARCA, sin importar mayusculas', () => {
    expect(resolveUnitCode('kilogramos', UNITS)).toBe(1);
    expect(resolveUnitCode(' UNIDADES ', UNITS)).toBe(7);
  });

  it('acepta el singular que usan los ejemplos del CLI', () => {
    expect(resolveUnitCode('kilogramo', UNITS)).toBe(1);
    expect(resolveUnitCode('unidad', UNITS)).toBe(7);
  });

  it('rechaza un nombre que no esta en la tabla ni entre los comunes', () => {
    expect(() => resolveUnitCode('kgs', UNITS)).toThrow(/La unidad "kgs" no existe en la tabla de ARCA/);
    expect(() => resolveUnitCode('sesión', UNITS)).toThrow(/no existe en la tabla/);
    expect(() => resolveUnitCode('7', UNITS)).toThrow(/no existe en la tabla/);
  });

  it.each([
    ['kg', 1],
    ['Kilos', 1],
    ['g', 14],
    ['lt', 5],
    ['m', 2],
    ['m2', 3],
    ['docena', 9],
    ['pack', 96],
    ['u', 7],
    ['hora', 98],
    ['hs', 98],
  ])('el nombre común «%s» es la unidad %d, sin buscarlo en la tabla', (unit, code) => {
    expect(resolveUnitCode(unit, [{ id: code, name: 'la de ARCA' }])).toBe(code);
    expect(resolveUnitCode(unit, [])).toBe(code);
  });

  it('un nombre de la tabla que no es común se sigue buscando en ella', () => {
    expect(resolveUnitCode('pares', [{ id: 8, name: 'pares' }])).toBe(8);
    expect(resolveUnitCode('gramo activo', [{ id: 67, name: 'gramo activo' }])).toBe(67);
    expect(resolveUnitCode('otras unidades', [{ id: 98, name: 'otras unidades' }])).toBe(98);
  });

  it('acepta el codigo numerico y lo valida contra la tabla', () => {
    expect(resolveUnitCode(7, UNITS)).toBe(7);
    expect(() => resolveUnitCode(99, UNITS)).toThrow(/no existe en la tabla/);
  });

  it('usa unidad cuando el item no la informa', () => {
    expect(resolveUnitCode(undefined, UNITS)).toBe(7);
  });
});

describe('buildExportItems', () => {
  it('resume el comprobante en un renglon cuando no hay items', () => {
    // TEST-23: `"items": []` en el JSON de `--cargar` es lo mismo que no mandarlos.
    expect(buildExportItems([], 1500, UNITS, 'Según detalle')).toEqual(
      buildExportItems(undefined, 1500, UNITS, 'Según detalle'),
    );
    expect(buildExportItems(undefined, 1500, UNITS, 'Según detalle')).toEqual({
      items: [
        {
          Pro_bonificacion: 0,
          Pro_codigo: '',
          Pro_ds: 'Según detalle',
          Pro_precio_uni: 1500,
          Pro_qty: 1,
          Pro_total_item: 1500,
          Pro_umed: 7,
        },
      ],
      total: 1500,
    });
  });

  it('suma los items con dos decimales, sin errores de coma flotante', () => {
    const result = buildExportItems(
      [
        { description: 'Uno', quantity: 1, unitPrice: 100.1, unit: 7 },
        { description: 'Dos', quantity: 1, unitPrice: 200.2, unit: 7 },
      ],
      300.3,
      UNITS,
      'Según detalle',
    );

    expect(result.total).toBe(300.3);
    expect(result.items.map((item) => item.Pro_total_item)).toEqual([100.1, 200.2]);
  });

  it('falla si la suma de los items no da el monto total', () => {
    expect(() =>
      buildExportItems([{ description: 'Uno', quantity: 1, unitPrice: 100, unit: 7 }], 150, UNITS, 'Según detalle'),
    ).toThrow('La suma de los ítems (100 USD) no coincide con `--monto` (`montoTotal`), que es 150 USD.');
    expect(() =>
      buildExportItems([{ description: 'Uno', quantity: 1, unitPrice: 1000.5, unit: 7 }], 1500, UNITS, 'Según detalle'),
    ).toThrow('La suma de los ítems (1.000,50 USD) no coincide con `--monto` (`montoTotal`), que es 1.500 USD.');
  });

  // Antes de consultar ARCA, el error decía USD aunque la E fuera en otra moneda.
  it('antes de consultar ARCA, la suma que no cierra dice la moneda de la E', () => {
    expect(() =>
      assertExportLocalFields(
        {
          amount: 110,
          currencyCode: 'EUR',
          emit: false,
          items: [{ description: 'Uno', quantity: 1, unitPrice: 100 }],
        },
        EXPORT_VOUCHER_KIND,
      ),
    ).toThrow('La suma de los ítems (100 EUR) no coincide con `--monto` (`montoTotal`), que es 110 EUR.');
  });

  it('rechaza una cantidad que no es positiva y un precio negativo (1800)', () => {
    expect(() =>
      buildExportItems([{ description: 'Uno', quantity: 0, unitPrice: 100 }], 0, UNITS, 'Según detalle'),
    ).toThrow(/cantidad/);

    expect(() => {
      buildExportItems([{ description: 'Uno', quantity: 1, unitPrice: -1 }], 1, UNITS, 'Según detalle');
    }).toThrow(/precio.*error 1800/);
  });

  // TEST-23: el JSON de `--cargar` acepta `"descripcion": ""`; sin este control iba a ARCA sin descripción.
  it('rechaza un ítem con la descripción vacía o en blanco', () => {
    for (const description of ['', '   ']) {
      expect(() =>
        buildExportItems([{ description, quantity: 1, unitPrice: 100, unit: 7 }], 100, UNITS, 'Según detalle'),
      ).toThrow('Cada ítem necesita una descripción.');
    }
  });
});

/** EXPO-14: con ítems y sin monto, el total es la suma de los renglones, cada uno redondeado a dos decimales (1610). */
describe('completeExportAmount', () => {
  const ITEMS = [
    { description: 'Uno', quantity: 3, unitPrice: 33.335 },
    { description: 'Dos', quantity: 1, unitPrice: 0.01 },
  ];

  it('sin monto, suma los ítems redondeando cada renglón', () => {
    expect(completeExportAmount({ items: ITEMS })).toEqual({ amount: 100.02, items: ITEMS });
  });

  it('con monto, o sin ítems, deja la entrada como está', () => {
    const withAmount = { amount: 100, items: ITEMS };

    expect(completeExportAmount(withAmount)).toBe(withAmount);
    expect(completeExportAmount({})).toEqual({});
    expect(completeExportAmount({ items: [] })).toEqual({ items: [] });
  });

  it('valida cada ítem antes de sumar: el error es el del ítem', () => {
    expect(() => completeExportAmount({ items: [{ description: 'Uno', quantity: 0, unitPrice: 100 }] })).toThrow(
      'La cantidad del ítem "Uno" no es válida: tiene que ser mayor a 0.',
    );
    expect(() => completeExportAmount({ items: [{ description: ' ', quantity: 1, unitPrice: 100 }] })).toThrow(
      'Cada ítem necesita una descripción.',
    );
  });
});

/**
 * Tests primero. Ítems especiales de la E: precio 0 (1800), bonificación con la unidad 99 (importe negativo, 1810) y
 * seña o anticipo con la 97 (importe libre, 1810). Con 97 y 99 ARCA pide cantidad y precio en 0 (1775): el importe va
 * en `Pro_total_item`. Testing aprobó una E con un ítem a precio 0 y un descuento con la 99 (4-15, 19/11/2026).
 */
describe('ítems especiales: precio 0, bonificación (99) y seña o anticipo (97)', () => {
  const SPECIAL_UNITS: readonly ExportUnit[] = [
    ...UNITS,
    { id: 97, name: 'seña/anticipo' },
    { id: 99, name: 'bonificación' },
  ];
  const PRODUCT = { description: 'Producto', quantity: 1, unit: 7, unitPrice: 100 };
  const SAMPLE = { description: 'Muestra sin cargo', quantity: 1, unit: 7, unitPrice: 0 };
  const DISCOUNT = { description: 'Descuento', quantity: 1, unit: 99, unitPrice: -10 };
  const ADVANCE = { description: 'Anticipo', quantity: 1, unit: 97, unitPrice: -20 };

  it('le manda a ARCA la 97 y la 99 con cantidad y precio en 0 y el importe en el total (1775)', () => {
    const result = buildExportItems([PRODUCT, SAMPLE, DISCOUNT, ADVANCE], 70, SPECIAL_UNITS, 'Según detalle');

    expect(result.total).toBe(70);
    expect(result.items.slice(1)).toEqual([
      expect.objectContaining({ Pro_precio_uni: 0, Pro_qty: 1, Pro_total_item: 0, Pro_umed: 7 }),
      expect.objectContaining({
        Pro_ds: 'Descuento',
        Pro_precio_uni: 0,
        Pro_qty: 0,
        Pro_total_item: -10,
        Pro_umed: 99,
      }),
      expect.objectContaining({ Pro_ds: 'Anticipo', Pro_precio_uni: 0, Pro_qty: 0, Pro_total_item: -20, Pro_umed: 97 }),
    ]);
  });

  it('la unidad por nombre también: "bonificación" es la 99', () => {
    const result = buildExportItems(
      [PRODUCT, { ...DISCOUNT, unit: 'bonificación' }],
      90,
      SPECIAL_UNITS,
      'Según detalle',
    );

    expect(result.items[1]).toMatchObject({ Pro_qty: 0, Pro_total_item: -10, Pro_umed: 99 });
  });

  it('la seña o anticipo puede ser positiva (la factura del anticipo) o en 0 (1810)', () => {
    expect(buildExportItems([{ ...ADVANCE, unitPrice: 500 }], 500, SPECIAL_UNITS, 'x').items[0]).toMatchObject({
      Pro_qty: 0,
      Pro_total_item: 500,
      Pro_umed: 97,
    });
    expect(buildExportItems([PRODUCT, { ...ADVANCE, unitPrice: 0 }], 100, SPECIAL_UNITS, 'x').total).toBe(100);
  });

  it('la bonificación tiene que ser negativa (1810)', () => {
    for (const unitPrice of [10, 0]) {
      expect(() =>
        buildExportItems([PRODUCT, { ...DISCOUNT, unitPrice }], 100 + unitPrice, SPECIAL_UNITS, 'x'),
      ).toThrow(/error 1810/);
    }
  });

  it('un precio negativo con otra unidad es error (1800)', () => {
    expect(() => buildExportItems([PRODUCT, { ...DISCOUNT, unit: 7 }], 90, SPECIAL_UNITS, 'x')).toThrow(
      /"Descuento".*error 1800/,
    );
    expect(() => completeExportAmount({ items: [PRODUCT, { ...DISCOUNT, unit: 7 }] })).toThrow(/error 1800/);
  });

  it('la unidad 0 sigue sin aceptarse', () => {
    expect(() =>
      buildExportItems([{ ...PRODUCT, unit: 0 }], 100, [...SPECIAL_UNITS, { id: 0, name: ' ' }], 'x'),
    ).toThrow(/unidad 0/i);
  });

  it('sin monto, el total es la suma con los negativos; si no queda mayor a 0, es error', () => {
    expect(
      completeExportAmount<{ amount?: number; items: (typeof PRODUCT)[] }>({
        items: [PRODUCT, SAMPLE, DISCOUNT, ADVANCE],
      }).amount,
    ).toBe(70);
    expect(() => completeExportAmount({ items: [{ ...ADVANCE, unitPrice: -150 }, PRODUCT] })).toThrow(
      'Los ítems suman -50 y la E tiene que ir por un importe mayor a 0. Revisá las bonificaciones y los anticipos.',
    );
  });
});

/** Tests primero. El total de los ítems, una sola fuente para `completeExportAmount` y el "Confirmar" del asistente. */
describe('exportItemsTotalProblem', () => {
  it('mayor a 0 vale; en 0 o negativo, dice por qué', () => {
    expect(exportItemsTotalProblem(0.01)).toBeUndefined();
    expect(exportItemsTotalProblem(0)).toBe(
      'Los ítems suman 0 y la E tiene que ir por un importe mayor a 0. Revisá cantidades y precios: cada renglón se redondea a dos decimales.',
    );
    expect(exportItemsTotalProblem(-1500.5)).toBe(
      'Los ítems suman -1.500,50 y la E tiene que ir por un importe mayor a 0. Revisá las bonificaciones y los anticipos.',
    );
  });
});
