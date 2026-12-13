import { describe, expect, it, vi } from 'vitest';

import {
  inferIvaRate,
  type IssuedVoucher,
  RECENT_VOUCHERS_LIMIT,
  resolveDocumentType,
  type VoucherHistoryGateway,
  VoucherQueryError,
} from '../voucher-history';
import { lookupVoucherList } from '../voucher-lookup';
import { resolveQueryableVoucher, type VoucherSource } from '../voucher-query';

/** Los últimos de ARCA, sin base: lo que hacía `listRecentVouchers` antes de LIBRO-1 PR 3a. */
async function listRecentVouchers(
  gateway: VoucherHistoryGateway,
  pointOfSale: number,
  _type: 6,
  { limit = RECENT_VOUCHERS_LIMIT }: { readonly limit?: number } = {},
) {
  const source = { ...resolveQueryableVoucher('fb'), gateway } as VoucherSource;

  return (await lookupVoucherList(source, { environment: 'testing', limit, pointOfSale }, { arcaOnly: false }))
    .vouchers;
}

function voucher(number: number): IssuedVoucher {
  return {
    date: '20261001',
    documentNumber: 0,
    documentTypeCode: 99,
    ivaAmount: 21,
    netAmount: 100,
    number,
    total: 121,
  };
}

describe('listRecentVouchers', () => {
  it('trae los ultimos comprobantes del mas nuevo al mas viejo', async () => {
    const getVoucher = vi.fn(async (number: number) => voucher(number));
    const result = await listRecentVouchers({ getLastNumber: async () => 14, getVoucher }, 3, 6, { limit: 5 });

    expect(result.map((item) => item.number)).toEqual([14, 13, 12, 11, 10]);
    expect(getVoucher).toHaveBeenCalledWith(14, 3, 6);
  });

  it('no consulta numeros menores a 1', async () => {
    const getVoucher = vi.fn(async (number: number) => voucher(number));
    const result = await listRecentVouchers({ getLastNumber: async () => 2, getVoucher }, 3, 6);

    expect(result.map((item) => item.number)).toEqual([2, 1]);
  });

  it('devuelve vacio si no hay comprobantes y omite los que ARCA no devuelve', async () => {
    expect(await listRecentVouchers({ getLastNumber: async () => 0, getVoucher: vi.fn() }, 3, 6)).toEqual([]);

    const sparse = await listRecentVouchers(
      { getLastNumber: async () => 3, getVoucher: async (number) => (number === 2 ? undefined : voucher(number)) },
      3,
      6,
    );

    expect(sparse.map((item) => item.number)).toEqual([3, 1]);
  });
});

describe('uno que existe y no se pudo leer (ARQ-22)', () => {
  const failing = (existing?: { readonly cae: string; readonly number: number }) =>
    new VoucherQueryError('mensaje', { errores: [] }, 'sugerencia', 'motivo', { existing });

  it('va en su lugar, con los datos del error; el que no existe no va', async () => {
    const getVoucher = async (number: number) => {
      if (number === 3) throw failing({ cae: '75123456789012', number: 3 });

      return number === 2 ? undefined : voucher(number);
    };

    expect(await listRecentVouchers({ getLastNumber: async () => 4, getVoucher }, 3, 6)).toEqual([
      voucher(4),
      { cae: '75123456789012', number: 3, unreadable: true },
      voucher(1),
    ]);
  });

  it('si no se sabe si existe, falla la lista', async () => {
    const error = failing();

    expect(error.exists).toBe(false);
    await expect(
      listRecentVouchers({ getLastNumber: async () => 1, getVoucher: () => Promise.reject(error) }, 3, 6),
    ).rejects.toBe(error);
  });
});

describe('inferIvaRate', () => {
  it.each([
    [100, 21, '21'],
    [100, 10.5, '10.5'],
    [826.45, 173.55, '21'],
    [100, 0, '0'],
    // Montos chicos: el IVA viene redondeado a centavos y la proporcion se aleja de la tasa.
    [0.5, 0.11, '21'],
    [1, 0.03, '2.5'],
    [0.1, 0.01, '10.5'],
    [0.01, 0, '0'],
    // 43 × 0,105 da 4,51499… en punto flotante: para abajo ya salía, para arriba no (abajo).
    [43, 4.51, '10.5'],
  ] as const)('deduce la alícuota de neto %s e IVA %s', (net, iva, expected) => {
    expect(inferIvaRate(net, iva)).toBe(expected);
  });

  it('no deduce nada sin neto o con una tasa desconocida', () => {
    expect(inferIvaRate(0, 0)).toBeUndefined();
    expect(inferIvaRate(100, 19)).toBeUndefined();
  });

  // Tests primero: el neto por la tasa cae justo en el medio centavo y quien emitió pudo redondear para cualquier lado.
  // En punto flotante, 43 × 0,105 da 4,51499…: el IVA de 4,52 (para arriba, como ARCLI) no se reconocía.
  it.fails.each([
    [43, 4.52, '10.5'],
    [1, 0.1, '10.5'],
    [21.5, 4.52, '21'],
    [0.5, 0.13, '27'],
    [1.5, 0.4, '27'],
    [2.9, 0.15, '5'],
    [5.8, 0.15, '2.5'],
  ] as const)('deduce la alícuota con el medio centavo para cualquier lado: neto %s e IVA %s', (net, iva, expected) => {
    expect(inferIvaRate(net, iva)).toBe(expected);
  });

  it('no acepta un IVA a más de medio centavo de la cuenta exacta', () => {
    // 43 × 0,105 = 4,515: 4,50 y 4,53 no salen de redondearlo.
    expect(inferIvaRate(43, 4.5)).toBeUndefined();
    expect(inferIvaRate(43, 4.53)).toBeUndefined();
  });
});

describe('resolveDocumentType', () => {
  it('traduce los codigos de documento de ARCA', () => {
    expect(resolveDocumentType(80)).toBe('cuit');
    expect(resolveDocumentType(96)).toBe('dni');
    expect(resolveDocumentType(99)).toBe('consumidor-final');
    expect(resolveDocumentType(1)).toBeUndefined();
  });
});
