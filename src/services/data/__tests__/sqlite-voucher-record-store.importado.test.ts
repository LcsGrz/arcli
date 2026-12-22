import { describe, expect, it } from 'vitest';

import { databaseSnapshot, expectNothingLost } from '../../../testing/database-snapshot';

import { openStore, temporaryDataDirectory, voucherRecord, vouchersFile } from './local-data.fixtures';

/** `save` con `fuente = 'importado'`: lo de un archivo completa lo guardado, y no manda sobre nada. */

const imported = (changes: Parameters<typeof voucherRecord>[0] = {}) =>
  voucherRecord({ cotizacion: '1.000000', fuente: 'importado', moneda: 'PES', ...changes });

async function withSaved(...records: ReadonlyArray<ReturnType<typeof voucherRecord>>) {
  const directory = temporaryDataDirectory();
  const store = openStore(directory);

  for (const record of records) {
    await store.save(record);
  }

  return { snapshot: () => databaseSnapshot(vouchersFile(directory)), store };
}

describe('un importado con el CAE de uno guardado', () => {
  it('llena lo vacío y no cambia nada de lo que había, aunque diga otra cosa', async () => {
    const { snapshot, store } = await withSaved(voucherRecord({ detalleCompleto: true, receptorTipoDocumento: 99 }));
    const before = snapshot();

    await store.save(
      imported({ fecha: '2026-11-01', receptorNombre: 'OTRO', receptorTipoDocumento: 80, totalCentavos: 1 }),
    );
    expectNothingLost(before, snapshot());
    expect(await store.findByCae('76123456789012')).toMatchObject({
      detalleCompleto: true,
      fuente: 'emitido',
      moneda: 'PES',
      receptorNombre: 'OTRO',
    });
  });

  it('otra vez el mismo: la base queda igual, sin un evento ni una fecha nueva', async () => {
    const { snapshot, store } = await withSaved(imported({ receptorNombre: 'CLIENTE DE PRUEBA' }));
    const before = snapshot();

    await store.save(imported({ receptorNombre: 'CLIENTE DE PRUEBA' }));

    expect(snapshot()).toEqual(before);
  });
});

describe('un importado con otro CAE para un número guardado', () => {
  const other = imported({ cae: '86999999999999' });

  // Lo que pasa hoy. Al implementar la importación, este test se borra y vale el de abajo.
  it('hoy: reemplaza al guardado, como si lo hubiera informado ARCA', async () => {
    const { store } = await withSaved(voucherRecord());

    expect(await store.save(other)).toEqual({ kind: 'replaced', previousCae: '76123456789012' });
    expect((await store.findByNumber(other))?.cae).toBe('86999999999999');
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('no reemplaza nada: el guardado sigue vigente', async () => {
    const { snapshot, store } = await withSaved(voucherRecord());
    const before = snapshot();

    // Que conteste otra cosa o que falle, a elección de quien lo implemente.
    await store.save(other).catch(() => undefined);

    expectNothingLost(before, snapshot());
    expect((await store.findByNumber(other))?.cae).toBe('76123456789012');
  });

  it('lo de ARCA sí reemplaza a un importado', async () => {
    const { store } = await withSaved(other);

    expect(await store.save(voucherRecord({ fuente: 'arca' }))).toMatchObject({ kind: 'replaced' });
    expect((await store.findByNumber(other))?.cae).toBe('76123456789012');
  });
});
