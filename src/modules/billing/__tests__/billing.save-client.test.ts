import { describe, expect, it } from 'vitest';

import { clientDataFromExportResult } from '../../export/export.save-client';
import type { ExportExecutionResult } from '../../export/export.types';
import { batchSaveClientErrors, clientDataFromBillingInput } from '../billing.save-client';
import { type BillingCommandInput, billingCommandSchema } from '../billing.schemas';

/**
 * Guardar el receptor como cliente (CLIENTES-1 PR 5, criterios 8, 9 y 10): qué datos se guardan (los que usó el
 * comprobante, sin consultar el padrón de nuevo) y el alias de un lote, que es de un solo receptor.
 */

const NOW = new Date('2026-12-05T15:00:00.000Z');

function input(extra: Record<string, unknown>): BillingCommandInput {
  return billingCommandSchema.parse({
    concept: 'servicios',
    documentNumber: 30711111111,
    documentType: 'cuit',
    ivaCondition: 'responsable-inscripto',
    shortcut: 'fa',
    totalAmount: 1000,
    ...extra,
  });
}

describe('clientDataFromBillingInput (criterio 10)', () => {
  it('documento, condición, nombre y domicilio escritos, con el alias del pedido', () => {
    expect(
      clientDataFromBillingInput(
        input({ receiverAddress: 'Av. Siempreviva 742', receiverName: 'ACME S.A.', saveClient: { alias: 'acme' } }),
        NOW,
      ),
    ).toEqual({
      alias: 'acme',
      condicionIva: 1,
      domicilio: 'Av. Siempreviva 742',
      nombre: 'ACME S.A.',
      numeroDocumento: '30711111111',
      tipoDocumento: 80,
    });
  });

  it('con el padrón ya consultado: lo que trajo y cuándo (padronConsultadoEl), sin consultarlo de nuevo', () => {
    expect(
      clientDataFromBillingInput(
        input({ ivaConditionSource: 'padron', receiverFromPadron: ['name'], receiverName: 'CLIENTE DE PRUEBA SA' }),
        NOW,
      ),
    ).toMatchObject({ nombre: 'CLIENTE DE PRUEBA SA', padronConsultadoEl: '2026-12-05T15:00:00.000Z' });
  });

  it('con DNI y sin nombre: nada inventado', () => {
    expect(
      clientDataFromBillingInput(
        input({ documentNumber: 30123456, documentType: 'dni', ivaCondition: 'consumidor-final', shortcut: 'fb' }),
        NOW,
      ),
    ).toEqual({ condicionIva: 5, numeroDocumento: '30123456', tipoDocumento: 96 });
  });

  it('el asistente: el nombre, el domicilio y el alias elegidos pisan los de la entrada', () => {
    expect(
      clientDataFromBillingInput(input({ receiverName: 'Del padrón' }), NOW, {
        address: 'Escrito 1',
        alias: 'acme-sa',
        name: 'ACME S.A.',
      }),
    ).toMatchObject({ alias: 'acme-sa', domicilio: 'Escrito 1', nombre: 'ACME S.A.' });
  });
});

describe('batchSaveClientErrors (P4, criterio 9)', () => {
  const to = (documentNumber: number, alias?: string) =>
    input({ documentNumber, saveClient: alias === undefined ? {} : { alias } });

  it('el alias del flag con más de un receptor: cada uno que no es el primero, con su índice', () => {
    const errors = batchSaveClientErrors(
      [to(30711111111, 'acme'), to(30711111111, 'acme'), to(27222222228, 'acme')],
      [1, 2, 4],
      true,
    );

    expect(errors).toEqual([
      expect.objectContaining({
        code: 'INPUT_VALIDATION_ERROR',
        index: 4,
        message:
          '`--guardar-cliente acme` guarda un solo cliente con ese alias, y este lote factura a más de un receptor.',
      }),
    ]);
  });

  it('la misma clave con alias en dos receptores; sin alias, nada', () => {
    expect(batchSaveClientErrors([to(30711111111, 'uno'), to(27222222228, 'uno')], [1, 2], false)).toEqual([
      expect.objectContaining({
        index: 2,
        message: 'El alias "uno" de la clave `guardarCliente` de `--cargar` ya es de otro receptor de este lote.',
      }),
    ]);
    expect(batchSaveClientErrors([to(30711111111), to(27222222228)], [1, 2], false)).toEqual([]);
  });
});

describe('clientDataFromExportResult (criterio 8)', () => {
  const result = {
    display: { countryName: 'ESTADOS UNIDOS' },
    payload: {
      Cliente: 'X Ltd',
      Cuit_pais_cliente: 55000002126,
      Domicilio_cliente: '1 High St, London',
      Dst_cmp: 212,
      Id_impositivo: 'GB-000-TEST',
    },
  } as unknown as Pick<ExportExecutionResult, 'display' | 'payload'>;

  it('nombre, domicilio, país con su nombre, CUIT del país e ID impositivo: lo que fue a ARCA', () => {
    expect(clientDataFromExportResult(result, { alias: 'xltd' })).toEqual({
      alias: 'xltd',
      cuitPais: '55000002126',
      domicilio: '1 High St, London',
      extras: { 'arcli.pais': { codigo: 212, nombre: 'ESTADOS UNIDOS' } },
      idImpositivo: 'GB-000-TEST',
      nombre: 'X Ltd',
      pais: 212,
    });
  });
});
