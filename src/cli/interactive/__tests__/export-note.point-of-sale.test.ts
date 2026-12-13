import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { arcliConfigSchema } from '../../../modules/config/config.schemas';
import { createSalesPointsCache } from '../../../modules/interactive/sales-points';
import { BACK } from '../../../modules/interactive/wizard';
import { fakeBillingGateway, fakeExportGateway } from '../../../testing/arca-gateways';
import { stripAnsi } from '../../../ui';
import type { CliArcaRuntime } from '../../arca-runtime';
import { runExportNoteFlow } from '../export-note.flow';
import type { InteractiveSession } from '../session';

import { createScript } from './script';

/**
 * TUI-38, lugar 4 (criterio 8): el punto de venta de la factura E de la nota E, al ingresarla a mano en el selector de
 * comprobantes, sale de la lista de WSFEX con todos los
 * puntos, también los bloqueados y los de baja (la factura pudo salir de uno que hoy está de baja), el de la config
 * primero. Se supone que la lista sale del gateway de la E (`getSalesPoints`, el mismo `SalesPoint` que WSFE), que es
 * `chooseOrTypeStep` y que cada fila empieza con el número.
 */

let script = createScript([]);

const getSalesPoints = vi.fn(async () => [
  { blocked: false, emissionType: 'Exportación', number: 2 },
  { blocked: false, emissionType: 'Exportación', number: 4 },
  { blocked: true, emissionType: 'Exportación', number: 8 },
  { blocked: false, closedOn: '20250301', emissionType: 'Exportación', number: 9 },
]);
const gateway = fakeExportGateway({ getSalesPoints });

vi.mock('../prompts', () => ({
  askTextStep: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
  chooseOrTypeStep: (...args: Parameters<typeof script.chooseOrTypeStep>) => script.chooseOrTypeStep(...args),
  chooseStep: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args),
  eraseLastAnswer: () => undefined,
  fitPageSize: () => 12,
}));

vi.mock('../../../services/arca/arca-client.factory', () => ({
  ArcaClientFactory: class {
    public createExportGateway() {
      return gateway;
    }
  },
}));

function createSession(): InteractiveSession {
  return {
    arca: {} as never,
    billingGateway: fakeBillingGateway(),
    historyGateway: { getLastNumber: vi.fn(), getVoucher: vi.fn() },
    runtime: {
      config: arcliConfigSchema.parse({ cuit: '20111111112', puntoVentaPorDefecto: 4 }),
      cuit: 20111111112,
      environment: 'testing',
      pointOfSale: 4,
    } as unknown as CliArcaRuntime,
    salesPoints: createSalesPointsCache({ wsfe: async () => [], wsfex: () => getSalesPoints() }),
    service: {} as never,
  };
}

const POINT_OF_SALE = /^Punto de venta:/;
const PICKER = /^¿Sobre qué factura de exportación E\?/;

const pointOfSaleLists = () => script.chooseOrTypeStep.mock.calls.filter(([message]) => POINT_OF_SALE.test(message));
const labels = (rows: ReadonlyArray<{ readonly label: string }> = []) =>
  rows.map((row) => stripAnsi(row.label).replace(/\s+/g, ' ').trim());
const numbers = (rows: ReadonlyArray<{ readonly label: string }> = []) =>
  labels(rows).map((label) => Number(/^(\d+)/.exec(label)?.[1]));

beforeEach(() => {
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
});

afterEach(() => {
  vi.restoreAllMocks();
  getSalesPoints.mockClear();
});

describe('nota E: el punto de venta de la factura (TUI-38)', () => {
  it('criterio 8: lista de WSFEX con todos, con su estado, y el de la config primero', async () => {
    script = createScript([
      [PICKER, 'Ingresar el número a mano'],
      [POINT_OF_SALE, '9'],
      [/^Número:/, BACK],
      [POINT_OF_SALE, BACK],
      [PICKER, BACK],
    ]);

    await runExportNoteFlow(createSession(), 'credito');

    expect(script.remaining()).toBe(0);

    const [first] = pointOfSaleLists();
    const rows = first?.[1];

    expect(getSalesPoints).toHaveBeenCalled();
    expect(numbers(rows)).toHaveLength(4);
    expect(numbers(rows)[0]).toBe(4);
    expect(labels(rows)[0]).toContain('(el de tu configuración)');
    expect(labels(rows).find((label) => label.startsWith('8'))).toContain('bloqueado');
    expect(labels(rows).find((label) => label.startsWith('9'))).toContain('de baja');
  });

  it('criterio 8: volver desde el número vuelve a la lista con el elegido', async () => {
    script = createScript([
      [PICKER, 'Ingresar el número a mano'],
      [POINT_OF_SALE, '9'],
      [/^Número:/, BACK],
      [POINT_OF_SALE, BACK],
      [PICKER, BACK],
    ]);

    await runExportNoteFlow(createSession(), 'credito');

    const lists = pointOfSaleLists();

    expect(lists).toHaveLength(2);
    expect(String(lists[1]?.[2].previous)).toBe('9');
  });
});
