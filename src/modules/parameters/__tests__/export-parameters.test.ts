import { describe, expect, it } from 'vitest';

import type { ExportParameterTable } from '../../catalog/export-tables';
import { type ExportTablesGateway, readExportParameterTable } from '../export-parameters';
import type { ParameterEntry } from '../parameters';

const gateway: ExportTablesGateway = {
  getActivities: async () => [{ id: 620100, name: 'SERVICIOS DE CONSULTORES EN INFORMATICA' }],
  getDestinationCountries: async () => [
    { code: 200, name: 'ARGENTINA' },
    { code: 203, name: 'BRASIL' },
  ],
  getExportTypes: async () => [{ id: 2, name: 'Servicios' }],
  getIncoterms: async () => [
    { code: 'FOB', name: 'FOB' },
    { code: 'DAF', name: 'DAF', validTo: '20101231' },
    { code: 'CIF', name: 'CIF', validTo: '20261228' },
  ],
  getLanguages: async () => [{ id: 1, name: 'Español' }],
  getUnits: async () => [
    { id: 0, name: '' },
    { id: 7, name: 'unidades' },
  ],
};

const read = (table: ExportParameterTable) => readExportParameterTable(table, gateway, '20261228');

describe('readExportParameterTable', () => {
  it.each<[ExportParameterTable, ParameterEntry]>([
    ['actividades', { description: 'SERVICIOS DE CONSULTORES EN INFORMATICA', id: '620100' }],
    ['idiomas', { description: 'Español', id: '1' }],
    // Sin Argentina, que `--pais-destino` rechaza.
    ['paises', { description: 'BRASIL', id: '203' }],
    ['tipos-exportacion', { description: 'Servicios', id: '2' }],
    // Sin la 0, que `--item` no acepta (error 1775).
    ['unidades', { description: 'unidades', id: '7' }],
  ])('%s: el código como va en su flag', async (table, entry) => {
    expect(await read(table)).toEqual([entry]);
  });

  it('un valor dado de baja no sale; el que vence hoy, sí', async () => {
    expect(await read('incoterms')).toEqual([
      { description: 'FOB', id: 'FOB' },
      { description: 'CIF', id: 'CIF', validTo: '20261228' },
    ]);
  });
});
