import { existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import * as files from 'node:fs/promises';
import { dirname } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { withTemporaryFile } from '../temporary-file';

vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>();

  return { ...actual, rm: vi.fn(actual.rm) };
});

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

  it('si no se puede borrar, queda lo que dio o el error que hubo', async () => {
    const folders: string[] = [];

    vi.mocked(files.rm).mockRejectedValueOnce(new Error('EBUSY')).mockRejectedValueOnce(new Error('EBUSY'));

    await expect(withTemporaryFile('datos.json', '{}', async (path) => folders.push(dirname(path)))).resolves.toBe(1);
    await expect(
      withTemporaryFile('datos.json', '{}', async (path) => {
        folders.push(dirname(path));
        throw new Error('falló');
      }),
    ).rejects.toThrow('falló');

    folders.forEach((folder) => rmSync(folder, { recursive: true }));
  });
});
