import { describe, expect, it } from 'vitest';

import { formatItemArgument } from '../../modules/vouchers/voucher-item';
import { parseItemArgument } from '../item-option';

describe('parseItemArgument', () => {
  it('reads codigo|descripcion|cantidad|precio|unidad', () => {
    expect(parseItemArgument('001|Servicio de consultoria|2|1.500,50|unidad')).toEqual({
      code: '001',
      description: 'Servicio de consultoria',
      quantity: 2,
      unit: 'unidad',
      unitPrice: 1500.5,
    });
  });

  it('omite el codigo con cuatro partes', () => {
    expect(parseItemArgument('Servicio|1|1000|kg')).toEqual({
      code: undefined,
      description: 'Servicio',
      quantity: 1,
      unit: 'kg',
      unitPrice: 1000,
    });
  });

  it('usa la unidad por defecto con tres partes', () => {
    expect(parseItemArgument('Servicio|1|1000')).toMatchObject({ description: 'Servicio', unit: 7 });
  });

  it('rechaza un item con menos partes que las necesarias', () => {
    expect(() => parseItemArgument('Servicio|1')).toThrow(/no es válido/);
  });

  it('rechaza un item con menos de tres o más de cinco partes, con el formato (TEST-16)', () => {
    expect(() => parseItemArgument('Servicio|1')).toThrow(/no es válido\. /);
    expect(() => parseItemArgument('001|Servicio|1|1000|unidad|extra')).toThrow(/no es válido\. /);
  });

  it('rechaza partes vacías (TEST-16)', () => {
    expect(() => parseItemArgument('|1|1000')).toThrow(/falta la descripción/);
    expect(() => parseItemArgument('Servicio||1000')).toThrow(/falta la descripción, la cantidad o el precio/);
    expect(() => parseItemArgument('001| |1|1000|unidad')).toThrow(/falta la descripción/);
  });

  it('la unidad puede ser el código numérico de ARCA, y vacía usa unidad (TEST-16)', () => {
    expect(parseItemArgument('001|Servicio|1|1000|7')).toMatchObject({ unit: 7 });
    expect(parseItemArgument('Servicio|1|1000|kg')).toMatchObject({ unit: 'kg' });
    expect(parseItemArgument('Servicio|1|1000|')).toMatchObject({ unit: 7 });
    expect(parseItemArgument('001|Servicio|1|1000|   ')).toMatchObject({ unit: 7 });
    expect(parseItemArgument('001|Servicio|1|1000| 3 ')).toMatchObject({ unit: 3 });
    expect(parseItemArgument('Servicio|1|1000| kilogramos ')).toMatchObject({ unit: 'kilogramos' });
    // TEST-23: los códigos de dos cifras también son códigos, no nombres.
    expect(parseItemArgument('Servicio|1|1000|14')).toMatchObject({ unit: 14 });
  });

  it('rechaza importes con formato invalido', () => {
    expect(() => parseItemArgument('Servicio|1|1000.50')).toThrow(/^El precio del ítem/);
  });

  it('`--item` acepta un precio negativo y uno en 0', () => {
    expect(parseItemArgument('Descuento|1|-10|99')).toMatchObject({ unit: 99, unitPrice: -10 });
    expect(parseItemArgument('Anticipo|1|-1.500,50|97')).toMatchObject({ unit: 97, unitPrice: -1500.5 });
    expect(parseItemArgument('Muestra sin cargo|1|0')).toMatchObject({ unitPrice: 0 });
  });
});

describe('parseItemArgument con un ítem guardado', () => {
  it.each([
    ['@remera|2', { cantidad: 2, item: 'remera' }],
    [' @ Remera lisa | 1,5 ', { cantidad: 1.5, item: 'Remera lisa' }],
    ['@remera|2|18.000,50', { cantidad: 2, item: 'remera', precioUnitario: 18_000.5 }],
    ['@remera|2|0', { cantidad: 2, item: 'remera', precioUnitario: 0 }],
  ])('%s', (raw, expected) => {
    expect(parseItemArgument(raw)).toEqual(expected);
  });

  it.each(['@remera', '@|2', '@remera|', '@remera|2|', '@remera|2|18000|kg'])(
    '%s no es válido y dice cómo va',
    (raw) => {
      expect(() => parseItemArgument(raw)).toThrow(/no es válido\. .*"@item\|cantidad"/);
    },
  );

  it('una descripción que empieza con `@` se vuelve a leer como texto y no como un ítem guardado', () => {
    const item = { description: '@remera', quantity: 2, unit: 7, unitPrice: 100 };

    expect(parseItemArgument(formatItemArgument(item))).toEqual({ code: '', ...item });
  });
});
