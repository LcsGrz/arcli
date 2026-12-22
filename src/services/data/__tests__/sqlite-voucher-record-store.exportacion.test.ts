import { describe, expect, it } from 'vitest';

import { detailedExportRecord } from '../../../modules/vouchers/__tests__/voucher-record.fixtures';
import { exportExtras, exportExtrasOf } from '../../../modules/vouchers/voucher-record-export-extras';

import { openStore, temporaryDataDirectory } from './local-data.fixtures';

/* Completar una E guardada con lo que trae ARCA, para su PDF. */
describe('SqliteVoucherRecordStore: la E que se completa desde ARCA', () => {
  const emitted = detailedExportRecord({ fuente: 'emitido', receptorDomicilio: 'Main St', receptorNombre: 'Łódź Inc' });

  it('las letras que ARCA cambia por ¿ no pisan lo emitido ni son una diferencia; otro dato, sí', async () => {
    const store = openStore(temporaryDataDirectory());

    await store.save(emitted);

    const outcome = await store.save({
      ...emitted,
      documentos: undefined,
      fuente: 'arca',
      receptorDomicilio: 'Otra 1',
      receptorNombre: '¿ód¿ Inc',
    });

    expect(outcome.differences?.map(({ field }) => field)).toEqual(['receptorDomicilio']);
    expect(await store.findByCae(emitted.cae)).toMatchObject({
      receptorDomicilio: 'Otra 1',
      receptorNombre: 'Łódź Inc',
    });
  });

  it.each([
    ['arca', 'Pedido 7'],
    // Emitido sin observaciones: no las lleva.
    ['emitido', undefined],
  ])('las observaciones que faltaban en uno de fuente "%s"', async (fuente, observaciones) => {
    const store = openStore(temporaryDataDirectory());
    const record = detailedExportRecord({ exportacion: { formaPago: 'Contado', tipoExpo: 2 }, fuente });

    await store.save(record);
    await store.save({
      ...record,
      exportacion: { formaPago: 'Otra', observaciones: 'Pedido 7', tipoExpo: 2 },
      fuente: 'arca',
    });

    const stored = await store.findByCae(record.cae);

    expect(stored?.exportacion?.observaciones).toBe(observaciones);
    expect(stored?.exportacion?.formaPago).toBe('Contado');
  });
});

describe('exportExtrasOf: extras es JSON libre', () => {
  it('un dato que no tiene la forma esperada no está, y los demás sí', () => {
    const extras = { 'arcli.exportacion': { asociadoFecha: 'ayer', moneda: 7, pais: 'POLONIA' }, wsfex: 'nada' };

    expect(exportExtrasOf({ extras })).toEqual({ paymentDate: undefined, printedNames: { country: 'POLONIA' } });
    expect(exportExtrasOf({})).toEqual({ paymentDate: undefined, printedNames: undefined });
    expect(exportExtras({})).toEqual({});
  });
});
