import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { VoucherRecord } from '../../../modules/vouchers/voucher-record-store';
import { type CsvVoucher, invoiceA } from '../../../testing/issued-csv';

import {
  ALICUOTAS_FILE,
  CBTE_FILE,
  expectNoticeInText,
  importIssued,
  incompleteNovember,
  neighbors,
  november,
  seed,
  useVatBookCommand,
  voucher,
  without,
  writtenFile,
} from './libro-iva.fixture';

/**
 * Una A o B importada del CSV de emitidos de ARCA, sin su detalle: entra en el Libro IVA si los importes del archivo
 * cierran al centavo, y si no, el libro pide el detalle. Los bordes del mes están siempre confirmados con vecinos
 * emitidos con ARCLI; los de una serie importada están en libro-iva.importado.serie.test.ts.
 */
vi.mock('../../../services/arca/arca-client.factory', async () => {
  const { arcaCalls: calls } = await import('./libro-iva.fixture');

  return {
    ArcaClientFactory: class {
      public create(): never {
        calls.count += 1;

        throw new Error('El Libro IVA no va a ARCA.');
      }
    },
  };
});

useVatBookCommand();

const CAE = '86400000000101';

/** La A 101 del pv 3, de $ 1.000 + 21 %, en el archivo. */
const inFile = (changes: Partial<CsvVoucher> = {}): CsvVoucher =>
  invoiceA({ cae: CAE, fecha: '2026-11-10', numero: 101, ...changes });

/** El mismo comprobante con el detalle completo, como lo da ARCA. */
const detailed = (changes: Partial<VoucherRecord> = {}): VoucherRecord =>
  voucher({
    alicuotasIva: [{ alicuotaId: 5, baseCentavos: 100_000, importeCentavos: 21_000 }],
    cae: CAE,
    fecha: '2026-11-10',
    fuente: 'arca',
    ivaCentavos: 21_000,
    netoCentavos: 100_000,
    numero: 101,
    receptorNombre: 'CLIENTE DE PRUEBA SA',
    receptorNumeroDocumento: '30712345671',
    tipo: 1,
    totalCentavos: 121_000,
    ...changes,
  });

const around = (tipo: number, hasta = 101) => neighbors({ desde: 101, hasta, puntoVenta: 3, tipo });

const files = (environment: 'produccion' | 'testing' = 'produccion') =>
  [CBTE_FILE, ALICUOTAS_FILE].map((name) => writtenFile(name, '202611', environment).toString('latin1'));

describe('importada, y sus importes cierran', () => {
  it.each<[string, Partial<CsvVoucher>, Partial<VoucherRecord>]>([
    ['una A con una alícuota', {}, {}],
    [
      'una A con dos alícuotas',
      {
        alicuotas: { '10,5%': { iva: 5250, neto: 50_000 }, '21%': { iva: 21_000, neto: 100_000 } },
        iva: 26_250,
        neto: 150_000,
        total: 176_250,
      },
      {
        alicuotasIva: [
          { alicuotaId: 4, baseCentavos: 50_000, importeCentavos: 5250 },
          { alicuotaId: 5, baseCentavos: 100_000, importeCentavos: 21_000 },
        ],
        ivaCentavos: 26_250,
        netoCentavos: 150_000,
        totalCentavos: 176_250,
      },
    ],
    [
      'una A con exento y no gravado',
      { exento: 30_000, noGravado: 4000, total: 155_000 },
      { exentoCentavos: 30_000, noGravadoCentavos: 4000, totalCentavos: 155_000 },
    ],
    [
      'una A solo exenta',
      { alicuotas: {}, exento: 50_000, iva: 0, neto: 0, total: 50_000 },
      { alicuotasIva: [], exentoCentavos: 50_000, ivaCentavos: 0, netoCentavos: 0, totalCentavos: 50_000 },
    ],
    ['una B con neto, IVA y alícuotas', { tipo: 6 }, { tipo: 6 }],
    [
      'una B toda exenta',
      { alicuotas: {}, exento: 50_000, iva: 0, neto: 0, tipo: 6, total: 50_000 },
      { alicuotasIva: [], exentoCentavos: 50_000, ivaCentavos: 0, netoCentavos: 0, tipo: 6, totalCentavos: 50_000 },
    ],
  ])('%s: los archivos son idénticos a los de la misma con el detalle completo', async (_name, csv, record) => {
    const { tipo = 1 } = csv;

    // El mismo mes en las dos bases: en testing, el comprobante con su detalle; en producción, el del archivo.
    await seed([detailed(record), ...around(tipo)], 'testing');
    await seed(around(tipo));
    await importIssued([inFile(csv)]);
    await november('--testing');

    const { comprobantes } = await november();

    expect(comprobantes.cantidad).toBe(1);
    expect(files()).toEqual(files('testing'));
  });

  it('el aviso cuenta solo las importadas sin el detalle de ARCA, en el texto y en el --json', async () => {
    const numbers = [101, 102, 103, 104, 105, 106];

    await seed([
      ...around(1, 106),
      ...numbers.slice(3).map((numero) => voucher({ fecha: '2026-11-12', numero, tipo: 1 })),
    ]);
    // 101 y 102, del archivo; 103, del archivo y completada por ARCA; 104 a 106, emitidas con ARCLI.
    await importIssued(
      numbers.slice(0, 3).map((numero) => inFile({ cae: String(86_400_000_000_000 + numero), numero })),
    );
    await seed([detailed({ cae: '86400000000103', numero: 103 })]);

    const { comprobantes, notices } = await november();

    expect(comprobantes.cantidad).toBe(6);
    expect(notices).toEqual([expect.stringMatching(/\b2\b/)]);
    expect(notices[0]).toMatch(/archivo/i);
    await expectNoticeInText(notices[0]);
  });
});

describe('importada, y hace falta el detalle de ARCA', () => {
  it.each<[string, Partial<CsvVoucher>]>([
    ['una B con el neto y el IVA en 0', { alicuotas: {}, iva: 0, neto: 0, tipo: 6 }],
    ['una A sin las alícuotas', { alicuotas: {} }],
    ['una A con el total en 0', { alicuotas: {}, iva: 0, neto: 0, total: 0 }],
    ['una A con una alícuota a medias', { alicuotas: { '21%': { neto: 100_000 } } }],
    ['las bases suman 1 centavo menos que el neto', { alicuotas: { '21%': { iva: 21_000, neto: 99_999 } } }],
    ['los importes de IVA suman 1 centavo más que el IVA', { alicuotas: { '21%': { iva: 21_001, neto: 100_000 } } }],
  ])('%s: frena y dice el comando que lo trae', async (_name, csv) => {
    const { tipo = 1 } = csv;

    await seed(around(tipo));
    await importIssued([inFile(csv)]);

    expect(await incompleteNovember()).toMatchObject({
      bordes: [],
      huecos: [],
      noRepresentables: [],
      sinDetalle: [
        {
          comando: `arcli consultar ${tipo === 1 ? 'fa' : 'fb'} 101 --pv 3 --arca`,
          numero: 101,
          puntoVenta: 3,
          tipo,
        },
      ],
    });
  });

  it('una E, aunque su total esté en el exento', async () => {
    await seed(neighbors({ desde: 31, hasta: 31, puntoVenta: 4, tipo: 19 }));
    await importIssued([
      { cae: CAE, exento: 100_000, fecha: '2026-11-10', numero: 31, puntoVenta: 4, tipo: 19, total: 100_000 },
    ]);

    expect(await incompleteNovember()).toMatchObject({
      bordes: [],
      noRepresentables: [],
      sinDetalle: [{ comando: 'arcli consultar fe 31 --pv 4 --arca', numero: 31, puntoVenta: 4, tipo: 19 }],
    });
  });

  it('una que cierra y otra que no: frena, y nombra solo la que no cierra', async () => {
    await seed(around(1, 102));
    await importIssued([inFile(), inFile({ alicuotas: {}, cae: '86400000000102', numero: 102 })]);

    expect((await incompleteNovember()).sinDetalle.map(({ numero }) => numero)).toEqual([102]);
  });

  it('con otros tributos y que cierra: frena por los tributos, no por el detalle', async () => {
    await seed(around(1));
    await importIssued([inFile({ total: 126_000, tributos: 5000 })]);

    expect(await incompleteNovember()).toMatchObject({
      noRepresentables: [{ motivo: 'con-tributos', numero: 101, puntoVenta: 3, tipo: 1 }],
      sinDetalle: [],
    });
  });
});

describe('importada, y después consultada en ARCA', () => {
  beforeEach(async () => {
    await seed(around(1));
  });

  it('con el detalle completo valen los datos de ARCA, y no hay aviso', async () => {
    const fromArca = detailed({
      alicuotasIva: [{ alicuotaId: 4, baseCentavos: 100_000, importeCentavos: 10_500 }],
      exentoCentavos: 10_500,
      ivaCentavos: 10_500,
    });

    await seed([fromArca, ...around(1)], 'testing');
    await importIssued([inFile()]);
    await seed([fromArca]);
    await november('--testing');

    expect((await november()).notices).toEqual([]);
    expect(files()).toEqual(files('testing'));
  });

  describe('ARCA informa menos alícuotas que el archivo: el detalle queda incompleto y decide la misma suma', () => {
    const twoAliquots = inFile({
      alicuotas: { '10,5%': { iva: 5250, neto: 50_000 }, '21%': { iva: 21_000, neto: 100_000 } },
      iva: 26_250,
      neto: 150_000,
      total: 176_250,
    });

    it('con el mismo neto e IVA, cierra y entra con el aviso', async () => {
      await importIssued([twoAliquots]);
      await seed([detailed({ ivaCentavos: 26_250, netoCentavos: 150_000, totalCentavos: 176_250 })]);

      const { comprobantes, notices } = await november();

      expect(comprobantes.cantidad).toBe(1);
      expect(notices).toEqual([expect.stringMatching(/\b1\b/)]);
    });

    it('con otro neto e IVA, no cierra y frena', async () => {
      await importIssued([twoAliquots]);
      await seed([detailed({ exentoCentavos: 55_250, totalCentavos: 176_250 })]);

      expect((await incompleteNovember()).sinDetalle).toMatchObject([{ numero: 101 }]);
    });
  });
});

it.each(['emitido', 'arca'])('una de fuente "%s" sin el detalle completo frena, aunque cierre', async (fuente) => {
  await seed([without(detailed({ fuente }), 'detalleCompleto'), ...around(1)]);

  expect((await incompleteNovember()).sinDetalle).toMatchObject([
    { comando: 'arcli consultar fa 101 --pv 3 --arca', numero: 101 },
  ]);
});
