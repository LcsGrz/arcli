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

describe('lo de ARCA para uno sin el detalle, con otras alícuotas', () => {
  const [fromFile, fromArca] = [
    [{ alicuotaId: 5, baseCentavos: 100, importeCentavos: 21 }],
    [{ alicuotaId: 4, baseCentavos: 200, importeCentavos: 21 }],
  ];

  it.each([
    ['importado', fromArca, true],
    ['emitido', fromFile, false],
    ['arca', fromFile, false],
  ] as const)('de fuente %s', async (fuente, alicuotasIva, detalleCompleto) => {
    const { snapshot, store } = await withSaved(voucherRecord({ alicuotasIva: fromFile, fuente }));

    await store.save(voucherRecord({ alicuotasIva: fromArca, detalleCompleto: true, fuente: 'arca' }));

    expect(await store.findByCae('76123456789012')).toMatchObject({ alicuotasIva });
    expect(snapshot()?.comprobantes).toMatchObject([{ detalle_completo: detalleCompleto ? 1 : 0 }]);
  });

  it('si ARCA da más, se suman, y queda anotado lo que decía el archivo', async () => {
    const { snapshot, store } = await withSaved(imported({ alicuotasIva: fromFile }));
    const alicuotasIva = [...fromArca, { alicuotaId: 6, baseCentavos: 300, importeCentavos: 81 }];

    await store.save(voucherRecord({ alicuotasIva, detalleCompleto: true, fuente: 'arca' }));

    expect(await store.findByCae('76123456789012')).toMatchObject({ alicuotasIva, detalleCompleto: true });

    const events = JSON.stringify(snapshot()?.eventos);

    expect(events).toContain('diferencia');
    expect(events).toContain('alicuotas_iva');
  });

  // No se borran filas de la base: con menos, no se sabe cuál sobra.
  it('si ARCA da menos, no se toca ninguna y sigue sin el detalle completo', async () => {
    const { store } = await withSaved(imported({ alicuotasIva: fromFile }));

    await store.save(voucherRecord({ alicuotasIva: [], detalleCompleto: true, fuente: 'arca' }));

    const saved = await store.findByCae('76123456789012');

    expect(saved?.alicuotasIva).toEqual(fromFile);
    expect(saved?.detalleCompleto).toBeUndefined();
  });
});

describe('un importado con otro CAE para un número guardado', () => {
  const other = imported({ cae: '86999999999999' });

  it('no reemplaza nada: el guardado sigue vigente', async () => {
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
