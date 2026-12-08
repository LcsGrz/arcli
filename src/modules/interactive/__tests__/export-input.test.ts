import { describe, expect, it } from 'vitest';

import { foreignClient } from '../../clients/__tests__/client-store.fixtures';
import {
  activeSavedExportClient,
  buildExportInput,
  type ExportFlowState,
  savedExportClientChoice,
} from '../export-input';

const ITEMS = [
  { description: 'Consultoría', quantity: 10, unit: 7, unitPrice: 100.005 },
  { description: 'Soporte', quantity: 1, unit: 7, unitPrice: 499.95 },
];

const STATE: ExportFlowState = {
  clientAddress: '123 Main St',
  clientName: 'ACME LLC',
  clientTaxId: '12-3456789',
  currencyCode: 'DOL',
  destinationCountry: 'ESTADOS UNIDOS',
  exportType: 2,
  items: ITEMS,
  options: {},
  paymentDate: '20/11/2026',
  paymentTerms: 'Transferencia',
  sameCurrency: true,
};

describe('buildExportInput', () => {
  it('arma la entrada de `arcli fe` con lo respondido, sin emitir; el monto es la suma de los ítems (NAV-10)', () => {
    expect(buildExportInput(STATE, {})).toEqual({
      activity: undefined,
      // Cada renglón redondeado a dos decimales, como lo suma el CLI: 1.000,05 + 499,95.
      amount: 1500,
      clientAddress: '123 Main St',
      clientName: 'ACME LLC',
      clientTaxId: '12-3456789',
      currencyCode: 'DOL',
      destinationCountry: 'ESTADOS UNIDOS',
      emit: false,
      exportType: 2,
      incoterm: undefined,
      items: ITEMS,
      paymentDate: '20/11/2026',
      paymentTerms: 'Transferencia',
      permits: undefined,
      permitsExisting: undefined,
      sameCurrency: true,
    });
  });

  it('sin ítems todavía no hay monto', () => {
    expect(buildExportInput({ ...STATE, items: undefined }, {}).amount).toBeUndefined();
    expect(buildExportInput({ ...STATE, items: [] }, {}).amount).toBeUndefined();
  });

  it('la actividad escrita le gana a la de la config; sin escribirla, va la de la config', () => {
    expect(buildExportInput({ ...STATE, activity: 711000 }, { configuredActivity: 620100 }).activity).toBe(711000);
    expect(buildExportInput(STATE, { configuredActivity: 620100 }).activity).toBe(620100);
  });

  it('los permisos van como ya existentes; sin permisos, tampoco la marca', () => {
    expect(buildExportInput({ ...STATE, exportType: 1, permits: ['26001EC01000123A'] }, {})).toMatchObject({
      permits: ['26001EC01000123A'],
      permitsExisting: true,
    });
  });

  it('suma los opcionales y la cotización escrita', () => {
    const input = buildExportInput(
      {
        ...STATE,
        exchangeRate: 1180,
        incoterm: 'FOB',
        options: { incotermDescription: 'FOB Bs. As.', language: 2, voucherDate: '17/11/2026' },
      },
      {},
    );

    expect(input).toMatchObject({
      exchangeRate: 1180,
      incoterm: 'FOB',
      incotermDescription: 'FOB Bs. As.',
      language: 2,
      voucherDate: '17/11/2026',
    });
  });
});

describe('activeSavedExportClient con un incoterm habitual', () => {
  const acme = savedExportClientChoice({
    ...foreignClient({ valoresPorDefecto: { e: { incoterm: 'FOB' } } }),
    createdAt: '2026-12-07T15:00:00.000Z',
    id: 'id-acme',
    updatedAt: '2026-12-07T15:00:00.000Z',
  });
  const state: ExportFlowState = {
    clientAddress: acme.address,
    clientName: acme.name,
    exportType: 1,
    incoterm: 'FOB',
    items: ITEMS,
    options: {},
    savedClient: acme,
  };

  it('con el incoterm (el habitual u otro), sigue vinculado: `--cliente` lo puede repetir', () => {
    expect(activeSavedExportClient(state)).toBe(acme);
    expect(activeSavedExportClient({ ...state, incoterm: 'CIF' })).toBe(acme);
  });

  it('en bienes, sin incoterm se desvincula: `--cliente` pondría el habitual y no hay flag que lo saque', () => {
    expect(activeSavedExportClient({ ...state, incoterm: undefined })).toBeUndefined();
    expect(buildExportInput({ ...state, incoterm: undefined }, {}).savedClient).toBeUndefined();
  });

  it('fuera de bienes no se pregunta: sigue vinculado y la entrada lleva el habitual, como `--cliente`', () => {
    const services = { ...state, exportType: 2 as const, incoterm: undefined };

    expect(activeSavedExportClient(services)).toBe(acme);
    expect(buildExportInput(services, {})).toMatchObject({ incoterm: 'FOB', savedClient: acme.link });
  });
});
