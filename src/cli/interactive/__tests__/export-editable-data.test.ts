import { describe, expect, it } from 'vitest';

import type { ExportItemInput } from '../../../modules/export/export.types';
import type { StepMemo } from '../../../modules/interactive/wizard';
import {
  activityEdit,
  destinationEdit,
  exportItemsEdit,
  type ExportPaymentData,
  exportPaymentEdit,
  incotermEdit,
  noteExchangeRateEdit,
  paymentDateEdit,
  paymentTermsEdit,
  permitsEdit,
  taxIdEdit,
} from '../export-editable-data';

/*
 * El valor de cada fila de "¿Qué datos cambiamos?" de la E (TUI-29 PR 3), lo que ve quien edita: "Etiqueta — valor".
 * Los flujos reales (`emission-edit.export.test.ts`) recorren el camino tipico; aca, los bordes de cada fila: lo que
 * falta, lo que va por defecto y los formatos.
 */

const memo: StepMemo = { get: () => undefined, set: () => undefined };

describe('las filas de la E en "¿Qué datos cambiamos?"', () => {
  describe('País de destino', () => {
    const describeDestination = destinationEdit().describe;

    it('con el CUIT publicado por ARCA, solo el país', () => {
      expect(describeDestination({ destinationCountry: 'ESTADOS UNIDOS', options: {} }, memo)).toBe('ESTADOS UNIDOS');
    });

    it('si ARCA no publica el CUIT y se eligió uno, el país con el CUIT con guiones', () => {
      expect(
        describeDestination(
          { countryCuitMissing: true, destinationCountry: 'BRASIL', options: { clientCountryCuit: 55000002126 } },
          memo,
        ),
      ).toBe('BRASIL (CUIT del país 55-00000212-6)');
    });

    it('si ARCA no publica el CUIT y se siguió sin él, lo dice', () => {
      expect(describeDestination({ countryCuitMissing: true, destinationCountry: 'CHILE', options: {} }, memo)).toBe(
        'CHILE (sin CUIT del país)',
      );
    });
  });

  it('ID impositivo: el escrito, o "ninguno"', () => {
    const describeTaxId = taxIdEdit().describe;

    expect(describeTaxId({ clientTaxId: '76.123.456-7' }, memo)).toBe('76.123.456-7');
    expect(describeTaxId({}, memo)).toBe('ninguno');
  });

  it('Cómo te pagan: en la moneda, en pesos con la de aduana o en pesos con la cotización escrita', () => {
    const describePayment = (payment: ExportPaymentData) => exportPaymentEdit(() => payment).describe(undefined, memo);

    expect(describePayment({ currencyCode: '060', sameCurrency: true })).toBe('En euros');
    expect(describePayment({ currencyCode: 'DOL', sameCurrency: false })).toBe('En pesos, con la de aduana de ARCA');
    expect(describePayment({ currencyCode: 'DOL', exchangeRate: 1420.5, sameCurrency: false })).toBe(
      'En pesos, cotización 1.420,50',
    );
  });

  it('Cotización de la nota E: la escrita, o la del comprobante asociado', () => {
    const describeRate = noteExchangeRateEdit<{ exchangeRate?: number }>(() => 'la factura E').describe;

    expect(describeRate({}, memo)).toBe('la de la factura E');
    expect(describeRate({ exchangeRate: 1174.6 }, memo)).toBe('1.174,60');
  });

  it('Ítems: el total en la moneda y cuántos son', () => {
    const describeItems = exportItemsEdit<{ items?: readonly ExportItemInput[] }>(() => 'USD').describe;

    expect(
      describeItems(
        {
          items: [
            { description: 'Consultoría', quantity: 2, unitPrice: 500 },
            { description: 'Soporte', quantity: 1, unitPrice: 250.5 },
          ],
        },
        memo,
      ),
    ).toBe('1.250,50 USD (2 ítems)');
  });

  describe('Incoterm', () => {
    const describeIncoterm = incotermEdit().describe;

    it('con el nombre que le da la tabla de ARCA', () => {
      expect(describeIncoterm({ incoterm: 'FOB', incotermName: 'Free On Board' }, memo)).toBe('FOB (Free On Board)');
    });

    it('sin nombre, o si el nombre es el mismo código (con espacios o en minúscula), solo el código', () => {
      expect(describeIncoterm({ incoterm: 'FOB' }, memo)).toBe('FOB');
      expect(describeIncoterm({ incoterm: 'FOB', incotermName: ' fob ' }, memo)).toBe('FOB');
      expect(describeIncoterm({ incoterm: 'FOB', incotermName: '  ' }, memo)).toBe('FOB');
    });
  });

  it('Permisos de embarque: separados por coma, o "ninguno"', () => {
    const describePermits = permitsEdit().describe;

    expect(describePermits({ permits: ['26001EC01000001A', '26001EC01000002B'] }, memo)).toBe(
      '26001EC01000001A, 26001EC01000002B',
    );
    expect(describePermits({ permits: ['26001EC01000001A'] }, memo)).toBe('26001EC01000001A');
    expect(describePermits({ permits: [] }, memo)).toBe('ninguno');
    expect(describePermits({}, memo)).toBe('ninguno');
  });

  it('Forma de pago: la escrita, o la que va por defecto', () => {
    const describeTerms = paymentTermsEdit().describe;

    expect(describeTerms({ paymentTerms: 'Pago anticipado' }, memo)).toBe('Pago anticipado');
    expect(describeTerms({}, memo)).toBe('Transferencia Internacional');
  });

  it('Actividad de WSFEX: el código, o "sin actividad"', () => {
    expect(activityEdit(() => 620100).describe(undefined, memo)).toBe('620100');
    expect(activityEdit(() => undefined).describe(undefined, memo)).toBe('sin actividad');
  });

  it('Fecha de pago: la escrita, o "la del comprobante"', () => {
    const describeDate = paymentDateEdit().describe;

    expect(describeDate({ paymentDate: '30/11/2026' }, memo)).toBe('30/11/2026');
    expect(describeDate({}, memo)).toBe('la del comprobante');
  });
});
