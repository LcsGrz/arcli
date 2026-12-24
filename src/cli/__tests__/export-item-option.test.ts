import { describe, expect, it } from 'vitest';

import { parseExportItemArgument } from '../export-item-option';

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

  it('`--item` acepta un precio negativo y uno en 0', () => {
    expect(parseExportItemArgument('Descuento|1|-10|99')).toMatchObject({ unit: 99, unitPrice: -10 });
    expect(parseExportItemArgument('Anticipo|1|-1.500,50|97')).toMatchObject({ unit: 97, unitPrice: -1500.5 });
    expect(parseExportItemArgument('Muestra sin cargo|1|0')).toMatchObject({ unitPrice: 0 });
  });
});
