import { describe, expect, it } from 'vitest';

import { serializeError } from '../../../lib/errors/serialize-error';
import type { StoredClient } from '../../clients/client-store';
import {
  assertBillingSaveClientNotWithSavedClient,
  batchSaveClientErrors,
  checkBillingSaveClient,
  clientDataFromBillingInput,
  resolveBillingSaveClientRequest,
} from '../billing.save-client';
import { type BillingCommandInput, billingCommandSchema } from '../billing.schemas';

/**
 * Guardar el receptor de A, B y C como cliente (CLIENTES-1 PR 5), lo que dejó sin fijar Stryker en la 2.7: de dónde
 * vino el pedido (`--guardar-cliente` o la clave `guardarCliente`) y cuál gana frente a `--cliente`, las sugerencias del
 * lote y qué datos se guardan. CUITs ficticios.
 */

const NOW = new Date('2026-12-05T15:00:00.000Z');
const CUIT = 30711111111;

function input(extra: Record<string, unknown>): BillingCommandInput {
  return billingCommandSchema.parse({
    concept: 'servicios',
    documentNumber: CUIT,
    documentType: 'cuit',
    ivaCondition: 'responsable-inscripto',
    shortcut: 'fa',
    totalAmount: 1000,
    ...extra,
  });
}

/** El error que lanzó `run`, como en el `--json`. */
function failureOf(run: () => unknown) {
  try {
    run();
  } catch (error) {
    return serializeError(error);
  }

  throw new Error('No falló.');
}

const FROM_FILE =
  'La clave `guardarCliente` de `--cargar` y `--cliente` juntos no: el cliente de `--cliente` ya está guardado.';
const FROM_FLAG = '`--guardar-cliente` y `--cliente` juntos no: el cliente de `--cliente` ya está guardado.';

describe('H3 antes de buscar el cliente: la clave guardarCliente del comprobante de --cargar', () => {
  const errorOf = (flags: { cliente?: string; guardarCliente?: string | true }, source: unknown) =>
    failureOf(() => assertBillingSaveClientNotWithSavedClient(flags, source)).error;

  it.each([
    ['true', true],
    ['con alias', 'acme'],
  ])('guardarCliente %s con la clave cliente: el error nombra la clave', (_name, guardarCliente) => {
    expect(errorOf({}, { cliente: 'loro', guardarCliente })).toBe(FROM_FILE);
  });

  it('guardarCliente con --cliente en la línea: también', () => {
    expect(errorOf({ cliente: 'loro' }, { guardarCliente: true })).toBe(FROM_FILE);
  });

  it('--guardar-cliente con la clave cliente del comprobante: el error nombra el flag', () => {
    expect(errorOf({ guardarCliente: true }, { cliente: 'loro' })).toBe(FROM_FLAG);
  });

  it('guardarCliente false excluye el comprobante aunque esté --guardar-cliente', () => {
    expect(() =>
      assertBillingSaveClientNotWithSavedClient({ guardarCliente: true }, { cliente: 'loro', guardarCliente: false }),
    ).not.toThrow();
  });

  it.each([
    ['guardarCliente que no es sí/no ni texto', { cliente: 'loro', guardarCliente: 1 }],
    ['una clave cliente que no es texto', { cliente: 5, guardarCliente: true }],
    ['un --cargar que es null', null],
    ['un lote (lo mira cada comprobante)', [{ cliente: 'loro', guardarCliente: true }]],
  ])('%s: acá no es error (lo informa la validación de cada uno)', (_name, source) => {
    expect(() => assertBillingSaveClientNotWithSavedClient({}, source)).not.toThrow();
  });
});

describe('resolveBillingSaveClientRequest: con un cliente guardado', () => {
  it.each([
    ['--cliente', { file: {}, flags: { cliente: 'loro', guardarCliente: 'acme' } }],
    ['la clave cliente', { file: { cliente: 'loro' }, flags: { guardarCliente: 'acme' } }],
  ])('%s con --guardar-cliente con alias: error, también en un lote', (_name, layers) => {
    expect(failureOf(() => resolveBillingSaveClientRequest(layers, false, true)).error).toBe(FROM_FLAG);
  });

  it('un --cliente o una clave cliente en blanco no es un cliente guardado', () => {
    expect(
      resolveBillingSaveClientRequest(
        { file: { cliente: ' ' }, flags: { cliente: ' ', guardarCliente: 'acme' } },
        false,
      ),
    ).toEqual({ request: { alias: 'acme', from: 'flag' } });
  });

  it('en un lote con --guardar-cliente sin alias, un --cliente en blanco no impide saltear la clave cliente', () => {
    expect(
      resolveBillingSaveClientRequest(
        { file: { cliente: 'loro' }, flags: { cliente: ' ', guardarCliente: true } },
        false,
        true,
      ),
    ).toEqual({ skipped: 'cliente' });
  });

  it('en un lote, una clave cliente en blanco no es un cliente: el pedido sigue, y se saltea lo que no se pueda guardar', () => {
    expect(
      resolveBillingSaveClientRequest({ file: { cliente: ' ' }, flags: { guardarCliente: true } }, false, true),
    ).toEqual({ lenient: true, request: { from: 'flag' } });
  });

  it('sin decir si es un lote, no lo es: una nota con asociado es error', () => {
    expect(() => resolveBillingSaveClientRequest({ file: {}, flags: { guardarCliente: true } }, true)).toThrow(
      /asociado/,
    );
  });
});

describe('checkBillingSaveClient: el receptor', () => {
  const start = { request: { alias: 'loro', from: 'flag' as const } };

  it('sin tipo de documento es consumidor final, aunque tenga número: no se guarda', () => {
    expect(failureOf(() => checkBillingSaveClient(start, { documentNumber: CUIT }, undefined))).toEqual({
      codigo: 'INPUT_VALIDATION_ERROR',
      detalles: { campo: 'guardarCliente' },
      error:
        'Un consumidor final sin documento no se puede guardar como cliente: `--guardar-cliente` necesita un receptor con CUIT, CUIL o DNI.',
      sugerencia:
        'Pasá el documento del receptor (`--cuit`, `--cuil` o `--dni`), o sacá el pedido de guardar el cliente.',
    });
  });

  it('con CUIT y sin número no es consumidor final: lo deja a la validación del documento, que pide el número', () => {
    const existing = [{ alias: 'loro', createdAt: '', id: 'c', updatedAt: '' } as StoredClient];

    expect(checkBillingSaveClient(start, { documentType: 'cuit' }, existing)).toEqual({});
    // En el lote de `--guardar-cliente` sin alias tampoco se saltea como consumidor final.
    expect(checkBillingSaveClient({ lenient: true, request: { from: 'flag' } }, { documentType: 'cuit' }, [])).toEqual(
      {},
    );
  });

  it('el mismo receptor ya guardado con ese alias no es "otro cliente" (P1)', () => {
    const saved = {
      alias: 'loro',
      createdAt: '',
      id: 'c',
      numeroDocumento: String(CUIT),
      updatedAt: '',
    } as StoredClient;

    expect(checkBillingSaveClient(start, { documentNumber: CUIT, documentType: 'cuit' }, [saved])).toEqual({
      saveClient: { alias: 'loro' },
    });
  });
});

describe('batchSaveClientErrors: la sugerencia de cada error', () => {
  const to = (documentNumber: number, alias: string) => input({ documentNumber, saveClient: { alias } });

  it('el alias del flag con más de un receptor sugiere sin alias o la clave en cada uno', () => {
    expect(batchSaveClientErrors([to(CUIT, 'acme'), to(27222222228, 'acme')], [1, 2], true)).toEqual([
      expect.objectContaining({
        suggestion:
          'Usá `--guardar-cliente` sin alias (guarda cada receptor nuevo), o la clave `guardarCliente` en cada comprobante.',
      }),
    ]);
  });

  it('la misma clave en dos receptores sugiere un alias por receptor', () => {
    expect(batchSaveClientErrors([to(CUIT, 'uno'), to(27222222228, 'uno')], [1, 2], false)).toEqual([
      expect.objectContaining({ suggestion: 'Usá un alias distinto para cada receptor.' }),
    ]);
  });

  it('un receptor con dos alias sugiere el mismo en todos, o sin alias', () => {
    expect(batchSaveClientErrors([to(CUIT, 'uno'), to(CUIT, 'dos')], [1, 2], false)).toEqual([
      expect.objectContaining({ suggestion: 'Usá el mismo alias en todos sus comprobantes, o `true` sin alias.' }),
    ]);
  });
});

describe('clientDataFromBillingInput: el padrón y lo escrito', () => {
  it('con la condición del padrón (sin datos del receptor): cuándo se consultó', () => {
    expect(clientDataFromBillingInput(input({ ivaConditionSource: 'padron' }), NOW)).toHaveProperty(
      'padronConsultadoEl',
      NOW.toISOString(),
    );
  });

  it('con el nombre del padrón y la condición escrita: también', () => {
    expect(
      clientDataFromBillingInput(input({ receiverFromPadron: ['name'], receiverName: 'CLIENTE DE PRUEBA SA' }), NOW),
    ).toHaveProperty('padronConsultadoEl', NOW.toISOString());
  });

  it('sin padrón, no', () => {
    expect(clientDataFromBillingInput(input({ receiverFromPadron: [] }), NOW)).not.toHaveProperty('padronConsultadoEl');
  });

  it('un nombre o domicilio del asistente en blanco no pisa el de la entrada; los escritos van sin espacios', () => {
    expect(
      clientDataFromBillingInput(input({ receiverAddress: ' Calle Falsa 123 ', receiverName: 'ACME S.A.' }), NOW, {
        address: '  ',
        name: ' ',
      }),
    ).toMatchObject({ domicilio: 'Calle Falsa 123', nombre: 'ACME S.A.' });
  });
});
