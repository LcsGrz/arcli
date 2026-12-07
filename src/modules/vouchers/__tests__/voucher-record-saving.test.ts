import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

import { openSqliteVoucherRecordStore } from '../../../services/data';
import { fakeVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { describeLocalSave } from '../../local-data/local-save.presenter';
import { createLocalRecorder } from '../voucher-record-saving';

import { detailedExportRecord, detailedRecord } from './voucher-record.fixtures';

/**
 * LIBRO-1 PR 2 (diseño 2.1): los bordes del guardado que la emisión no alcanza (revisión de mutantes del PR #348). El
 * resto lo fijan billing.emission.local-records.test.ts y export.emission.local-records.test.ts.
 */

describe('createLocalRecorder', () => {
  it('si armar el comprobante para guardar falla, es `unexpected` y no toca la base', async () => {
    const records = fakeVoucherRecordStore();
    const recorder = createLocalRecorder(records);

    const report = await recorder.save(() => {
      throw new TypeError("Cannot read properties of undefined (reading 'Iva')");
    });

    expect(report).toEqual({ kind: 'failed', reason: 'unexpected' });
    expect(records.saved).toEqual([]);
  });

  it('un error de la base que no es de datos locales es `unexpected`', async () => {
    const recorder = createLocalRecorder(
      fakeVoucherRecordStore(() => {
        throw new TypeError("Cannot read properties of undefined (reading 'run')");
      }),
    );

    expect(await recorder.save(() => detailedRecord())).toEqual({ kind: 'failed', reason: 'unexpected' });
  });

  it('después de abandonar, los que siguen quedan interrumpidos sin intentar guardar', async () => {
    let abandon: () => void = () => undefined;
    const abandoned = new Promise<void>((resolve) => {
      abandon = resolve;
    });
    // La base se queda esperando y, mientras, se abandona (la segunda Ctrl+C).
    const records = fakeVoucherRecordStore(() => {
      abandon();

      return new Promise(() => undefined);
    });
    const recorder = createLocalRecorder(records, { abandoned });

    expect(await recorder.save(() => detailedRecord({ numero: 1 }))).toEqual({ kind: 'failed', reason: 'interrupted' });
    expect(await recorder.save(() => detailedRecord({ numero: 2 }))).toEqual({ kind: 'failed', reason: 'interrupted' });
    // El primero ya estaba en la base cuando se abandonó; el segundo no llega.
    expect(records.saved.map(({ numero }) => numero)).toEqual([1]);
  });
});

describe('createLocalRecorder con una tabla hija que falta en la base', () => {
  // Una tabla borrada a mano (acá `permisos`) no hace fallar todos los guardados que siguen: el guardado la repone vacía
  // y guarda, así que no hay aviso que diga que se guarda "la próxima vez" (y antes nunca se guardaba).
  it('guardar una E con permisos la repone y guarda, sin aviso', async () => {
    const dataDirectory = mkdtempSync(join(tmpdir(), 'arcli-tabla-hija-'));

    try {
      const records = () =>
        openSqliteVoucherRecordStore({
          clock: { now: () => new Date('2026-12-07T15:00:00.000Z') },
          cuit: '20111111112',
          dataDirectory,
          environment: 'testing',
          version: '9.9.9-test',
        });

      await records().save(detailedExportRecord());

      const database = new DatabaseSync(join(dataDirectory, 'datos', '20111111112', 'testing', 'comprobantes.db'));

      database.exec('DROP TABLE permisos');
      database.close();

      const record = detailedExportRecord({ cae: '76111111111112', numero: 13 });
      const report = await createLocalRecorder(records()).save(() => record);

      expect(report).toEqual({ kind: 'saved' });
      expect(
        describeLocalSave({
          cae: record.cae,
          environment: 'testing',
          number: record.numero,
          pointOfSale: record.puntoVenta,
          report: report ?? { kind: 'failed', reason: 'unexpected' },
          shortcut: 'fe',
        }),
      ).toEqual([]);
      await expect(records().findByCae(record.cae)).resolves.toMatchObject({ permisos: record.permisos });
    } finally {
      rmSync(dataDirectory, { force: true, recursive: true });
    }
  });
});
