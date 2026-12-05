import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getVoucherKindByShortcut } from '../../../modules/billing/voucher-kind-map';
import { createSalesPointsCache } from '../../../modules/interactive/sales-points';
import { BACK } from '../../../modules/interactive/wizard';
import type { IssuedVoucher } from '../../../modules/vouchers/voucher-history';
import { stripAnsi } from '../../../ui';
import type { CliArcaRuntime } from '../../arca-runtime';
import { pickInvoice } from '../invoice-picker';
import type { InteractiveSession } from '../session';

import { createScript } from './script';

/**
 * TUI-38, lugar 3 (criterio 7): en una nota, "Ingresar el número a mano" ("Uno más viejo o de otro punto de venta") pide
 * el punto de venta de la lista de WSFE con todos los puntos, también los bloqueados y los de baja (la factura pudo
 * salir de uno que hoy está de baja), con su estado y el de la config primero. Se supone que la lista sale de
 * `ArcaParametersGateway.getSalesPoints` (como la de `arcli parametros puntos-venta`), que es `chooseOrTypeStep` y que
 * cada fila empieza con el número.
 */

let script = createScript([]);

vi.mock('../prompts', () => ({
  askTextStep: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
  chooseOrTypeStep: (...args: Parameters<typeof script.chooseOrTypeStep>) => script.chooseOrTypeStep(...args),
  chooseStep: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args),
  chooseStepWhileLoading: (...args: Parameters<typeof script.chooseStepWhileLoading>) =>
    script.chooseStepWhileLoading(...args),
  eraseLastAnswer: () => undefined,
  fitPageSize: () => 12,
}));

// La base de esta computadora, en memoria y vacía: el selector guarda lo que trae (LIBRO-1 PR 3b), sin SQLite.
vi.mock('../../../services/data', async (original) =>
  (await import('./local-first.fixture')).withLocalData(await original()),
);

const getSalesPoints = vi.hoisted(() =>
  vi.fn(async () => [
    { blocked: false, emissionType: 'CAE - RECE', number: 2 },
    { blocked: false, emissionType: 'CAE - RECE', number: 3 },
    { blocked: true, emissionType: 'CAE - RECE', number: 5 },
    { blocked: false, closedOn: '20250301', emissionType: 'CAE - RECE', number: 6 },
  ]),
);

vi.mock('../../../services/arca/arca-parameters.gateway', () => ({
  ArcaParametersGateway: class {
    public getSalesPoints = getSalesPoints;
  },
}));

const invoice = (number: number): IssuedVoucher => ({
  cae: '86400940834693',
  concept: 2,
  date: '20261001',
  documentNumber: 0,
  documentTypeCode: 99,
  ivaAmount: 21,
  netAmount: 100,
  number,
  total: 121,
});

function createSession(vouchers: IssuedVoucher[]): InteractiveSession {
  return {
    arca: {} as never,
    billingGateway: { createVoucher: vi.fn(), getNextVoucherNumber: vi.fn(), getQuotation: vi.fn() },
    historyGateway: {
      getLastNumber: vi.fn(async () => vouchers.reduce((max, voucher) => Math.max(max, voucher.number), 0)),
      getVoucher: vi.fn(async (number: number) => vouchers.find((voucher) => voucher.number === number)),
    },
    runtime: {
      config: { filasPorLista: 2 },
      cuit: 20111111112,
      environment: 'testing',
      pointOfSale: 3,
    } as unknown as CliArcaRuntime,
    salesPoints: createSalesPointsCache({ wsfe: () => getSalesPoints(), wsfex: async () => [] }),
    service: {} as never,
  };
}

const FC = getVoucherKindByShortcut('fc')!;
const options = { message: '¿Cuál?', pointOfSale: 3, voucherKind: FC };
const POINT_OF_SALE = /^Punto de venta/;

const pointOfSaleLists = () => script.chooseOrTypeStep.mock.calls.filter(([message]) => POINT_OF_SALE.test(message));
const labels = (rows: ReadonlyArray<{ readonly label: string }> = []) =>
  rows.map((row) => stripAnsi(row.label).replace(/\s+/g, ' ').trim());

beforeEach(() => {
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
});

afterEach(() => {
  vi.restoreAllMocks();
  getSalesPoints.mockClear();
});

describe('nota sobre una factura a mano: el punto de venta (TUI-38)', () => {
  it('criterio 7: lista de WSFE con todos, con su estado, y el de la config primero', async () => {
    script = createScript([
      [/Cuál/, 'Ingresar el número a mano'],
      [POINT_OF_SALE, '6'],
      [/Número/, '10'],
    ]);

    await expect(pickInvoice(createSession([invoice(10)]), options)).resolves.toMatchObject({
      invoice: { number: 10 },
      pointOfSale: 6,
    });

    const rows = labels(pointOfSaleLists()[0]?.[1]);

    const numbers = rows.map((label) => Number(/^(\d+)/.exec(label)?.[1]));

    expect(getSalesPoints).toHaveBeenCalled();
    expect([...numbers].sort()).toEqual([2, 3, 5, 6]);
    expect(numbers[0]).toBe(3);
    expect(rows[0]).toContain('(el de tu configuración)');
    expect(rows.find((label) => label.startsWith('5'))).toContain('bloqueado');
    expect(rows.find((label) => label.startsWith('6'))).toContain('de baja');
  });

  it('criterio 7: volver desde el número vuelve a la lista con el elegido', async () => {
    script = createScript([
      [/Cuál/, 'Ingresar el número a mano'],
      [POINT_OF_SALE, '6'],
      [/Número/, BACK],
      [POINT_OF_SALE, '6'],
      [/Número/, '10'],
    ]);

    await expect(pickInvoice(createSession([invoice(10)]), options)).resolves.toMatchObject({ pointOfSale: 6 });

    const lists = pointOfSaleLists();

    expect(lists).toHaveLength(2);
    expect(String(lists[1]?.[2].previous)).toBe('6');
  });
});
