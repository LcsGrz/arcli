import { existsSync, readdirSync, truncateSync } from 'node:fs';
import { dirname } from 'node:path';
import { describe, expect, it } from 'vitest';

import { detailedRecord } from '../../../modules/vouchers/__tests__/voucher-record.fixtures';
import type { VoucherRecord } from '../../../modules/vouchers/voucher-record-store';
import { openSqliteConnection } from '../sqlite-driver';

import {
  expectLocalDataError,
  fingerprint,
  inspect,
  makeOld,
  movableClock,
  openStore,
  temporaryDataDirectory,
  voucherRecord,
  vouchersFile,
} from './local-data.fixtures';

/*
 * Las lecturas del Libro IVA Digital (su diseño, sección 6): los comprobantes de un período con su detalle, los vecinos
 * de cada tipo y punto de venta fuera del período (para controlar los bordes, sección 4.2) y los últimos números que
 * informó ARCA. Sobre una base real en una carpeta temporal.
 */

const NOVEMBER = ['2026-11-01', '2026-11-30'] as const;

/** Un comprobante de A/B/C con CAE propio por tipo, punto de venta y número. */
function at(tipo: number, puntoVenta: number, numero: number, fecha: string, overrides: Partial<VoucherRecord> = {}) {
  return voucherRecord({
    cae: `7${String(tipo).padStart(3, '0')}${String(puntoVenta).padStart(5, '0')}${String(numero).padStart(5, '0')}`,
    fecha,
    numero,
    puntoVenta,
    tipo,
    ...overrides,
  });
}

const identity = ({ numero, puntoVenta, tipo }: { numero: number; puntoVenta: number; tipo: number }) =>
  [tipo, puntoVenta, numero] as const;

describe('findByPeriod: los vigentes del período', () => {
  it('trae los del período con los dos bordes incluidos, y no los del día anterior ni el siguiente', async () => {
    const store = openStore(temporaryDataDirectory());

    await store.saveAll([
      at(6, 3, 1, '2026-10-31'),
      at(6, 3, 2, '2026-11-01'),
      at(6, 3, 3, '2026-11-15'),
      at(6, 3, 4, '2026-11-30'),
      at(6, 3, 5, '2026-12-01'),
    ]);

    const found = await store.findByPeriod(...NOVEMBER);

    expect(found.map(({ fecha, numero }) => [numero, fecha])).toEqual([
      [2, '2026-11-01'],
      [3, '2026-11-15'],
      [4, '2026-11-30'],
    ]);
  });

  it('ordena por tipo, punto de venta y número como números, no como texto ni por fecha', async () => {
    const store = openStore(temporaryDataDirectory());

    await store.saveAll([
      at(11, 1, 1, '2026-11-02'),
      at(6, 10, 1, '2026-11-03'),
      at(6, 3, 10, '2026-11-20'),
      at(6, 3, 9, '2026-11-20'),
      at(1, 3, 2, '2026-11-01'),
      at(6, 9, 1, '2026-11-01'),
    ]);

    const found = await store.findByPeriod(...NOVEMBER);

    expect(found.map(identity)).toEqual([
      [1, 3, 2],
      [6, 3, 9],
      [6, 3, 10],
      [6, 9, 1],
      [6, 10, 1],
      [11, 1, 1],
    ]);
  });

  // En testing ARCA reinicia la homologación y reusa números: el viejo queda en la tabla marcado (esquema, principio 9).
  it('un reemplazado no viene: viene el vigente de ese número', async () => {
    const store = openStore(temporaryDataDirectory());

    await store.save(at(6, 3, 7, '2026-11-10', { cae: '76000000000001' }));
    await expect(store.save(at(6, 3, 7, '2026-11-12', { cae: '76000000000002' }))).resolves.toMatchObject({
      kind: 'replaced',
    });

    const found = await store.findByPeriod(...NOVEMBER);

    expect(found.map(({ cae, fecha }) => [cae, fecha])).toEqual([['76000000000002', '2026-11-12']]);
  });

  it('trae el detalle: alícuotas y tributos en el orden en que se guardaron', async () => {
    const store = openStore(temporaryDataDirectory());
    const alicuotasIva = [
      { alicuotaId: 5, baseCentavos: 1_000_000, importeCentavos: 210_000 },
      { alicuotaId: 4, baseCentavos: 200_000, importeCentavos: 21_000 },
      { alicuotaId: 3, baseCentavos: 50_000, importeCentavos: 0 },
    ];
    const tributos = [
      { importeCentavos: 35_000, tributoId: 7 },
      { importeCentavos: 1_000, tributoId: 2 },
    ];

    await store.save(detailedRecord({ alicuotasIva, fecha: '2026-11-10', tributos }));

    const [found] = await store.findByPeriod(...NOVEMBER);

    expect(found?.alicuotasIva).toEqual(alicuotasIva);
    expect(found?.tributos).toEqual(tributos);
    expect(found).toMatchObject({ detalleCompleto: true, receptorNombre: 'Cliente de Prueba SA', tipo: 1 });
  });

  // El control de completitud decide qué hacer con uno sin detalle (sección 4.4): la lectura no lo esconde.
  it('trae también los que no tienen el detalle completo, sin listas', async () => {
    const store = openStore(temporaryDataDirectory());

    await store.save(at(6, 3, 1, '2026-11-10', { fuente: 'arca' }));

    const [found] = await store.findByPeriod(...NOVEMBER);

    expect(found).toMatchObject({ fuente: 'arca', numero: 1 });
    expect(found).not.toHaveProperty('detalleCompleto');
    expect(found).not.toHaveProperty('alicuotasIva');
  });

  it('sin comprobantes en el período, una lista vacía', async () => {
    const store = openStore(temporaryDataDirectory());

    await store.save(at(6, 3, 1, '2026-10-10'));

    await expect(store.findByPeriod(...NOVEMBER)).resolves.toEqual([]);
  });
});

describe('findPeriodBoundaries: los vecinos de cada tipo y punto de venta', () => {
  it('el anterior es el de número más alto antes del período y el siguiente el más bajo después, con su fecha', async () => {
    const store = openStore(temporaryDataDirectory());

    await store.saveAll([
      at(6, 3, 1, '2026-10-02'),
      at(6, 3, 2, '2026-10-20'),
      at(6, 3, 3, '2026-10-31'),
      at(6, 3, 4, '2026-11-05'),
      at(6, 3, 5, '2026-12-01'),
      at(6, 3, 6, '2026-12-09'),
    ]);

    await expect(store.findPeriodBoundaries(...NOVEMBER)).resolves.toEqual([
      {
        next: { fecha: '2026-12-01', numero: 5 },
        previous: { fecha: '2026-10-31', numero: 3 },
        puntoVenta: 3,
        tipo: 6,
      },
    ]);
  });

  it('uno por cada tipo y punto de venta guardado, con y sin vecinos, ordenados', async () => {
    const store = openStore(temporaryDataDirectory());

    await store.saveAll([
      // Solo en el período: sin vecinos, pero conocido.
      at(1, 2, 8, '2026-11-10'),
      // Solo antes (no emitió en noviembre ni después).
      at(6, 3, 40, '2026-09-30'),
      // Solo después.
      at(6, 10, 1, '2026-12-02'),
      // Antes y después, sin nada en el período.
      at(11, 1, 9, '2026-10-01'),
      at(11, 1, 10, '2026-12-15'),
    ]);

    await expect(store.findPeriodBoundaries(...NOVEMBER)).resolves.toEqual([
      { puntoVenta: 2, tipo: 1 },
      { previous: { fecha: '2026-09-30', numero: 40 }, puntoVenta: 3, tipo: 6 },
      { next: { fecha: '2026-12-02', numero: 1 }, puntoVenta: 10, tipo: 6 },
      {
        next: { fecha: '2026-12-15', numero: 10 },
        previous: { fecha: '2026-10-01', numero: 9 },
        puntoVenta: 1,
        tipo: 11,
      },
    ]);
  });

  it('los bordes del período no son vecinos: el del primer y el último día son del período', async () => {
    const store = openStore(temporaryDataDirectory());

    await store.saveAll([at(6, 3, 1, '2026-11-01'), at(6, 3, 2, '2026-11-30')]);

    await expect(store.findPeriodBoundaries(...NOVEMBER)).resolves.toEqual([{ puntoVenta: 3, tipo: 6 }]);
  });

  it('un reemplazado no cuenta como vecino: vale el número y la fecha del vigente', async () => {
    const store = openStore(temporaryDataDirectory());

    // El 9 de octubre se reemplaza por uno de diciembre con el mismo número: el vigente es el de diciembre.
    await store.save(at(6, 3, 9, '2026-10-20', { cae: '76000000000001' }));
    await store.save(at(6, 3, 9, '2026-12-03', { cae: '76000000000002' }));
    // El vecino es el vigente (21 de octubre), no el reemplazado del mismo número (20 de octubre).
    await store.save(at(8, 4, 1, '2026-10-20', { cae: '76000000000003' }));
    await store.save(at(8, 4, 1, '2026-10-21', { cae: '76000000000004' }));

    const boundaries = await store.findPeriodBoundaries(...NOVEMBER);

    expect(boundaries).toEqual([
      { next: { fecha: '2026-12-03', numero: 9 }, puntoVenta: 3, tipo: 6 },
      { previous: { fecha: '2026-10-21', numero: 1 }, puntoVenta: 4, tipo: 8 },
    ]);
  });

  it('sin comprobantes guardados, una lista vacía', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);

    await store.recordLastNumber(6, 3, 0);

    await expect(store.findPeriodBoundaries(...NOVEMBER)).resolves.toEqual([]);
  });
});

describe('lastNumbers: lo que informó ARCA en ultimos_numeros', () => {
  it('cada tipo y punto de venta con su número y cuándo se consultó, ordenados', async () => {
    const clock = movableClock('2026-12-01T12:00:00.000Z');
    const store = openStore(temporaryDataDirectory(), { clock });

    await store.recordLastNumber(11, 1, 30);
    await store.recordLastNumber(6, 3, 120);
    clock.set('2026-12-02T09:30:00.000Z');
    await store.recordLastNumber(1, 2, 0);

    await expect(store.lastNumbers()).resolves.toEqual([
      { consultadoEl: '2026-12-02T09:30:00.000Z', numero: 0, puntoVenta: 2, tipo: 1 },
      { consultadoEl: '2026-12-01T12:00:00.000Z', numero: 120, puntoVenta: 3, tipo: 6 },
      { consultadoEl: '2026-12-01T12:00:00.000Z', numero: 30, puntoVenta: 1, tipo: 11 },
    ]);
  });

  it('una consulta nueva del mismo tipo y punto de venta pisa el número y la hora', async () => {
    const clock = movableClock('2026-11-28T12:00:00.000Z');
    const store = openStore(temporaryDataDirectory(), { clock });

    await store.recordLastNumber(6, 3, 120);
    clock.set('2026-12-01T08:00:00.000Z');
    await store.recordLastNumber(6, 3, 134);

    await expect(store.lastNumbers()).resolves.toEqual([
      { consultadoEl: '2026-12-01T08:00:00.000Z', numero: 134, puntoVenta: 3, tipo: 6 },
    ]);
  });

  it('sin consultas, una lista vacía', async () => {
    const store = openStore(temporaryDataDirectory());

    await store.save(at(6, 3, 1, '2026-11-10'));

    await expect(store.lastNumbers()).resolves.toEqual([]);
  });
});

describe('las lecturas del Libro IVA y la base', () => {
  const READS = [
    ['findByPeriod', (store: ReturnType<typeof openStore>) => store.findByPeriod(...NOVEMBER)],
    ['findPeriodBoundaries', (store: ReturnType<typeof openStore>) => store.findPeriodBoundaries(...NOVEMBER)],
    ['lastNumbers', (store: ReturnType<typeof openStore>) => store.lastNumbers()],
  ] as const;

  it.each(READS)('%s sin base devuelve una lista vacía y no crea nada', async (_name, read) => {
    const dataDirectory = temporaryDataDirectory();

    await expect(read(openStore(dataDirectory))).resolves.toEqual([]);
    expect(existsSync(dirname(vouchersFile(dataDirectory)))).toBe(false);
  });

  it.each(READS)('%s con la base cortada da damaged y no la toca', async (_name, read) => {
    const dataDirectory = temporaryDataDirectory();
    const file = vouchersFile(dataDirectory);

    await openStore(dataDirectory).save(at(6, 3, 1, '2026-11-10'));
    truncateSync(file, 100);
    makeOld(file);

    const before = fingerprint(file);

    await expectLocalDataError(read(openStore(dataDirectory)), 'damaged');
    expect(fingerprint(file)).toEqual(before);
    expect(readdirSync(dirname(file))).toEqual(['comprobantes.db']);
  });

  // Una tabla que falta es una base cambiada a mano (ARQ-38): `damaged`, no un error crudo de SQLite.
  it.each([
    ['findByPeriod', 'DROP TABLE tributos', READS[0][1]],
    ['findPeriodBoundaries', 'ALTER TABLE comprobantes RENAME COLUMN reemplazado_por TO otra', READS[1][1]],
    ['lastNumbers', 'DROP TABLE ultimos_numeros', READS[2][1]],
  ] as const)('%s sin lo que lee (%s) da damaged', async (_name, sql, read) => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);

    await store.save(at(6, 3, 1, '2026-11-10'));
    await store.recordLastNumber(6, 3, 1);
    inspect(vouchersFile(dataDirectory), (database) => database.exec(sql));

    await expectLocalDataError(read(openStore(dataDirectory)), 'damaged');
  });

  it.each(READS)('%s con la base tomada por otro da locked', async (_name, read) => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);

    await store.save(at(6, 3, 1, '2026-11-10'));

    const holder = await openSqliteConnection(vouchersFile(dataDirectory), { timeoutMs: 100 });

    holder.exec('BEGIN EXCLUSIVE');

    try {
      await expectLocalDataError(
        read(openStore(dataDirectory, { busyTimeoutMs: 100, writeRetry: { budgetMs: 0 } })),
        'locked',
      );
    } finally {
      holder.exec('ROLLBACK');
      holder.close();
    }
  });
});

describe('el período que se pide', () => {
  it.each([
    ['una fecha que no existe', '2026-11-31', '2026-11-30'],
    ['un mes que no existe', '2026-13-01', '2026-13-31'],
    ['otro formato', '01/11/2026', '30/11/2026'],
    ['desde después de hasta', '2026-11-30', '2026-11-01'],
  ])('%s lanza un error de entrada y no abre la base', async (_name, desde, hasta) => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);

    await expect(store.findByPeriod(desde, hasta)).rejects.toMatchObject({ code: 'INPUT_VALIDATION_ERROR' });
    await expect(store.findPeriodBoundaries(desde, hasta)).rejects.toMatchObject({ code: 'INPUT_VALIDATION_ERROR' });
    expect(existsSync(dirname(vouchersFile(dataDirectory)))).toBe(false);
  });

  it('un solo día es un período válido', async () => {
    const store = openStore(temporaryDataDirectory());

    await store.saveAll([at(6, 3, 1, '2026-11-14'), at(6, 3, 2, '2026-11-15'), at(6, 3, 3, '2026-11-16')]);

    await expect(store.findByPeriod('2026-11-15', '2026-11-15')).resolves.toMatchObject([{ numero: 2 }]);
    await expect(store.findPeriodBoundaries('2026-11-15', '2026-11-15')).resolves.toEqual([
      {
        next: { fecha: '2026-11-16', numero: 3 },
        previous: { fecha: '2026-11-14', numero: 1 },
        puntoVenta: 3,
        tipo: 6,
      },
    ]);
  });
});
