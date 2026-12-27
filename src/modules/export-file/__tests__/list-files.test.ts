import { describe, expect, it } from 'vitest';

import { readSheet, unzip } from '../../../testing/read-xlsx';

import { EMPTY_CLIENTS, FILES, FORMULA, HARD_TEXT } from './list-files.fixtures';

/* Lo que lleva el archivo de `--exportar` de cada lista, byte por byte en el CSV y celda por celda en el Excel. */

describe('el CSV', () => {
  it.each(Object.entries(FILES))('%s: el archivo entero', (_name, file) => {
    expect(JSON.stringify(file.csv()).replaceAll(String.raw`\r\n`, `${String.raw`\r\n`}\n`)).toMatchSnapshot();
  });
});

describe('el Excel', () => {
  it.each(Object.entries(FILES))('%s: el tipo y el valor de cada celda', (_name, file) => {
    expect(readSheet(file.xlsx())).toMatchSnapshot();
  });

  it('una nota de crédito: importes en negativo, el día sin correrse y el CUIT y el CAE enteros, como texto', () => {
    expect(readSheet(FILES.comprobantes.xlsx())[1]).toMatchObject({
      // 01/03/2026: 46.082 días desde el 30/12/1899.
      A2: 'fecha 46082',
      D2: 'número 99998',
      E2: 'número 99999999',
      F2: 'texto 30712222227',
      I2: 'número 1450.5',
      J2: 'importe -1000',
      K2: 'importe 0',
      O2: 'importe -1210.1',
      P2: 'texto 86123456789012',
    });
  });

  it('un instante de la madrugada UTC va con su día en Argentina, el mismo del CSV', () => {
    // 30/11/2026.
    expect(readSheet(FILES.items.xlsx())[1]).toMatchObject({ G2: 'fecha 46356' });
    expect(FILES.items.csv()).toContain(';30/11/2026');
  });

  it('un texto llega como es, sin apóstrofo, y nada va como fórmula', () => {
    const [, client] = readSheet(FILES.clientes.xlsx());

    expect(client).toMatchObject({ A2: `texto ${HARD_TEXT}`, B2: `texto ${FORMULA}`, I2: 'texto +54 11 5555' });

    for (const file of Object.values(FILES)) {
      expect(unzip(Buffer.from(file.xlsx()))['xl/worksheets/sheet1.xml']).not.toContain('<f>');
    }
  });

  it('un dato que no está no es un cero: la celda no va', () => {
    const [, , , without] = readSheet(FILES.comprobantes.xlsx());

    expect(Object.keys(without ?? {})).toEqual(['A4', 'B4', 'C4', 'D4', 'E4', 'O4', 'P4']);
  });

  it('sin registros lleva los títulos, como el CSV', () => {
    const [titles = {}, ...rows] = readSheet(EMPTY_CLIENTS.xlsx());

    expect(Object.values(titles)).toHaveLength(16);
    expect(rows).toEqual([]);
  });
});
