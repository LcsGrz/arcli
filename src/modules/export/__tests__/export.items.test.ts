import { describe, expect, it } from 'vitest';

import { buildExportItems, completeExportAmount, parseExportItemArgument, resolveUnitCode } from '../export.items';
import type { ExportUnit } from '../export.types';

const UNITS: readonly ExportUnit[] = [
  { id: 1, name: 'kilogramos' },
  { id: 7, name: 'unidades' },
];

describe('parseExportItemArgument', () => {
  it('reads codigo|descripcion|cantidad|precio|unidad', () => {
    expect(parseExportItemArgument('001|Servicio de consultoria|2|1.500,50|unidad')).toEqual({
      code: '001',
      description: 'Servicio de consultoria',
      quantity: 2,
      unit: 'unidad',
      unitPrice: 1500.5,
    });
  });

  it('omite el codigo con cuatro partes', () => {
    expect(parseExportItemArgument('Servicio|1|1000|kg')).toEqual({
      code: undefined,
      description: 'Servicio',
      quantity: 1,
      unit: 'kg',
      unitPrice: 1000,
    });
  });

  it('usa la unidad por defecto con tres partes', () => {
    expect(parseExportItemArgument('Servicio|1|1000')).toMatchObject({ description: 'Servicio', unit: 7 });
  });

  it('rechaza un item con menos partes que las necesarias', () => {
    expect(() => parseExportItemArgument('Servicio|1')).toThrow(/no es válido/);
  });

  it('rechaza un item con menos de tres o más de cinco partes, con el formato (TEST-16)', () => {
    expect(() => parseExportItemArgument('Servicio|1')).toThrow(/no es válido\. /);
    expect(() => parseExportItemArgument('001|Servicio|1|1000|unidad|extra')).toThrow(/no es válido\. /);
  });

  it('rechaza partes vacías (TEST-16)', () => {
    expect(() => parseExportItemArgument('|1|1000')).toThrow(/falta la descripción/);
    expect(() => parseExportItemArgument('Servicio||1000')).toThrow(/falta la descripción, la cantidad o el precio/);
    expect(() => parseExportItemArgument('001| |1|1000|unidad')).toThrow(/falta la descripción/);
  });

  it('la unidad puede ser el código numérico de ARCA, y vacía usa unidad (TEST-16)', () => {
    expect(parseExportItemArgument('001|Servicio|1|1000|7')).toMatchObject({ unit: 7 });
    expect(parseExportItemArgument('Servicio|1|1000|kg')).toMatchObject({ unit: 'kg' });
    expect(parseExportItemArgument('Servicio|1|1000|')).toMatchObject({ unit: 7 });
    expect(parseExportItemArgument('001|Servicio|1|1000|   ')).toMatchObject({ unit: 7 });
    expect(parseExportItemArgument('001|Servicio|1|1000| 3 ')).toMatchObject({ unit: 3 });
    expect(parseExportItemArgument('Servicio|1|1000| kilogramos ')).toMatchObject({ unit: 'kilogramos' });
    // TEST-23: los códigos de dos cifras también son códigos, no nombres.
    expect(parseExportItemArgument('Servicio|1|1000|14')).toMatchObject({ unit: 14 });
  });

  it('rechaza importes con formato invalido', () => {
    expect(() => parseExportItemArgument('Servicio|1|1000.50')).toThrow(/^El precio del ítem/);
  });
});

describe('resolveUnitCode', () => {
  it('busca el nombre en la tabla de ARCA, sin importar mayusculas', () => {
    expect(resolveUnitCode('kilogramos', UNITS)).toBe(1);
    expect(resolveUnitCode(' UNIDADES ', UNITS)).toBe(7);
  });

  it('acepta el singular que usan los ejemplos del CLI', () => {
    expect(resolveUnitCode('kilogramo', UNITS)).toBe(1);
    expect(resolveUnitCode('unidad', UNITS)).toBe(7);
  });

  it('rechaza un nombre que no esta en la tabla', () => {
    expect(() => resolveUnitCode('kg', UNITS)).toThrow(/no existe en la tabla/);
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

  it('rechaza cantidades y precios que no son positivos', () => {
    expect(() =>
      buildExportItems([{ description: 'Uno', quantity: 0, unitPrice: 100 }], 0, UNITS, 'Según detalle'),
    ).toThrow(/cantidad/);

    expect(() => {
      buildExportItems([{ description: 'Uno', quantity: 1, unitPrice: 0 }], 1, UNITS, 'Según detalle');
    }).toThrow(/precio/);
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
      'La cantidad del ítem "Uno" tiene que ser mayor a 0.',
    );
    expect(() => completeExportAmount({ items: [{ description: ' ', quantity: 1, unitPrice: 100 }] })).toThrow(
      'Cada ítem necesita una descripción.',
    );
  });
});
