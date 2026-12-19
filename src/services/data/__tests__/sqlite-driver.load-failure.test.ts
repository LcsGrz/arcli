import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * Si cargar node:sqlite falla (ARQ-12). Va en su archivo: bun corre la fábrica de `vi.doMock` en el momento si el
 * módulo ya está cargado (en sqlite-driver.loading.test.ts lo cargan los tests de antes), y el error saltaría en el
 * test en vez de en el import. La fábrica es async por lo mismo: el rechazo le llega al import.
 */
afterEach(() => {
  vi.doUnmock('node:sqlite');
});

describe('loadSqliteDriver (ARQ-12)', () => {
  // Sin node:sqlite (un Node viejo, o compilado sin SQLite) falla ese intento, y el siguiente vuelve a probar.
  it('si la carga falla, lo dice y el siguiente intento vuelve a cargar', async () => {
    const original = process.emitWarning;

    vi.doMock('node:sqlite', async () => {
      throw new Error('sin sqlite');
    });

    vi.resetModules();

    const { loadSqliteDriver } = await import('../sqlite-driver');

    // vitest envuelve el error del mock con el suyo: alcanza con que falle.
    await expect(loadSqliteDriver()).rejects.toThrow();
    expect(process.emitWarning).toBe(original);

    vi.doUnmock('node:sqlite');

    await expect(loadSqliteDriver()).resolves.toMatchObject({ open: expect.any(Function) });
  });
});
