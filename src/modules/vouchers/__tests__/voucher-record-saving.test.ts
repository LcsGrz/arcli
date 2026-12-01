import { describe, expect, it } from 'vitest';

import { fakeVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { createLocalRecorder } from '../voucher-record-saving';

import { detailedRecord } from './voucher-record.fixtures';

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
