import { writeFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { companyClient } from '../../../modules/clients/__tests__/client-store.fixtures';

import { voucherFor } from './comprobantes.fixture';
import {
  exportVoucher,
  neighbors,
  outFolder,
  run,
  seed,
  seedClient,
  useVatBookCommand,
  voucher,
} from './libro-iva.fixture';

/**
 * Salida dorada de `arcli comprobantes`: el contrato del `--json`, el CSV y el texto a 40 y 80 columnas, sin color y en
 * ASCII. Corre en la carpeta de salida del test, así las rutas se ven relativas. Para regenerarlos a propósito:
 * `bun run test src/cli/commands/__tests__/comprobantes.golden.test.ts -u`, y revisar el diff.
 */

useVatBookCommand();

afterEach(() => {
  vi.unstubAllEnvs();
});

/** Una de cada clase: A, su nota de crédito, un recibo C sin nombre, una E en dólares, y un hueco en las A. */
async function seedNovember(): Promise<void> {
  await seedClient(companyClient());
  await seed([
    voucher({
      cae: '86000000000001',
      fecha: '2026-11-03',
      numero: 101,
      receptorNumeroDocumento: '30711111111',
      tipo: 1,
    }),
    voucher({ cae: '86000000000002', fecha: '2026-11-05', numero: 103, tipo: 1 }),
    voucherFor(3, 121_050, { cae: '86000000000003', fecha: '2026-11-10', numero: 15 }),
    voucherFor(15, 50_000, {
      cae: '86000000000004',
      fecha: '2026-11-12',
      numero: 1,
      receptorNombre: undefined,
      receptorNumeroDocumento: '12345678',
      receptorTipoDocumento: 96,
    }),
    exportVoucher({
      cae: '86000000000005',
      cotizacion: '1450.500000',
      fecha: '2026-11-21',
      numero: 31,
      totalCentavos: 250_000,
    }),
    ...neighbors({ desde: 101, hasta: 103, puntoVenta: 3, tipo: 1 }),
    ...neighbors({ desde: 15, hasta: 15, puntoVenta: 3, tipo: 3 }),
    ...neighbors({ desde: 31, hasta: 31, puntoVenta: 4, tipo: 19 }),
  ]);
}

async function golden(name: string, args: readonly string[], columns = 0): Promise<void> {
  if (columns > 0) {
    vi.stubEnv('NO_COLOR', '1');
    vi.stubEnv('ARCLI_ASCII', '1');
  }

  const full = ['comprobantes', '--periodo', '11/2026', ...args];
  const previous = process.cwd();

  process.chdir(outFolder());

  try {
    const { code, stderr, stdout } = await run(full, { columns });
    const text = [`$ arcli ${full.join(' ')}`, `exit: ${code}`, '--- stdout ---', stdout, '--- stderr ---', stderr]
      .join('\n')
      .replaceAll(outFolder().replaceAll('\\', '\\\\'), '<carpeta>')
      .replaceAll(outFolder(), '<carpeta>')
      .replace(/<carpeta>\\{1,2}/g, '<carpeta>/');

    await expect(text).toMatchFileSnapshot(`../../__tests__/__golden__/${name}.txt`);
  } finally {
    process.chdir(previous);
  }
}

describe('arcli comprobantes: salida dorada', () => {
  it('comprobantes: el --json', async () => {
    await seedNovember();
    await golden('comprobantes', ['--json']);
  });

  it('comprobantes-filtros: el --json con los tres filtros', async () => {
    await seedNovember();
    await golden('comprobantes-filtros', ['fa', '--pv', '3', '--cliente', 'loro', '--json']);
  });

  it.each([40, 80])('comprobantes-texto: a %i columnas', async (columns) => {
    await seedNovember();
    await golden(`comprobantes-texto-${columns}`, [], columns);
  });

  it('comprobantes-exportar-texto: los totales y el archivo, sin la tabla', async () => {
    await seedNovember();
    await golden('comprobantes-exportar-texto', ['--exportar', 'noviembre.csv'], 80);
  });

  it('comprobantes-vacio-texto', async () => {
    await golden('comprobantes-vacio-texto', [], 80);
  });

  it('error-comprobantes-reemplazar: FILE_REPLACE_CONFIRMATION', async () => {
    writeFileSync(`${outFolder()}/noviembre.csv`, 'el de antes');
    await golden('error-comprobantes-reemplazar', ['--exportar', 'noviembre.csv', '--json']);
  });
});
