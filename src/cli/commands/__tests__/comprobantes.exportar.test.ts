import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { addIssuer } from '../../../modules/config/add-issuer';
import type { VoucherRecord } from '../../../modules/vouchers/voucher-record-store';
import { openConfigFiles } from '../../../services/files/config-files';
import { readSheet } from '../../../testing/read-xlsx';

import {
  comprobantes,
  csvNumber,
  csvRows,
  EVERY_TYPE,
  EVERY_TYPE_TOTAL,
  exported,
  exportPath,
  inputError,
  oneOfEachType,
  parseCsv,
  type PeriodVouchersJson,
  voucherFor,
} from './comprobantes.fixture';
import {
  CUIT,
  exportVoucher,
  json,
  jsonError,
  neighbors,
  outFolder,
  seed,
  seen,
  useVatBookCommand,
  voucher,
  without,
  writtenEntries,
} from './libro-iva.fixture';

/** Tests de `arcli comprobantes --exportar` y del `--json`: lo que se lleva el contador. */

vi.mock('node:fs', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs')>();

  return { ...original, writeFileSync: vi.fn(original.writeFileSync) };
});

const writeMock = vi.mocked(writeFileSync);

useVatBookCommand();

afterEach(() => {
  writeMock.mockReset();
});

const NOVEMBER = ['--periodo', '11/2026'] as const;

/** Exporta noviembre a ese archivo de la carpeta de salida. */
async function exportNovember(name: string, ...args: readonly string[]) {
  const result = await comprobantes(...NOVEMBER, '--exportar', exportPath(name), ...args);

  expect(result.code, seen(result)).toBe(0);

  return result;
}

/** Una fa en pesos, una nca y una fe en dólares, con sus vecinos: a noviembre no le falta nada. */
const THREE_VOUCHERS: readonly VoucherRecord[] = [
  voucher({
    cae: '86000000000001',
    fecha: '2026-11-03',
    numero: 101,
    receptorNumeroDocumento: '30711111111',
    tipo: 1,
  }),
  voucher({
    alicuotasIva: [{ alicuotaId: 5, baseCentavos: 100_000, importeCentavos: 21_000 }],
    cae: '86000000000004',
    fecha: '2026-11-10',
    ivaCentavos: 21_000,
    netoCentavos: 100_000,
    numero: 15,
    receptorNumeroDocumento: '30711111111',
    tipo: 3,
    totalCentavos: 121_000,
  }),
  exportVoucher({
    cae: '86000000000009',
    cotizacion: '1450.500000',
    fecha: '2026-11-21',
    moneda: 'DOL',
    numero: 31,
    tipo: 19,
    totalCentavos: 250_000,
  }),
];

const seedThree = () =>
  seed([
    ...THREE_VOUCHERS,
    ...neighbors({ desde: 101, hasta: 101, puntoVenta: 3, tipo: 1 }),
    ...neighbors({ desde: 15, hasta: 15, puntoVenta: 3, tipo: 3 }),
    ...neighbors({ desde: 31, hasta: 31, puntoVenta: 4, tipo: 19 }),
  ]);

describe('arcli comprobantes --exportar: CSV', () => {
  it('UTF-8 con BOM, una fila por comprobante y cada dato en su columna, con coma decimal', async () => {
    await seedThree();
    await exportNovember('noviembre.csv');

    expect(exported('noviembre.csv').startsWith('\uFEFF')).toBe(true);

    const rows = csvRows('noviembre.csv');

    expect(rows).toHaveLength(3);
    expect(rows.find(({ cae }) => cae === '86000000000001')).toMatchObject({
      documento: '30711111111',
      exento: '0,00',
      fecha: '03/11/2026',
      iva: '2100,00',
      letra: 'A',
      moneda: 'PES',
      neto: '10000,00',
      'no gravado': '0,00',
      número: '101',
      'punto de venta': '3',
      receptor: 'ACME S.A.',
      total: '12100,00',
      tributos: '0,00',
    });

    const exportRow = rows.find(({ cae }) => cae === '86000000000009');

    expect(exportRow).toMatchObject({
      documento: '12-3456789',
      letra: 'E',
      moneda: 'DOL',
      receptor: 'Acme Inc.',
      total: '2500,00',
    });
    expect(csvNumber(exportRow?.cotización ?? '')).toBe(1450.5);
  });

  it('las notas de crédito van en negativo, con su neto y su IVA', async () => {
    await seedThree();
    await exportNovember('noviembre.csv');

    expect(csvRows('noviembre.csv').find(({ cae }) => cae === '86000000000004')).toMatchObject({
      iva: '-210,00',
      neto: '-1000,00',
      total: '-1210,00',
    });
  });

  it('las partes dan el total: neto, no gravado, exento, IVA y tributos, también en una nota de crédito', async () => {
    const parts = {
      exentoCentavos: 30_000,
      ivaCentavos: 21_000,
      netoCentavos: 100_000,
      noGravadoCentavos: 20_050,
      totalCentavos: 176_050,
      tributos: [{ importeCentavos: 5000, tributoId: 2 }],
      tributosCentavos: 5000,
    } as const;

    await seed([voucher({ ...parts, fecha: '2026-11-03', numero: 1, tipo: 6 })]);
    await seed([voucher({ ...parts, fecha: '2026-11-04', numero: 1, tipo: 8 })]);
    await exportNovember('noviembre.csv');

    const rows = csvRows('noviembre.csv');

    expect(rows).toEqual([
      expect.objectContaining({
        exento: '300,00',
        iva: '210,00',
        neto: '1000,00',
        'no gravado': '200,50',
        total: '1760,50',
        tributos: '50,00',
      }),
      expect.objectContaining({
        exento: '-300,00',
        iva: '-210,00',
        neto: '-1000,00',
        'no gravado': '-200,50',
        total: '-1760,50',
        tributos: '-50,00',
      }),
    ]);
  });

  it('el documento de la E es el ID impositivo o, sin ese, la CUIT del país; consumidor final, vacío', async () => {
    await seed([
      voucherFor(19, 10_000, { cae: '86000000000101', numero: 1, receptorIdImpositivo: 'US-000-TEST' }),
      without(
        voucherFor(19, 10_000, { cae: '86000000000102', numero: 2, receptorCuitPais: '55000002126' }),
        'receptorIdImpositivo',
      ),
      voucherFor(6, 10_000, {
        cae: '86000000000103',
        numero: 1,
        receptorNumeroDocumento: '0',
        receptorTipoDocumento: 99,
      }),
    ]);
    await exportNovember('noviembre.csv');
    await exportNovember('noviembre.json');

    const byCae = Object.fromEntries(csvRows('noviembre.csv').map(({ cae, documento }) => [cae, documento]));

    expect(byCae).toEqual({
      '86000000000101': 'US-000-TEST',
      '86000000000102': '55000002126',
      '86000000000103': '',
    });

    const { comprobantes: saved } = JSON.parse(exported('noviembre.json')) as PeriodVouchersJson;

    expect(Object.fromEntries(saved.map(({ cae, numeroDocumento }) => [cae, numeroDocumento]))).toEqual({
      '86000000000101': 'US-000-TEST',
      '86000000000102': '55000002126',
      '86000000000103': null,
    });
  });

  it('con todos los tipos, la suma de la columna Total es el total, y cada tipo se distingue', async () => {
    await seed(oneOfEachType());
    await exportNovember('noviembre.csv');

    const rows = csvRows('noviembre.csv');

    expect(rows.map(({ letra }) => letra).toSorted()).toEqual(EVERY_TYPE.map(({ letra }) => letra).toSorted());
    expect(rows.reduce((sum, { total }) => sum + csvNumber(total), 0)).toBe(EVERY_TYPE_TOTAL);
    expect(new Set(rows.map(({ letra, tipo }) => `${tipo} ${letra}`)).size).toBe(EVERY_TYPE.length);
  });

  it('un nombre con el separador, comillas o un salto de línea queda entero en su celda', async () => {
    const names = ['Pérez; Hijos', 'El "Ñandú" SRL', 'Dos\nrenglones'];

    await seed(names.map((receptorNombre, index) => voucherFor(6, 10_000, { numero: index + 1, receptorNombre })));
    await exportNovember('noviembre.csv');

    expect(
      csvRows('noviembre.csv')
        .map(({ receptor }) => receptor)
        .toSorted(),
    ).toEqual(names.toSorted());
  });

  it.each(['=1+1', '+54 Servicios', '-Descuentos SA', '@SUMA(A1)'])(
    'un receptor que se llama %s no es una fórmula al abrirlo en Excel',
    async (receptorNombre) => {
      // Una nota de crédito: su importe negativo sí tiene que seguir siendo un número.
      await seed([voucherFor(8, 10_000, { numero: 1, receptorNombre })]);
      await exportNovember('noviembre.csv');

      const [row] = csvRows('noviembre.csv');

      expect(row?.receptor).toContain(receptorNombre);
      // Las comillas del CSV no alcanzan: Excel las saca antes de mirar el primer carácter.
      expect(row?.receptor).not.toMatch(/^[=+\-@]/);
      expect(row?.total).toBe('-100,00');
    },
  );

  it('el ID impositivo de la E tampoco es una fórmula en la columna Documento', async () => {
    await seed([voucherFor(19, 10_000, { numero: 1, receptorIdImpositivo: '=1+1' })]);
    await exportNovember('noviembre.csv');

    expect(csvRows('noviembre.csv').map(({ documento }) => documento)).toEqual(["'=1+1"]);
  });

  it('un dato que no está guardado queda vacío, no en cero', async () => {
    await seed([
      without(without(voucherFor(6, 10_000, { detalleCompleto: false, numero: 1 }), 'netoCentavos'), 'ivaCentavos'),
    ]);
    await exportNovember('noviembre.csv');

    expect(csvRows('noviembre.csv')).toEqual([expect.objectContaining({ iva: '', neto: '', total: '100,00' })]);
  });
});

describe('arcli comprobantes: el JSON', () => {
  it('--json: la forma entera, campo por campo', async () => {
    await seedThree();

    const result = json<PeriodVouchersJson>(await comprobantes(...NOVEMBER, '--json'));

    // El orden de las filas y de las monedas no es parte del contrato.
    expect({
      ...result,
      comprobantes: result.comprobantes.toSorted((left, right) => left.tipoArca - right.tipoArca),
      totales: result.totales.toSorted((left, right) => left.moneda.localeCompare(right.moneda)),
    }).toEqual({
      comprobantes: [
        {
          atajo: 'fa',
          cae: '86000000000001',
          comprobante: 'Factura A',
          cotizacion: 1,
          exento: 0,
          fecha: '2026-11-03',
          iva: 2100,
          letra: 'A',
          moneda: 'PES',
          neto: 10_000,
          noGravado: 0,
          numero: 101,
          numeroDocumento: 30711111111,
          puntoVenta: 3,
          receptor: 'ACME S.A.',
          tipoArca: 1,
          tipoDocumento: 80,
          total: 12_100,
          tributos: 0,
        },
        {
          atajo: 'nca',
          cae: '86000000000004',
          comprobante: 'Nota de crédito A',
          cotizacion: 1,
          exento: 0,
          fecha: '2026-11-10',
          iva: -210,
          letra: 'A',
          moneda: 'PES',
          neto: -1000,
          noGravado: 0,
          numero: 15,
          numeroDocumento: 30711111111,
          puntoVenta: 3,
          receptor: 'ACME S.A.',
          tipoArca: 3,
          tipoDocumento: 80,
          total: -1210,
          tributos: 0,
        },
        {
          atajo: 'fe',
          cae: '86000000000009',
          comprobante: 'Factura de exportación E',
          cotizacion: 1450.5,
          // WSFEX informa solo el total.
          exento: null,
          fecha: '2026-11-21',
          iva: null,
          letra: 'E',
          moneda: 'DOL',
          neto: null,
          noGravado: null,
          numero: 31,
          numeroDocumento: '12-3456789',
          puntoVenta: 4,
          receptor: 'Acme Inc.',
          tipoArca: 19,
          tipoDocumento: null,
          total: 2500,
          tributos: null,
        },
      ],
      completo: true,
      cuit: Number(CUIT),
      entorno: 'produccion',
      faltantes: [],
      filtros: { cliente: null, puntoVenta: null, tipoArca: null },
      periodo: { desde: '2026-11-01', hasta: '2026-11-30' },
      totales: [
        { cantidad: 1, moneda: 'DOL', total: 2500 },
        { cantidad: 2, moneda: 'PES', total: 10_890 },
      ],
    });
  });

  it('el .json exportado es el mismo documento que --json', async () => {
    await seedThree();
    await exportNovember('noviembre.json');

    const printed = json<PeriodVouchersJson>(await comprobantes(...NOVEMBER, '--json'));

    expect(printed.comprobantes).toHaveLength(3);
    expect(JSON.parse(exported('noviembre.json'))).toEqual(printed);
  });

  it('con varios CUIT, los comandos de lo que falta llevan --emisor también en el archivo', async () => {
    await seed(THREE_VOUCHERS);
    addIssuer(openConfigFiles(process.env.ARCLI_CONFIG_DIR ?? ''), { cuit: '30709965812' });
    await exportNovember('noviembre.json');

    const printed = json<PeriodVouchersJson>(await comprobantes(...NOVEMBER, '--json'));
    const file = JSON.parse(exported('noviembre.json')) as PeriodVouchersJson;

    expect(JSON.stringify(file.faltantes)).toContain(`--emisor ${CUIT}`);
    expect(file).toEqual(printed);
  });

  it('--json con --exportar: escribe el archivo y la salida sigue siendo un solo JSON', async () => {
    await seedThree();

    const result = json<PeriodVouchersJson>(await exportNovember('noviembre.csv', '--json'));

    expect(result.comprobantes).toHaveLength(3);
    expect(csvRows('noviembre.csv')).toHaveLength(3);
  });
});

describe('arcli comprobantes --exportar: el archivo', () => {
  it.each(['noviembre.xls', 'noviembre'])(
    '%s no es .xlsx, .csv ni .json: error de entrada, sin escribir',
    async (name) => {
      await seedThree();

      const error = await inputError(...NOVEMBER, '--exportar', exportPath(name));

      expect(error).toContain('.xlsx');
      expect(error).toContain('.csv');
      expect(error).toContain('.json');
      expect(writtenEntries()).toEqual([]);
    },
  );

  it.each(['noviembre.xlsx', 'noviembre.csv', 'noviembre.json'])(
    '%s ya existe: no lo pisa y sugiere --reemplazar; con --reemplazar, sí',
    async (name) => {
      await seedThree();
      writeFileSync(exportPath(name), 'el de antes');

      const error = jsonError(await comprobantes(...NOVEMBER, '--exportar', exportPath(name), '--json'));

      expect(`${error.error} ${error.sugerencia}`).toContain('--reemplazar');
      expect(exported(name)).toBe('el de antes');

      await exportNovember(name, '--reemplazar');

      const written = name.endsWith('.xlsx')
        ? JSON.stringify(readSheet(readFileSync(exportPath(name))))
        : exported(name);

      expect(written).toContain('86000000000001');
      expect(writtenEntries()).toEqual([name]);
    },
  );

  it('sin comprobantes escribe igual el archivo, vacío, y lo dice', async () => {
    const csv = await exportNovember('noviembre.csv');

    expect(csvRows('noviembre.csv')).toEqual([]);
    expect(seen(csv)).toContain('noviembre.csv');
    expect(seen(csv)).toMatch(/vac[ií]o|sin comprobantes/i);

    await exportNovember('noviembre.json');

    expect(JSON.parse(exported('noviembre.json'))).toMatchObject({ comprobantes: [], faltantes: [], totales: [] });
  });

  it('--reemplazar sin --exportar es un error de entrada que nombra los dos', async () => {
    const error = await inputError(...NOVEMBER, '--reemplazar');

    expect(error).toContain('--reemplazar');
    expect(error).toContain('--exportar');
  });

  /** El disco se llena a mitad de escribir cualquier archivo de la carpeta de salida. */
  function fillDisk(): void {
    const real = writeMock.getMockImplementation();

    writeMock.mockImplementation((path, data, options) => {
      if (!String(path).startsWith(outFolder())) {
        real?.(path, data, options);

        return;
      }

      real?.(path, String(data).slice(0, 20), options);

      throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC', syscall: 'write' });
    });
  }

  it('si la escritura se corta, falla y no deja un archivo a medias', async () => {
    await seedThree();
    fillDisk();

    const result = await comprobantes(...NOVEMBER, '--exportar', exportPath('noviembre.csv'));

    expect(result.code).toBe(1);
    expect(readdirSync(outFolder())).toEqual([]);
  });

  it('si se corta con --reemplazar, queda el de antes', async () => {
    await seedThree();
    writeFileSync(exportPath('noviembre.csv'), 'el de antes');
    fillDisk();

    const result = await comprobantes(...NOVEMBER, '--exportar', exportPath('noviembre.csv'), '--reemplazar');

    expect(result.code).toBe(1);
    expect(exported('noviembre.csv')).toBe('el de antes');
    expect(readdirSync(outFolder())).toEqual(['noviembre.csv']);
  });
});

describe('el lector de CSV de estos tests', () => {
  it('separa por `;`, saca las comillas y acepta CRLF', () => {
    expect(parseCsv('a;"b;""c""\nd"\r\n1;2\r\n')).toEqual([
      ['a', 'b;"c"\nd'],
      ['1', '2'],
    ]);
  });
});
