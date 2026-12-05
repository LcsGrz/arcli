import { describe, expect, it } from 'vitest';

import { clientDataFromExportResult } from '../../export/export.save-client';
import type { ExportExecutionResult } from '../../export/export.types';
import {
  batchSaveClientErrors,
  checkBillingSaveClient,
  clientDataFromBillingInput,
  resolveBillingSaveClientRequest,
} from '../billing.save-client';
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

describe('B: en un lote con --guardar-cliente sin alias, lo que no se puede guardar se saltea', () => {
  const flag = { guardarCliente: true } as const;

  it('una nota con asociado, un comprobante con la clave cliente y un consumidor final sin documento', () => {
    expect(resolveBillingSaveClientRequest({ file: {}, flags: flag }, true, true)).toEqual({ skipped: 'asociado' });
    expect(resolveBillingSaveClientRequest({ file: { cliente: 'loro' }, flags: flag }, false, true)).toEqual({
      skipped: 'cliente',
    });

    const start = resolveBillingSaveClientRequest({ file: {}, flags: flag }, false, true);

    expect(checkBillingSaveClient(start, { documentType: 'consumidor-final' }, undefined)).toEqual({
      saveClientSkipped: 'consumidor-final',
    });
  });

  it('fuera de un lote, con alias o con la clave en el comprobante, es error', () => {
    expect(() => resolveBillingSaveClientRequest({ file: {}, flags: flag }, true, false)).toThrow(/asociado/);
    expect(() => resolveBillingSaveClientRequest({ file: {}, flags: { guardarCliente: 'acme' } }, true, true)).toThrow(
      /asociado/,
    );
    expect(() => resolveBillingSaveClientRequest({ file: { guardarCliente: true }, flags: flag }, true, true)).toThrow(
      /asociado/,
    );
  });

  it('guardarCliente false en el comprobante lo excluye aunque esté el flag', () => {
    expect(resolveBillingSaveClientRequest({ file: { guardarCliente: false }, flags: flag }, false, true)).toEqual({});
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

  it('H4: el receptor es el número: un CUIT y un CUIL iguales son el mismo, y no lleva dos alias', () => {
    const cuil = input({ documentNumber: 30711111111, documentType: 'cuil', saveClient: { alias: 'uno' } });

    expect(batchSaveClientErrors([to(30711111111, 'uno'), cuil], [1, 2], false)).toEqual([]);
    expect(
      batchSaveClientErrors([to(30711111111, 'uno'), to(30711111111), to(30711111111, 'dos')], [1, 2, 3], false),
    ).toEqual([
      expect.objectContaining({
        code: 'INPUT_VALIDATION_ERROR',
        index: 3,
        message:
          'El receptor 30711111111 ya va con el alias "uno" en este lote: no puede guardarse también como "dos".',
      }),
    ]);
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
