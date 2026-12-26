import { describe, expect, it, vi } from 'vitest';

import { memoryVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { storedExportRecord, storedRecord } from '../../vat-book/__tests__/fixtures/vat-book-records';
import { billingResult, exportResult } from '../../vouchers/__tests__/voucher-record.fixtures';
import type { StoredVoucherRecord, VoucherRecord } from '../../vouchers/voucher-record-store';
import { findRepeatedVouchers } from '../repeated-voucher';
import { billingToIssue, exportToIssue } from '../voucher-to-issue';

/** El aviso de que ya hay uno igual, para lo que se emite el 26/12/2026. */

type BillingPayload = NonNullable<Parameters<typeof billingResult>[0]>;
type ExportPayload = NonNullable<Parameters<typeof exportResult>[0]>;

/** Una de servicios de diciembre a ACME por $ 1.000. */
const billing = (payload: BillingPayload = {}, index = 1) =>
  billingToIssue(
    billingResult({
      CbteFch: '20261226',
      CbteTipo: 11,
      DocNro: 30711111111,
      FchServDesde: '20261201',
      FchServHasta: '20261231',
      ImpTotal: 1000,
      ...payload,
    }),
    index,
  );
const saved = (changes: Partial<VoucherRecord> = {}): StoredVoucherRecord =>
  storedRecord({
    fecha: '2026-12-24',
    numero: 152,
    receptorNombre: 'ACME',
    receptorNumeroDocumento: '30711111111',
    servicioDesde: '2026-12-01',
    servicioHasta: '2026-12-31',
    tipo: 11,
    totalCentavos: 100_000,
    ...changes,
  });
const credit = (changes: Partial<VoucherRecord> = {}) =>
  saved({
    asociados: [{ numero: 152, puntoVenta: 3, tipo: 11 }],
    fecha: '2027-01-20',
    numero: 1,
    tipo: 13,
    ...changes,
  });

/** De USD 1.500 a ACME LLC. */
const exported = (payload: ExportPayload = {}) =>
  exportToIssue(exportResult({ Fecha_cbte: '20261226', ...payload }).payload);
const savedExport = (changes: Partial<VoucherRecord> = {}) =>
  storedExportRecord({ fecha: '2026-12-24', numero: 31, ...changes });

const warningsOf = (records: readonly StoredVoucherRecord[], ...vouchers: Parameters<typeof findRepeatedVouchers>[0]) =>
  findRepeatedVouchers(vouchers, memoryVoucherRecordStore(records));

describe('ya hay uno igual guardado', () => {
  it('dice cuál, a quién, por cuánto y de cuándo', async () => {
    expect(await warningsOf([saved()], billing())).toEqual([
      ['Ya le hiciste una factura C a ACME por $ 1.000 el 24/12/2026 (00003-00000152). Si es otra venta, seguí.'],
    ]);
  });

  it.each([
    [1, 'una factura A'],
    [6, 'una factura B'],
    [11, 'una factura C'],
    [15, 'un recibo C'],
    [201, 'una factura de crédito electrónica A'],
  ])('tipo %i: %s', async (tipo, name) => {
    const [warnings] = await warningsOf([saved({ tipo })], billing({ CbteTipo: tipo }));

    expect(warnings).toEqual([expect.stringContaining(`Ya le hiciste ${name} a ACME por $ 1.000 el`)]);
  });

  it('en la E, por país e ID impositivo o, sin él, por el nombre', async () => {
    const text = expect.stringMatching(
      /^Ya le hiciste una factura de exportación E a ACME LLC por .*1\.500.* \(00004-00000031\)/,
    );

    expect(await warningsOf([savedExport({ receptorIdImpositivo: '123456789' })], exported())).toEqual([[text]]);
    expect(await warningsOf([savedExport()], exported({ Cliente: 'Acme Llc', Id_impositivo: '' }))).toEqual([[text]]);

    for (const other of [{ receptorIdImpositivo: '99' }, { receptorPais: 203 }, { moneda: '060' }]) {
      expect(await warningsOf([savedExport(other)], exported())).toEqual([[]]);
    }
  });

  it('uno solo, el más reciente', async () => {
    const [warnings] = await warningsOf(
      [saved({ fecha: '2026-12-20', numero: 150 }), saved(), saved({ fecha: '2026-12-22', numero: 151 })],
      billing(),
    );

    expect(warnings).toEqual([expect.stringContaining('00003-00000152')]);
  });

  it('hasta 6 días antes o después', async () => {
    for (const [fecha, count] of [
      ['2026-12-19', 0],
      ['2026-12-20', 1],
      ['2027-01-01', 1],
      ['2027-01-02', 0],
    ] as const) {
      expect((await warningsOf([saved({ fecha })], billing()))[0], fecha).toHaveLength(count);
    }
  });

  it('sin el nombre guardado, el que se escribió; sin ninguno, el documento', async () => {
    const nameless = [saved({ receptorNombre: undefined })];

    expect((await warningsOf(nameless, billing()))[0]?.[0]).toContain('a Cliente de Prueba SA por');
    expect((await warningsOf(nameless, { ...billing(), receptorNombre: undefined }))[0]?.[0]).toContain(
      'al CUIT 30-71111111-1 por',
    );
  });

  it('sin período escrito, aunque cada uno lleve su día', async () => {
    const byDefault = billing({ FchServDesde: '20261226', FchServHasta: '20261226' });

    expect(
      (await warningsOf([saved({ servicioDesde: '2026-12-24', servicioHasta: '2026-12-24' })], byDefault))[0],
    ).toHaveLength(1);
    expect(await warningsOf([saved()], byDefault)).toEqual([[]]);
  });

  it('uno importado, que no dice el período', async () => {
    const imported = saved({ concepto: undefined, servicioDesde: undefined, servicioHasta: undefined });

    expect((await warningsOf([imported], billing()))[0]).toHaveLength(1);
  });

  it('con una nota de crédito por una parte', async () => {
    expect((await warningsOf([saved(), credit({ totalCentavos: 99_999 })], billing()))[0]).toHaveLength(1);
    expect((await warningsOf([saved(), credit({ asociados: [] })], billing()))[0]).toHaveLength(1);
  });
});

describe('no avisa', () => {
  it.each<[string, Partial<VoucherRecord>]>([
    ['otro tipo', { tipo: 6 }],
    ['otro número de documento', { receptorNumeroDocumento: '30722222223' }],
    ['otro tipo de documento', { receptorTipoDocumento: 86 }],
    ['otro total', { totalCentavos: 100_001 }],
    ['otra moneda', { moneda: 'DOL' }],
    ['otro período', { servicioDesde: '2026-11-01', servicioHasta: '2026-11-30' }],
  ])('%s', async (_name, changes) => {
    expect(await warningsOf([saved(changes)], billing())).toEqual([[]]);
  });

  it('uno anulado del todo, con una nota o con varias, aunque sean de después', async () => {
    expect(await warningsOf([saved(), credit()], billing())).toEqual([[]]);
    expect(
      await warningsOf(
        [saved(), credit({ totalCentavos: 60_000 }), credit({ numero: 2, totalCentavos: 40_000 })],
        billing(),
      ),
    ).toEqual([[]]);
  });

  it('una nota ni un consumidor final sin identificar, sin leer la base', async () => {
    const readPeriod = vi.fn();
    const unidentified = { DocNro: 0, DocTipo: 99 };

    for (const payload of [{ CbteTipo: 13 }, { CbteTipo: 12 }, { CbteTipo: 203 }, unidentified]) {
      expect(await findRepeatedVouchers([billing(payload), billing(payload, 2)], { readPeriod })).toEqual([[], []]);
    }

    expect(await findRepeatedVouchers([exported({ Cbte_Tipo: 21 })], { readPeriod })).toEqual([[]]);
    expect(readPeriod).not.toHaveBeenCalled();
  });
});

describe('en un lote', () => {
  it('avisa en el segundo, con el lugar del primero en el archivo', async () => {
    expect(await warningsOf([], billing({}, 1), billing({ ImpTotal: 2000 }, 3), billing({}, 4))).toEqual([
      [],
      [],
      [
        'El comprobante #1 de este lote es igual: factura C a Cliente de Prueba SA por $ 1.000. Si es otra venta, seguí.',
      ],
    ]);
  });

  it('una base que no se puede leer no impide comparar los del lote', async () => {
    const records = memoryVoucherRecordStore([], { readPeriod: new Error('dañada') });

    expect((await findRepeatedVouchers([billing(), billing({}, 2)], records)).map(({ length }) => length)).toEqual([
      0, 1,
    ]);
  });
});
