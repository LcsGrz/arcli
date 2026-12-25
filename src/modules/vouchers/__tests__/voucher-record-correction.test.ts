import { describe, expect, it, vi } from 'vitest';

import { LocalDataError } from '../../local-data/local-data-error';
import { describeRecordCorrection } from '../../local-data/local-save.presenter';
import { billingPdfCorrection, correctSavedRecord, exportPdfCorrection } from '../voucher-record-correction';

/*
 * Lo que se corrige de lo guardado después del PDF del asistente: lo que quedó impreso gana sobre lo de antes del CAE.
 */

const EMISOR = { domicilio: 'Calle 123, Ciudad', inicioActividades: '20200301', razonSocial: 'Empresa SA' };

describe('billingPdfCorrection: lo que usó el PDF de A/B/C', () => {
  it('la condición de venta elegida, el emisor completado, la descripción y el receptor escritos', () => {
    expect(
      billingPdfCorrection(
        {
          pdfDescription: 'Horas de diciembre',
          receiverAddress: 'Calle Falsa 123',
          receiverName: 'Ana Ficticia',
          saleCondition: 'transferencia',
        },
        { condicionVenta: 'cheque', emisor: EMISOR },
      ),
    ).toEqual({
      condicionVenta: 'transferencia',
      descripcion: 'Horas de diciembre',
      extras: { 'arcli.emisor': { ...EMISOR, inicioActividades: '2020-03-01' } },
      receptorDomicilio: 'Calle Falsa 123',
      receptorNombre: 'Ana Ficticia',
    });
  });

  // "Omitir" la condición de venta y lo que se borró no van en el PDF: se vacían. El nombre no: puede ser el del padrón.
  it('lo que el PDF no llevó se vacía, salvo el nombre del receptor; sin emisor, sin extras', () => {
    expect(
      billingPdfCorrection({ receiverName: ' ', saleCondition: null }, { condicionVenta: 'cheque', emisor: {} }),
    ).toEqual({ condicionVenta: null, descripcion: null, receptorDomicilio: null });
  });

  it('sin condición escrita, la de la config', () => {
    expect(billingPdfCorrection({}, { condicionVenta: 'contado', emisor: {} })).toMatchObject({
      condicionVenta: 'contado',
    });
  });
});

describe('exportPdfCorrection: lo que usó el PDF de la E', () => {
  it('solo el emisor; sin emisor, nada', () => {
    expect(exportPdfCorrection({ emisor: EMISOR })).toEqual({
      extras: { 'arcli.emisor': { ...EMISOR, inicioActividades: '2020-03-01' } },
    });
    expect(exportPdfCorrection({ emisor: {} })).toEqual({});
  });
});

describe('correctSavedRecord: nunca lanza', () => {
  const CAE = '76123456789012';

  it('corrected o unchanged según lo que contesta la base; sin nada que corregir, no la llama', async () => {
    const correctArcliData = vi.fn(async () => ({ corrected: true }));

    await expect(correctSavedRecord({ correctArcliData }, CAE, { descripcion: 'x' })).resolves.toEqual({
      kind: 'corrected',
    });
    await expect(correctSavedRecord({ correctArcliData }, CAE, {})).resolves.toEqual({ kind: 'unchanged' });
    expect(correctArcliData).toHaveBeenCalledTimes(1);
  });

  it('si la base falla, failed con el motivo y un aviso que dice que el PDF está', async () => {
    const report = await correctSavedRecord(
      {
        correctArcliData: async () => {
          throw new LocalDataError('locked', 'tomada');
        },
      },
      CAE,
      { descripcion: 'x' },
    );

    expect(report).toEqual({ kind: 'failed', reason: 'locked' });
    expect(describeRecordCorrection(report, 'testing')).toEqual([
      'El PDF está generado, pero lo que escribiste para él no se pudo guardar en esta computadora: la base la está usando otro ARCLI. En esta computadora el comprobante quedó como al emitir.',
    ]);
    expect(describeRecordCorrection({ kind: 'corrected' }, 'testing')).toEqual([]);
  });
});
