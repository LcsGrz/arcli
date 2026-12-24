import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Deja `value` en un archivo que solo puede leer la persona mientras corre `use`, y lo borra siempre. */
export async function withTemporaryJson<T>(value: unknown, use: (path: string) => Promise<T>): Promise<T> {
  // `mkdtemp` crea la carpeta en 0700.
  const folder = await mkdtemp(join(tmpdir(), 'arcli-'));

  try {
    const path = join(folder, 'datos.json');

    await writeFile(path, JSON.stringify(value), { mode: 0o600 });

    return await use(path);
  } finally {
    await rm(folder, { force: true, recursive: true });
  }
}
