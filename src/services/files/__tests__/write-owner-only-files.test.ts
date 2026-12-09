import { mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { writeOwnerOnlyFiles } from '../write-owner-only-files';

// `renameSync` es el real salvo cuando un test lo hace fallar (un archivo abierto en Excel, en Windows).
vi.mock('node:fs', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs')>();

  return { ...original, renameSync: vi.fn(original.renameSync), rmSync: vi.fn(original.rmSync) };
});

const renameMock = vi.mocked(renameSync);
const rmMock = vi.mocked(rmSync);

const directories: string[] = [];

afterEach(() => {
  renameMock.mockReset();
  rmMock.mockReset();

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

/** Que las llamadas `failing` a `renameSync` fallen como en Windows con el archivo abierto. */
function failRename(...failing: number[]): void {
  let calls = 0;
  const real = renameMock.getMockImplementation();

  renameMock.mockImplementation((from, to) => {
    calls += 1;

    if (failing.includes(calls)) {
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
      leftovers: [],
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

  it('si tampoco se puede devolver el anterior, el error dice dónde quedó', () => {
    const target = folder();

    writeFileSync(join(target, 'CBTE.txt'), 'comprobantes de antes');
    writeFileSync(join(target, 'ALICUOTAS.txt'), 'alícuotas de antes');
    // 1 y 2: CBTE apartado y puesto; 3: ALICUOTAS apartado; 4: el nuevo ALICUOTAS falla; 5 y 6: devolver los dos.
    failRename(4, 6);

    let caught: unknown;

    try {
      writeOwnerOnlyFiles(target, FILES, { replace: true });
    } catch (error) {
      caught = error;
    }

    const leftover = readdirSync(target).find((name) => name.startsWith('ALICUOTAS.txt.anterior-'));

    expect(leftover).toBeDefined();
    expect(String((caught as Error).message)).toContain(join(target, leftover ?? ''));
    expect(contents(target)['CBTE.txt']).toBe('comprobantes de antes');
    expect(contents(target)[leftover ?? '']).toBe('alícuotas de antes');
  });

  it('si no se puede borrar el anterior después de escribir, no falla: dice qué quedó', () => {
    const target = folder();
    const real = rmMock.getMockImplementation();

    writeFileSync(join(target, 'CBTE.txt'), 'comprobantes de antes');
    rmMock.mockImplementation((path, options) => {
      if (String(path).includes('.anterior-')) {
        throw Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY', syscall: 'rm' });
      }

      real?.(path, options);
    });

    const result = writeOwnerOnlyFiles(target, FILES, { replace: true });

    expect(result).toMatchObject({ kind: 'written', leftovers: [expect.stringContaining('CBTE.txt.anterior-')] });
    expect(contents(target)['CBTE.txt']).toBe('comprobantes nuevos');
  });
});
