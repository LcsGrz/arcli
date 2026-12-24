import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { describe, expect, it } from 'vitest';

import { withTemporaryFile } from '../temporary-file';

describe('withTemporaryFile', () => {
  it('el archivo está mientras se usa, y después se borra con su carpeta', async () => {
    const used = await withTemporaryFile('datos.json', '{"montoTotal":1}', async (path) => {
      expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ montoTotal: 1 });

      return path;
    });

    expect(existsSync(dirname(used))).toBe(false);
  });

  it.skipIf(process.platform === 'win32')('solo lo puede leer la persona', async () => {
    await withTemporaryFile('datos.json', '{}', async (path) => {
      expect(statSync(path).mode & 0o777).toBe(0o600);
      expect(statSync(dirname(path)).mode & 0o777).toBe(0o700);
    });
  });

  it('también se borra si falla', async () => {
    let used = '';

    await expect(
      withTemporaryFile('datos.json', '{}', async (path) => {
        used = path;
        throw new Error('falló');
      }),
    ).rejects.toThrow('falló');
    expect(existsSync(dirname(used))).toBe(false);
  });
});
