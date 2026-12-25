import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { VoucherRecord } from '../../../modules/vouchers/voucher-record-store';
import { invoiceA } from '../../../testing/issued-csv';

import type { PeriodVouchersJson } from './comprobantes.fixture';
import { arcaHas, emitted, importAll, invoiceC, nextCae, saved, store } from './comprobantes.importar.fixture';
import { location, plain, queries, run, usePendingCommands, writeConfig } from './pendientes.fixture';

/**
 * Qué hacen los demás comandos con un comprobante importado de un archivo, que no tiene el detalle completo. El PDF, en
 * src/cli/__tests__/pdf-generar.test.ts.
 */
vi.mock('../../interactive/prompts', async (original) => ({
  ...(await original<typeof import('../../interactive/prompts')>()),
  confirm: vi.fn(),
}));

usePendingCommands();

beforeEach(() => writeConfig({ entornoPorDefecto: 'produccion' }));

/** Como lo tiene que dejar la importación: sin el detalle completo ni sus listas. */
const importedRecord = (voucher: Parameters<typeof emitted>[0], changes: Partial<VoucherRecord> = {}) =>
  emitted(voucher, {
    alicuotasIva: undefined,
    asociados: undefined,
    concepto: undefined,
    detalleCompleto: false,
    fuente: 'importado',
    ivaCentavos: voucher.iva,
    netoCentavos: voucher.neto,
    opcionales: undefined,
    receptorNombre: voucher.receptorNombre,
    tributos: undefined,
    ...changes,
  });

async function json<T>(...args: readonly string[]): Promise<T> {
  const { code, stderr, stdout } = await run(...args, '--json');

  expect(code, stderr).toBe(0);

  return JSON.parse(stdout) as T;
}

const october = () => json<PeriodVouchersJson>('comprobantes', '--periodo', '10/2026');

describe('con lo que guarda la base hoy', () => {
  it('`comprobantes` los lista y los suma, y las notas de crédito restan', async () => {
    await store().saveAll([
      importedRecord(invoiceC(12, { total: 100_000 })),
      importedRecord(invoiceC(2, { tipo: 13, total: 30_000 })),
    ]);

    const { comprobantes, totales } = await october();

    expect(comprobantes).toMatchObject([
      { iva: null, neto: null, total: 1000 },
      { iva: null, neto: null, total: -300 },
    ]);
    expect(totales).toEqual([{ cantidad: 2, moneda: 'PES', total: 700 }]);
  });

  it('el Libro IVA no se arma con uno importado: pide traerlo de ARCA', async () => {
    await store().save(importedRecord(invoiceA({ cae: nextCae(), numero: 7 })));

    const { code, stderr } = await run(
      ...['libro-iva', '--periodo', '10/2026', '--carpeta', location().dataDirectory, '--json'],
    );

    expect(code).not.toBe(0);
    expect(JSON.parse(stderr)).toMatchObject({ codigo: 'VAT_BOOK_INCOMPLETE' });
    expect(stderr).toMatch(/arcli (consultar|ultimos) fa/);
  });

  it('`consultar` lo pide a ARCA y lo completa, con el nombre que trajo el archivo', async () => {
    const voucher = invoiceC(12, { receptorNombre: 'CLIENTE DE PRUEBA' });

    await store().save(importedRecord(voucher));
    arcaHas(voucher);
    await json('consultar', 'fc', '12', '--pv', '3');

    expect(queries()).toHaveLength(1);
    expect((await saved()).get(voucher.cae)).toMatchObject({
      detalleCompleto: true,
      netoCentavos: 100_000,
      receptorNombre: 'CLIENTE DE PRUEBA',
    });
  });
});

describe('uno importado que ARCA no da', () => {
  const NOT_FOUND = 'está guardada en esta computadora, pero ARCA (producción) no da su detalle.';

  it.each([
    ['consultar', ['consultar', 'fc', '12', '--pv', '3']],
    ['consultar --arca', ['consultar', 'fc', '12', '--pv', '3', '--arca']],
    ['pdf generar', ['pdf', 'generar', 'fc', '12', '--pv', '3']],
  ])('`%s` dice que está guardado y que ARCA no da su detalle, con el mismo código', async (_name, command) => {
    await store().save(importedRecord(invoiceC(12)));

    const { code, stderr, stdout } = await run(...command, '--json');

    expect(code).toBe(1);
    expect(stdout).toBe('');
    expect(JSON.parse(stderr)).toEqual({
      codigo: 'VOUCHER_NOT_FOUND',
      detalles: null,
      error: `La factura C N° 00003-00000012 ${NOT_FOUND}`,
      sugerencia: 'Lo guardado se ve con `arcli comprobantes fc --periodo 05/10/2026 --pv 3 --produccion`.',
    });

    const text = plain((await run(...command)).stderr);

    expect(text).toContain('está guardada en esta computadora');
    expect(text).toContain('arcli comprobantes fc --periodo 05/10/2026');
    expect(text).not.toContain('No existe');
  });

  it('el comando que sugiere lo muestra', async () => {
    await store().save(importedRecord(invoiceC(12)));

    const { stderr } = await run('consultar', 'fc', '12', '--pv', '3', '--json');
    const [, command = ''] = /`arcli ([^`]+)`/.exec((JSON.parse(stderr) as { sugerencia: string }).sugerencia) ?? [];
    const { comprobantes } = await json<PeriodVouchersJson>(...command.split(' '));

    expect(comprobantes).toMatchObject([{ numero: 12, total: 1000 }]);
  });

  it('uno que no está guardado sigue sin existir', async () => {
    const { stderr } = await run('consultar', 'fc', '12', '--pv', '3', '--json');

    expect(JSON.parse(stderr)).toMatchObject({
      codigo: 'VOUCHER_NOT_FOUND',
      error: 'No existe la factura C N° 00003-00000012 en ARCA (producción).',
      sugerencia: null,
    });
  });
});

describe('importados con el comando', () => {
  it('`comprobantes` los suma con los emitidos, y las notas de crédito restan', async () => {
    const mine = invoiceC(11, { total: 5000 });

    await store().save(emitted(mine));
    await importAll([mine, invoiceC(12, { total: 100_000 }), invoiceC(2, { tipo: 13, total: 30_000 })]);

    expect((await october()).totales).toEqual([{ cantidad: 3, moneda: 'PES', total: 750 }]);
  });

  it.each([
    ['consultar', ['consultar', 'fa', '42', '--pv', '3']],
    ['ultimos', ['ultimos', 'fa', '--pv', '3', '--cantidad', '1']],
  ])('`%s` completa una A de dos alícuotas, aunque ARCA las dé en otro orden', async (_name, command) => {
    const mine = invoiceC(11);
    // El último número que da el ARCA falso, sumando las emisiones, es el 41.
    const numero = command[0] === 'ultimos' ? 41 : 42;
    const voucher = invoiceA({
      alicuotas: { '10,5%': { iva: 1050, neto: 10_000 }, '21%': { iva: 21_000, neto: 100_000 } },
      cae: nextCae(),
      iva: 22_050,
      neto: 110_000,
      numero,
      total: 132_050,
    });

    await store().save(emitted(mine));
    await importAll([mine, voucher]);
    arcaHas(voucher, {
      Iva: {
        AlicIva: [
          { BaseImp: 1000, Id: 5, Importe: 210 },
          { BaseImp: 100, Id: 4, Importe: 10.5 },
        ],
      },
    });
    await json(...command);

    const record = (await saved()).get(voucher.cae);

    expect(record).toMatchObject({ detalleCompleto: true, receptorNombre: 'CLIENTE DE PRUEBA SA' });
    // En el orden en que las da ARCA.
    expect(record?.alicuotasIva?.map(({ alicuotaId }) => alicuotaId)).toEqual([5, 4]);
  });

  it('con otras alícuotas que las del archivo, valen las de ARCA y queda completo', async () => {
    const mine = invoiceC(11);
    const voucher = invoiceA({ cae: nextCae(), numero: 42 });

    await store().save(emitted(mine));
    await importAll([mine, voucher]);
    arcaHas(voucher, {
      Iva: {
        AlicIva: [
          { BaseImp: 600, Id: 5, Importe: 126 },
          { BaseImp: 400, Id: 6, Importe: 84 },
        ],
      },
    });
    await json('consultar', 'fa', '42', '--pv', '3');

    expect((await saved()).get(voucher.cae)).toMatchObject({
      alicuotasIva: [
        { alicuotaId: 5, baseCentavos: 60_000, importeCentavos: 12_600 },
        { alicuotaId: 6, baseCentavos: 40_000, importeCentavos: 8400 },
      ],
      detalleCompleto: true,
    });
  });
});
