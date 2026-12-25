import { describe, expect, it, vi } from 'vitest';

import type { FacturaA } from '../../catalog/voucher-values';
import type { IssuedVoucher } from '../../vouchers/voucher-history';
import { checkAssociatedInArca, type ReadAssociated } from '../billing.associated-lookup';
import type { BillingCommandInput } from '../billing.schemas';
import { BillingService } from '../billing.service';

/** El asociado escrito con `--ac fa`: el A común (1) o el sujeto a retención (51), que ARCA numera aparte. */

const CUIT = 20123456786;
const runtime = { cuit: CUIT, environment: 'testing', pointOfSale: 3 } as const;
const clock = { now: () => new Date('2026-03-18T12:00:00Z') };

const issued = (total: number): IssuedVoucher => ({
  currency: 'PES',
  date: '20260310',
  documentNumber: 30709965812,
  documentTypeCode: 80,
  ivaAmount: 0,
  netAmount: total,
  number: 12,
  result: 'A',
  total,
});

const note = (associated: object = { shortcut: 'fa' }): BillingCommandInput => ({
  associatedVoucher: { numero: 12, puntoVenta: 3, ...associated },
  billingDate: '18/03/2026',
  cancellation: false,
  concept: 'servicios',
  currencyCode: 'PES',
  documentNumber: 30709965812,
  documentType: 'cuit',
  emit: true,
  exchangeRate: 1,
  ivaCondition: 'responsable-inscripto',
  sameCurrency: false,
  shortcut: 'nca',
  totalAmount: 1000,
});

type Answer = 'no-contesta' | 'no-esta' | 'otro-sistema' | number;

/** Lo que tiene ARCA en el número 12 de cada código: su total, o por qué no se sabe. */
async function check(
  answers: Readonly<Record<number, Answer>>,
  options: { readonly facturaA?: FacturaA; readonly input?: BillingCommandInput; readonly read?: ReadAssociated } = {},
) {
  const { facturaA, input = note(), read } = options;
  const getVoucher = vi.fn(async (_number: number, _pointOfSale: number, type: number) => {
    const answer = answers[type];

    if (answer === 'no-contesta') {
      throw new Error('sin respuesta');
    }

    return typeof answer === 'number' ? issued(answer) : null;
  });
  const elsewhere = Object.values(answers).includes('otro-sistema');
  const run = () =>
    checkAssociatedInArca({
      facturaA,
      gateway: { getLastNumber: async () => 0, getVoucher } as never,
      input,
      read,
      runtime,
      salesPoints: {
        getSalesPoints: async () => [{ blocked: false, emissionType: 'CAE', number: elsewhere ? 9 : 3 }] as never,
      },
      service: new BillingService({ clock }),
    });
  const asked = () => getVoucher.mock.calls.map(([, , type]) => type);

  try {
    const { input: checked } = await run();
    const { CbtesAsoc } = new BillingService({ clock }).buildVoucherPayload(checked, runtime);

    return { asked: asked(), tipo: CbtesAsoc?.[0]?.Tipo };
  } catch (error) {
    const { message, suggestion } = error as Error & { readonly suggestion?: string };

    return { asked: asked(), error: message, suggestion };
  }
}

const CODES = 'Decí cuál es con su código en lugar de `--ac`: `--at 1` o `--at 51`.';

describe('sin `emisor.facturaA` configurada', () => {
  it('con el común no consulta nada más', async () => {
    expect(await check({ 1: 5000, 51: 5000 })).toEqual({ asked: [1], tipo: 1 });
  });

  it('sin el común, toma el sujeto a retención si existe', async () => {
    expect(await check({ 1: 'no-esta', 51: 5000 })).toEqual({ asked: [1, 51], tipo: 51 });
  });

  it.each(['no-esta', 'no-contesta'] as const)('sin ninguno (el 51, %s), el error de siempre', async (other) => {
    expect(await check({ 1: 'no-esta', 51: other })).toMatchObject({
      error: 'ARCA no tiene la factura A 00003-00000012.',
    });
  });

  it('si ARCA no contesta sigue con el aviso, como siempre', async () => {
    expect(await check({ 1: 'no-contesta', 51: 5000 })).toEqual({ asked: [1], tipo: 1 });
  });
});

describe.each(['comun', 'cbu-informada', 'sujeta-a-retencion'] as const)('con `%s`', (facturaA) => {
  it('vale el que existe', async () => {
    expect(await check({ 1: 5000, 51: 'no-esta' }, { facturaA })).toEqual({ asked: [1, 51], tipo: 1 });
    expect(await check({ 1: 'no-esta', 51: 5000 }, { facturaA })).toEqual({ asked: [1, 51], tipo: 51 });
  });

  it.each([
    [{ 1: 5000, 51: 5000 }, /ARCA tiene los dos/],
    [{ 1: 'no-contesta', 51: 5000 }, /No se pudo consultar en ARCA si .*: sin respuesta/],
    [{ 1: 5000, 51: 'no-contesta' }, /No se pudo consultar en ARCA si .*: sin respuesta/],
    [{ 1: 'no-contesta', 51: 'no-contesta' }, /No se pudo consultar en ARCA/],
    [{ 1: 'otro-sistema', 51: 'otro-sistema' }, /ARCA no tiene ninguno de los dos/],
  ] as const)('si no se sabe cuál es (%j), pide el código', async (answers, message) => {
    expect(await check(answers, { facturaA })).toEqual({
      asked: [1, 51],
      error: expect.stringMatching(message),
      suggestion: CODES,
    });
  });

  it('si no está ninguno, el error de siempre', async () => {
    expect(await check({ 1: 'no-esta', 51: 'no-esta' }, { facturaA })).toMatchObject({
      error: 'ARCA no tiene la factura A 00003-00000012.',
    });
  });

  it('con el código no hay duda', async () => {
    for (const tipo of [1, 51]) {
      expect(await check({ 1: 5000, 51: 5000 }, { facturaA, input: note({ tipo }) })).toEqual({ asked: [tipo], tipo });
    }

    expect(await check({ 1: 5000, 51: 5000 }, { facturaA, input: note({ shortcut: 'fa', tipo: 51 }) })).toEqual({
      asked: [51],
      tipo: 51,
    });
  });

  it('el que ya leyó el asistente dice cuál es, sin consultar de nuevo', async () => {
    const read = { arcaType: 51, number: 12, pointOfSale: 3, voucher: issued(5000) };

    expect(await check({ 1: 5000 }, { facturaA, read })).toEqual({ asked: [], tipo: 51 });
  });
});

describe('el tope de la nota de crédito', () => {
  it('es el total del sujeto a retención, y el error lo nombra', async () => {
    expect(await check({ 1: 'no-esta', 51: 800 }, { facturaA: 'sujeta-a-retencion' })).toMatchObject({
      error: expect.stringContaining('la factura A sujeta a retención 00003-00000012, de $ 800'),
    });
  });
});

it('el atajo de otro comprobante no vale con ese código', async () => {
  expect(await check({}, { input: note({ shortcut: 'fa', tipo: 53 }) })).toMatchObject({
    error: expect.stringContaining('El atajo "fa" es el tipo 1, no el 53'),
  });
});
