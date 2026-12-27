import { describe, expect, it } from 'vitest';

import { FILES } from './list-files.fixtures';

/* Lo que lleva el archivo de `--exportar` de cada lista, byte por byte en el CSV y celda por celda en el Excel. */

describe('el CSV', () => {
  it.each(Object.entries(FILES))('%s: el archivo entero', (_name, file) => {
    expect(JSON.stringify(file.csv()).replaceAll(String.raw`\r\n`, `${String.raw`\r\n`}\n`)).toMatchSnapshot();
  });
});
