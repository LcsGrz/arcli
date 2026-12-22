import { describe, expect, it } from 'vitest';

import { InputValidationError } from '../../../lib/errors/app-error';
import { type CsvVoucher, invoiceA, ISSUED_COLUMNS, issuedCsv } from '../../../testing/issued-csv';
import { upcomingModule } from '../../../testing/upcoming-module';
import type { VoucherRecord } from '../voucher-record-store';

/**
 * El archivo de emitidos de "Mis Comprobantes" pasado a comprobantes para guardar (`voucher-import.ts`), sin base ni
 * ARCA. Lo que depende de lo guardado (otro CAE, otro número) se decide después: ver comprobantes.importar.test.ts.
 */
type ImportedRow =
  | { readonly kind: 'comprobante'; readonly linea: number; readonly record: VoucherRecord }
  | {
      readonly kind: 'no-importable';
      readonly linea: number;
      readonly motivo: 'ilegible' | 'moneda-extranjera' | 'rango' | 'tipo-desconocido';
    };

interface ImportModule {
  /** Un archivo que no es el de emitidos, o al que le falta una columna, es un `InputValidationError`. */
  readonly readIssuedVouchers: (text: string) => readonly ImportedRow[];
}

const readRows = async (text: string) =>
  (await upcomingModule<ImportModule>('modules/vouchers/voucher-import.ts')).readIssuedVouchers(text);

/** El registro de un archivo con ese solo comprobante. */
async function recordOf(voucher: CsvVoucher): Promise<VoucherRecord> {
  const [row, ...others] = await readRows(issuedCsv([voucher]));

  expect(others).toEqual([]);
  expect(row).toMatchObject({ kind: 'comprobante' });

  return (row as Extract<ImportedRow, { kind: 'comprobante' }>).record;
}

const CAE = '86400000000001';
const invoiceC: CsvVoucher = { cae: CAE, numero: 12, total: 169_210 };

describe('cada dato en su lugar', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails('una Factura A, con el IVA por alícuota y la suma como viene', async () => {
    const record = await recordOf(
      invoiceA({
        alicuotas: {
          '0%': { neto: 5000 },
          '10,5%': { iva: 1050, neto: 10_000 },
          '2,5%': { iva: 100, neto: 4000 },
          '21%': { iva: 21_000, neto: 100_000 },
          '27%': { iva: 270, neto: 1000 },
          '5%': { iva: 100, neto: 2000 },
        },
        cae: CAE,
        exento: 300,
        fecha: '2026-10-31',
        iva: 22_520,
        neto: 122_000,
        noGravado: 200,
        numero: 7,
        puntoVenta: 5,
        total: 145_420,
        tributos: 400,
      }),
    );

    expect(record).toMatchObject({
      cae: CAE,
      cotizacion: '1.000000',
      exentoCentavos: 300,
      fecha: '2026-10-31',
      fuente: 'importado',
      ivaCentavos: 22_520,
      moneda: 'PES',
      netoCentavos: 122_000,
      noGravadoCentavos: 200,
      numero: 7,
      puntoVenta: 5,
      receptorNombre: 'CLIENTE DE PRUEBA SA',
      receptorNumeroDocumento: '30712345671',
      receptorTipoDocumento: 80,
      servicio: 'wsfe',
      tipo: 1,
      totalCentavos: 145_420,
      tributosCentavos: 400,
    });

    // Los códigos de ARCA de cada alícuota. Si se decide no guardar el detalle por alícuota, este bloque se va.
    expect(record.alicuotasIva?.toSorted((a, b) => a.alicuotaId - b.alicuotaId)).toEqual([
      { alicuotaId: 3, baseCentavos: 5000, importeCentavos: 0 },
      { alicuotaId: 4, baseCentavos: 10_000, importeCentavos: 1050 },
      { alicuotaId: 5, baseCentavos: 100_000, importeCentavos: 21_000 },
      { alicuotaId: 6, baseCentavos: 1000, importeCentavos: 270 },
      { alicuotaId: 8, baseCentavos: 2000, importeCentavos: 100 },
      { alicuotaId: 9, baseCentavos: 4000, importeCentavos: 100 },
    ]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('las alícuotas vacías no están: no son 0', async () => {
    const { alicuotasIva } = await recordOf(invoiceA({ cae: CAE, numero: 7 }));

    expect(alicuotasIva).toEqual([{ alicuotaId: 5, baseCentavos: 100_000, importeCentavos: 21_000 }]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('nunca queda con el detalle completo: el archivo no trae todo', async () => {
    expect((await recordOf(invoiceA({ cae: CAE, numero: 7 }))).detalleCompleto ?? false).toBe(false);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('sin nombre del receptor, no se sabe: no es un texto vacío', async () => {
    expect((await recordOf(invoiceC)).receptorNombre).toBeUndefined();
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('una nota de crédito queda en positivo, como en la base', async () => {
    expect(await recordOf({ ...invoiceC, tipo: 13 })).toMatchObject({ tipo: 13, totalCentavos: 169_210 });
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('una E en pesos es del servicio de exportación', async () => {
    expect(await recordOf({ ...invoiceC, tipo: 19 })).toMatchObject({ servicio: 'wsfex', tipo: 19 });
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each([
    ['0,07', 7],
    ['4,35', 435],
    ['1692,1', 169_210],
    ['1692', 169_200],
    ['123456789,99', 12_345_678_999],
  ])('un total de %s son %i centavos', async (cell, cents) => {
    expect((await recordOf({ ...invoiceC, raw: { 'Imp. Total': cell } })).totalCentavos).toBe(cents);
  });
});

describe('B y C con el neto y el IVA en 0: no se informaron', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails.each([6, 7, 8, 9, 11, 12, 13, 15, 206, 208, 211, 213])('tipo %i: quedan vacíos', async (tipo) => {
    const record = await recordOf({ ...invoiceC, tipo });

    expect([record.netoCentavos, record.ivaCentavos]).toEqual([undefined, undefined]);
    expect(record.alicuotasIva ?? []).toEqual([]);
    expect(record.totalCentavos).toBe(169_210);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('una B que sí los trae los guarda', async () => {
    expect(await recordOf(invoiceA({ cae: CAE, numero: 7, tipo: 6 }))).toMatchObject({
      ivaCentavos: 21_000,
      netoCentavos: 100_000,
    });
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('en una A toda exenta, el 0 es 0', async () => {
    const record = await recordOf({ ...invoiceC, exento: 169_210, tipo: 1 });

    expect(record).toMatchObject({ exentoCentavos: 169_210, ivaCentavos: 0, netoCentavos: 0 });
  });
});

describe('las columnas van por nombre', () => {
  const vouchers = [invoiceA({ cae: CAE, numero: 7 }), { ...invoiceC, cae: '86400000000002' }];

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each([
    ['en otro orden', { reorder: (columns: readonly string[]) => columns.toReversed() }],
    ['con una de más en el medio', { reorder: (columns: readonly string[]) => columns.toSpliced(3, 0, 'Otra') }],
    ['con BOM y CRLF', { bom: true, newline: '\r\n' as const }],
  ])('%s: da lo mismo', async (_name, options) => {
    const expected = await readRows(issuedCsv(vouchers));

    expect(expected.map(({ kind }) => kind)).toEqual(['comprobante', 'comprobante']);
    expect(await readRows(issuedCsv(vouchers, options))).toEqual(expected);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each([
    'Fecha de Emisión',
    'Tipo de Comprobante',
    'Punto de Venta',
    'Número Desde',
    'Número Hasta',
    'Cód. Autorización',
    'Moneda',
    'Imp. Total',
  ])('sin la columna %s, el error la nombra', async (missing) => {
    expect(ISSUED_COLUMNS).toContain(missing);

    const text = issuedCsv(vouchers, { reorder: (columns) => columns.filter((column) => column !== missing) });

    // Con todas anda: lo que falla es la columna.
    expect(await readRows(issuedCsv(vouchers))).toHaveLength(2);

    const error: unknown = await readRows(text).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(InputValidationError);
    expect((error as Error).message).toContain(missing);
  });
});

describe('las filas que no se importan', () => {
  const good = invoiceA({ cae: '86400000000009', numero: 9 });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each<readonly [string, Partial<CsvVoucher>, string]>([
    ['en otra moneda', { cotizacion: '1450,5', moneda: 'USD' }, 'moneda-extranjera'],
    ['de un tipo que ARCLI no conoce', { tipo: 51 }, 'tipo-desconocido'],
    ['con un rango', { numeroHasta: 15 }, 'rango'],
    ['con una fecha que no existe', { fecha: '2026-02-30' }, 'ilegible'],
    ['con la fecha al revés', { fecha: '05/10/2026' }, 'ilegible'],
    ['sin CAE', { cae: '' }, 'ilegible'],
    ['con un número que no es un número', { raw: { 'Número Desde': 'doce' } }, 'ilegible'],
    ['con el número en 0', { numero: 0 }, 'ilegible'],
    ['sin total', { raw: { 'Imp. Total': '' } }, 'ilegible'],
    ['con un total con tres decimales', { raw: { 'Imp. Total': '1692,105' } }, 'ilegible'],
  ])('%s: dice la línea y el motivo, y las demás siguen', async (_name, changes, motivo) => {
    const rows = await readRows(issuedCsv([good, { ...invoiceC, ...changes }, { ...good, cae: CAE, numero: 10 }]));

    expect(rows.map(({ kind, linea }) => [kind, linea])).toEqual([
      ['comprobante', 2],
      ['no-importable', 3],
      ['comprobante', 4],
    ]);
    expect(rows[1]).toMatchObject({ motivo });
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('una fila cortada es ilegible: no toma los datos de otra columna', async () => {
    const [header = '', row = ''] = issuedCsv([invoiceC]).split('\n');
    const rows = await readRows(`${header}\n${row.split(';').slice(0, 12).join(';')}\n`);

    expect(rows).toMatchObject([{ kind: 'no-importable', linea: 2, motivo: 'ilegible' }]);
  });
});
