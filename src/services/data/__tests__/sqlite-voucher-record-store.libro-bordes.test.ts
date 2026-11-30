import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { detailedExportRecord, detailedRecord } from '../../../modules/vouchers/__tests__/voucher-record.fixtures';
import type { IssuedVoucher } from '../../../modules/vouchers/voucher-history';
import {
  recordFromExportIssuedVoucher,
  recordFromIssuedVoucher,
} from '../../../modules/vouchers/voucher-record.mapping';
import type { VoucherRecord } from '../../../modules/vouchers/voucher-record-store';

import {
  inspect,
  makeOld,
  movableClock,
  NOW,
  openStore,
  scalar,
  temporaryDataDirectory,
  voucherRecord,
  vouchersFile,
} from './local-data.fixtures';

/*
 * LIBRO-1 PR 1, bordes de la revisión: lo que ARCA no puede haber dicho no pisa lo guardado, una fecha inválida no
 * tira abajo un lote, los efectos de la base no se pierden, y la ida y vuelta por SQLite real da lo mismo.
 */

const CAE = '76123456789012';

function rows(dataDirectory: string, sql: string): Array<Record<string, unknown>> {
  return inspect(vouchersFile(dataDirectory), (database) =>
    database
      .prepare(sql)
      .all()
      .map((row) => ({ ...row })),
  );
}

const count = (dataDirectory: string, sql: string) =>
  Number(inspect(vouchersFile(dataDirectory), (database) => scalar(database, sql)));

/** Una base sana con una copia diaria y después rota (un JSON en su lugar, con fecha vieja). */
async function damagedWithBackup(): Promise<string> {
  const dataDirectory = temporaryDataDirectory();

  await openStore(dataDirectory, { backups: { enabled: true } }).save(voucherRecord());

  const file = vouchersFile(dataDirectory);

  writeFileSync(file, JSON.stringify({ relleno: 'x'.repeat(600) }));
  makeOld(file);

  return dataDirectory;
}

/** Una Factura A de FECompConsultar, ya mapeada por services/arca. */
function issuedVoucher(overrides: Partial<IssuedVoucher> = {}): IssuedVoucher {
  return {
    cae: '76000000000001',
    date: '20261126',
    documentNumber: 20111111112,
    documentTypeCode: 80,
    emissionType: 'CAE',
    ivaAmount: 0,
    netAmount: 100,
    number: 1,
    total: 100,
    ...overrides,
  };
}

describe('los efectos de la base no se pierden (LIBRO-1)', () => {
  it('recordLastNumber sobre una base dañada con copias informa que se repuso', async () => {
    const dataDirectory = await damagedWithBackup();

    await expect(openStore(dataDirectory).recordLastNumber(11, 2, 5)).resolves.toMatchObject({
      recovered: { restoredFrom: expect.any(String), setAside: expect.stringMatching(/danada/) },
    });
  });

  it('los efectos de saveAll van repetidos en cada resultado', async () => {
    const dataDirectory = await damagedWithBackup();
    const outcomes = await openStore(dataDirectory).saveAll([
      voucherRecord({ cae: '76000000000002', numero: 2 }),
      voucherRecord({ cae: '76000000000003', numero: 3 }),
    ]);

    expect(outcomes).toHaveLength(2);
    expect(outcomes[0]?.recovered).toEqual(expect.objectContaining({ setAside: expect.stringMatching(/danada/) }));
    expect(outcomes[1]?.recovered).toEqual(outcomes[0]?.recovered);
  });
});

describe('lo que ARCA no puede haber dicho no pisa (LIBRO-1)', () => {
  it('la E de ARCA con país y cotización en 0 (los defaults del gateway) no pisa lo guardado', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);
    const saved = detailedExportRecord();
    const fromArca = recordFromExportIssuedVoucher(
      {
        activities: [620100],
        arcaType: 0,
        cae: saved.cae,
        clientAddress: '123 Main St',
        clientName: 'ACME LLC',
        currencyCode: 'DOL',
        date: '20261030',
        destinationCountry: 0,
        exchangeRate: 0,
        exportType: 1,
        number: 12,
        pointOfSale: 0,
        total: 1500,
      },
      { puntoVenta: 4, tipo: 19 },
    );

    await store.save(saved);

    const outcome = await store.save(fromArca as VoucherRecord);

    expect(outcome).toMatchObject({ kind: 'already-saved' });
    expect(outcome.differences).toBeUndefined();
    await expect(store.findByCae(saved.cae)).resolves.toMatchObject({
      cotizacion: '1174.500000',
      puntoVenta: 4,
      receptorPais: 212,
      tipo: 19,
    });
  });

  it('un vencimiento de pago 00000000 de ARCA no tira abajo un saveAll de varios', async () => {
    const dataDirectory = temporaryDataDirectory();
    const scope = { puntoVenta: 2, tipo: 1 };
    const records = [
      recordFromIssuedVoucher(issuedVoucher({ cae: '76000000000001', number: 1 }), scope),
      recordFromIssuedVoucher(
        issuedVoucher({ cae: '76000000000002', number: 2, paymentDueDate: '00000000', serviceTo: '20261131' }),
        scope,
      ),
      recordFromIssuedVoucher(issuedVoucher({ cae: '76000000000003', number: 3 }), scope),
    ] as VoucherRecord[];

    const outcomes = await openStore(dataDirectory).saveAll(records);

    expect(outcomes.map(({ kind }) => kind)).toEqual(['saved', 'saved', 'saved']);
    expect(rows(dataDirectory, 'SELECT vencimiento_pago, servicio_hasta FROM comprobantes WHERE numero = 2')).toEqual([
      { servicio_hasta: null, vencimiento_pago: null },
    ]);
  });
});

describe('completar: bordes (LIBRO-1)', () => {
  it('extras se mezcla en profundidad sin pisar lo que estaba', async () => {
    const store = openStore(temporaryDataDirectory());

    await store.save(detailedExportRecord({ extras: { wsfex: { fechaPago: '2026-10-30' } } }));
    await store.save(
      detailedExportRecord({ extras: { wsfex: { fechaPago: '2026-11-01', otraClave: 'x' } }, fuente: 'arca' }),
    );

    await expect(store.findByCae(detailedExportRecord().cae)).resolves.toMatchObject({
      extras: { wsfex: { fechaPago: '2026-10-30', otraClave: 'x' } },
    });
  });

  // Una tabla salteada porque ya tenía filas deja el detalle incompleto: si no, después no se puede completar nunca.
  it('una hija salteada porque ya tenía filas no marca el detalle completo ni cuenta como completada', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);
    const minimal = voucherRecord({ cae: CAE, numero: 1, puntoVenta: 2, tipo: 1, totalCentavos: 1_245_000 });

    await store.save({ ...minimal, alicuotasIva: [{ alicuotaId: 4, baseCentavos: 1, importeCentavos: 1 }] });
    await store.save(detailedRecord({ fuente: 'arca' }));

    expect(rows(dataDirectory, 'SELECT detalle_completo FROM comprobantes')).toEqual([{ detalle_completo: 0 }]);
    expect(rows(dataDirectory, 'SELECT alicuota_id FROM alicuotas_iva')).toEqual([{ alicuota_id: 4 }]);
    expect(count(dataDirectory, 'SELECT count(*) FROM tributos')).toBe(1);

    const [event] = rows(dataDirectory, "SELECT datos FROM eventos WHERE tipo = 'completado'");
    const campos = (JSON.parse(String(event?.datos)) as { campos: string[] }).campos;

    expect(campos).toContain('tributos');
    expect(campos).not.toContain('alicuotas_iva');
    expect(campos).not.toContain('detalle_completo');
  });

  it('un CAE reemplazado que vuelve con más detalle y otro importe no se completa', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);
    const number = { numero: 1, puntoVenta: 2, tipo: 1 };

    await store.save(voucherRecord({ ...number, cae: CAE }));
    await store.save(voucherRecord({ ...number, cae: '76999999999999' }));

    const outcome = await store.save(detailedRecord({ ...number, fuente: 'arca', totalCentavos: 1 }));

    expect(outcome).toEqual({ kind: 'already-saved', replacedBy: '76999999999999' });
    await expect(store.findByCae(CAE)).resolves.not.toHaveProperty('netoCentavos');
    await expect(store.findByCae(CAE)).resolves.toMatchObject({ totalCentavos: 1_210_050 });
    expect(count(dataDirectory, "SELECT count(*) FROM eventos WHERE tipo IN ('completado', 'diferencia')")).toBe(0);
  });

  it('el CAE con otro número y con detalle no pisa nada', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);

    await store.save(detailedRecord());

    const outcome = await store.save(detailedRecord({ fuente: 'arca', numero: 2, totalCentavos: 1, moneda: 'DOL' }));

    expect(outcome).toEqual({ kind: 'cae-on-other-number', saved: { numero: 1, puntoVenta: 2, tipo: 1 } });
    await expect(store.findByCae(CAE)).resolves.toMatchObject({ moneda: 'PES', numero: 1, totalCentavos: 1_245_000 });
    expect(count(dataDirectory, "SELECT count(*) FROM eventos WHERE tipo IN ('completado', 'diferencia')")).toBe(0);
  });
});

describe('ida y vuelta por SQLite real (LIBRO-1)', () => {
  it('un A/B/C completo: save y findByCae dan lo mismo', async () => {
    const store = openStore(temporaryDataDirectory());
    const record = detailedRecord({
      asociados: [{ cuit: '20111111112', fecha: '2026-11-01', numero: 7, puntoVenta: 2, tipo: 1 }],
      extras: { otro: { dato: 1 } },
      items: [{ cantidad: '1.000000', descripcion: 'Hora', enviadoAArca: false, total: '10000.000000' }],
      loteId: '3f2c8a51-1111-4222-8333-944444444444',
      observacionesArca: ['Observación de prueba'],
      opcionales: [{ opcionalId: '2101', valor: '0110599520000012345678' }],
      periodoAsociadoDesde: '2026-10-01',
      periodoAsociadoHasta: '2026-10-31',
    });

    await store.save(record);

    await expect(store.findByCae(record.cae)).resolves.toEqual({ ...record, savedAt: NOW });
  });

  it('una E completa: save y findByCae dan lo mismo', async () => {
    const store = openStore(temporaryDataDirectory(), { clock: movableClock() });
    const record = detailedExportRecord({
      asociados: [{ cuit: '20111111112', numero: 11, puntoVenta: 4, tipo: 19 }],
      extras: { wsfex: { fechaPago: '2026-10-30' } },
    });

    await store.save(record);

    await expect(store.findByCae(record.cae)).resolves.toEqual({ ...record, savedAt: NOW });
  });
});
