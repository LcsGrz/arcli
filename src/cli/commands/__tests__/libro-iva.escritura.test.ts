import { mkdirSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  ALICUOTAS_FILE,
  bookFolder,
  CBTE_FILE,
  jsonError,
  libroIva,
  seedCompleteNovember,
  seen,
  useVatBookCommand,
} from './libro-iva.fixture';

/**
 * `arcli libro-iva --reemplazar` cuando no se puede escribir (en Windows, un archivo abierto en Excel) y tampoco se
 * puede devolver el anterior: el error tiene que decir dónde quedó, en el texto y en el `--json`.
 */

vi.mock('node:fs', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs')>();

  return { ...original, renameSync: vi.fn(original.renameSync) };
});

vi.mock('../../../services/arca/arca-client.factory', () => ({
  ArcaClientFactory: class {
    public create(): never {
      throw new Error('El Libro IVA no va a ARCA.');
    }
  },
}));

const renameMock = vi.mocked(renameSync);

useVatBookCommand();

afterEach(() => {
  renameMock.mockReset();
});

/** Todo rename hacia el archivo de alícuotas falla: el nuevo no se pone y el anterior no vuelve. */
async function seedAndLockAliquots(): Promise<void> {
  await seedCompleteNovember();
  mkdirSync(bookFolder());
  writeFileSync(join(bookFolder(), CBTE_FILE), 'el de antes');
  writeFileSync(join(bookFolder(), ALICUOTAS_FILE), 'el de antes');

  const real = renameMock.getMockImplementation();

  renameMock.mockImplementation((from, to) => {
    if (String(to).endsWith(ALICUOTAS_FILE)) {
      throw Object.assign(new Error(`EPERM: operation not permitted, rename '${String(from)}' -> '${String(to)}'`), {
        code: 'EPERM',
        dest: String(to),
        path: String(from),
        syscall: 'rename',
      });
    }

    real?.(from, to);
  });
}

describe('arcli libro-iva: si no se puede escribir ni devolver el anterior', () => {
  it('--json: el error dice dónde quedó el anterior, en el mensaje y en detalles.ruta', async () => {
    await seedAndLockAliquots();

    const error = jsonError<{ ruta: string }>(await libroIva('--periodo', '11/2026', '--reemplazar', '--json'));
    const leftover = readdirSync(bookFolder()).find((name) => name.startsWith(`${ALICUOTAS_FILE}.anterior-`));

    expect(leftover).toBeDefined();
    expect(error.error).toContain('.anterior-');
    expect(error.detalles.ruta).toBe(join(bookFolder(), leftover ?? ''));
  });

  it('en texto también se ve dónde quedó', async () => {
    await seedAndLockAliquots();

    const result = await libroIva('--periodo', '11/2026', '--reemplazar');

    expect(result.code).toBe(1);
    expect(seen(result)).toContain('.anterior-');
  });
});
