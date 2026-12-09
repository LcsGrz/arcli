import { mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { writeOwnerOnlyFiles } from '../write-owner-only-files';

// `renameSync` es el real salvo cuando un test lo hace fallar (un archivo abierto en Excel, en Windows).
vi.mock('node:fs', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs')>();

  return { ...original, renameSync: vi.fn(original.renameSync) };
});

const renameMock = vi.mocked(renameSync);

const directories: string[] = [];

afterEach(() => {
  renameMock.mockReset();

  for (const directory of directories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

function folder(): string {
  const directory = mkdtempSync(join(tmpdir(), 'arcli-owner-only-'));

  directories.push(directory);

  return directory;
}

const FILES = [
  { data: Buffer.from('comprobantes nuevos'), name: 'CBTE.txt' },
  { data: Buffer.from('alícuotas nuevas'), name: 'ALICUOTAS.txt' },
];

/** Lo que hay en la carpeta, por nombre. */
function contents(directory: string): Record<string, string> {
  return Object.fromEntries(
    readdirSync(directory).map((name) => [name, readFileSync(join(directory, name), 'utf8')] as const),
  );
}

/** Que la llamada `n` a `renameSync` falle como en Windows con el archivo abierto. */
function failRename(n: number): void {
  let calls = 0;
  const real = renameMock.getMockImplementation();

  renameMock.mockImplementation((from, to) => {
    calls += 1;

    if (calls === n) {
      throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM', syscall: 'rename' });
    }

    real?.(from, to);
  });
}

describe('writeOwnerOnlyFiles', () => {
  it('escribe los dos, solo para el dueño, y crea la carpeta', () => {
    const target = join(folder(), 'libro');

    expect(writeOwnerOnlyFiles(target, FILES, { replace: false })).toEqual({
      kind: 'written',
      paths: [join(target, 'CBTE.txt'), join(target, 'ALICUOTAS.txt')],
    });
    expect(contents(target)).toEqual({ 'ALICUOTAS.txt': 'alícuotas nuevas', 'CBTE.txt': 'comprobantes nuevos' });

    if (process.platform !== 'win32') {
      expect(statSync(join(target, 'CBTE.txt')).mode & 0o777).toBe(0o600);
    }
  });

  it('sin reemplazar, con uno ya escrito: no toca nada y dice cuál', () => {
    const target = folder();

    writeFileSync(join(target, 'ALICUOTAS.txt'), 'el de antes');

    expect(writeOwnerOnlyFiles(target, FILES, { replace: false })).toEqual({
      existing: [join(target, 'ALICUOTAS.txt')],
      kind: 'exists',
    });
    expect(contents(target)).toEqual({ 'ALICUOTAS.txt': 'el de antes' });
  });

  it.each([1, 2, 3, 4])(
    'reemplazando, si falla el cambio número %i, los dos quedan como antes y no sobra nada',
    (failing) => {
      const target = folder();

      writeFileSync(join(target, 'CBTE.txt'), 'comprobantes de antes');
      writeFileSync(join(target, 'ALICUOTAS.txt'), 'alícuotas de antes');
      failRename(failing);

      expect(() => writeOwnerOnlyFiles(target, FILES, { replace: true })).toThrow(/EPERM/);
      expect(contents(target)).toEqual({
        'ALICUOTAS.txt': 'alícuotas de antes',
        'CBTE.txt': 'comprobantes de antes',
      });
    },
  );

  it.each([1, 2])('sin archivos antes, si falla el cambio número %i, no queda ninguno solo', (failing) => {
    const target = folder();

    failRename(failing);

    expect(() => writeOwnerOnlyFiles(target, FILES, { replace: false })).toThrow(/EPERM/);
    expect(contents(target)).toEqual({});
  });
});
