import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  configSalesPointOptions,
  salesPointOptions,
  type SalesPointsResult,
} from '../../../modules/interactive/sales-points';
import { validatePointOfSale, validatePositiveInteger } from '../../../modules/interactive/validators';
import type { SalesPoint } from '../../../modules/parameters/parameters';
import { formatSalesPointsFailed, noticePanel, visibleWidth } from '../../../ui';
import { askPointOfSale, type PointOfSaleList, salesPointRows, writeSalesPointsFailed } from '../point-of-sale';

import { createScreens, expectScreens, recordFlow, withoutTerminal } from './screens';
import type { ScriptedAnswer } from './script';

/**
 * Golden de la lista de puntos de venta (TUI-38, criterio 10), con el mecanismo de `screens.golden.test.ts`: al emitir
 * sin punto de venta en la config (solo los habilitados), al buscar una factura a mano (todos, con su estado y el de la
 * config arriba), la de Configuración (WSFE y WSFEX juntas, cada fila con para qué sirve) y sin lista. Sin color; a 72
 * columnas y a 40 en ASCII, ninguna fila se pasa del ancho. Para regenerarlos a propósito, `bun run test <archivo> -u`.
 */

let screens = createScreens([]);

vi.mock('../prompts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../prompts')>()),
  askTextStep: (...args: Parameters<typeof screens.prompts.askTextStep>) => screens.prompts.askTextStep(...args),
  chooseOrTypeStep: (...args: Parameters<typeof screens.prompts.chooseOrTypeStep>) =>
    screens.prompts.chooseOrTypeStep(...args),
  eraseLastAnswer: () => undefined,
  fitPageSize: () => 12,
}));

const WSFE: SalesPoint[] = [
  { blocked: false, emissionType: 'CAE - RECE', number: 2 },
  { blocked: false, emissionType: 'CAE - RECE', number: 3 },
  { blocked: true, emissionType: 'CAE - RECE', number: 5 },
  { blocked: false, closedOn: '20250301', emissionType: 'CAE - RECE', number: 6 },
  { blocked: false, emissionType: 'CAEA - RECE', number: 12 },
];
const WSFEX: SalesPoint[] = [
  // WSFEX no trae el tipo de emisión.
  { blocked: false, number: 4 },
  { blocked: false, number: 12 },
  { blocked: true, number: 8 },
];

const listOf = (result: SalesPointsResult, configured?: number): PointOfSaleList => ({
  configured,
  load: async () => result,
});

type Steps = ReadonlyArray<readonly [RegExp, ScriptedAnswer]>;

async function golden(name: string, steps: Steps, run: () => Promise<unknown>): Promise<void> {
  screens = createScreens(steps);
  await recordFlow(screens, run);
  await expectScreens(screens, name);
}

/** Las cuatro preguntas de la lista, una detrás de otra, como las ve quien usa el asistente. */
const ALL_LISTS: Steps = [
  [/^Punto de venta:/, '3'],
  [/^Punto de venta:/, '6'],
  [/^Punto de venta:/, '8'],
  [/^Punto de venta:/, '3'],
];

async function allLists(): Promise<void> {
  // Lugar 1: al emitir sin punto de venta en la config, solo los habilitados.
  await askPointOfSale(listOf({ ok: true, points: WSFE }), {
    include: 'enabled',
    message: 'Punto de venta:',
    validate: validatePointOfSale,
  });
  // Lugar 3: una factura a mano, todos, con el de la config arriba y marcado.
  await askPointOfSale(listOf({ ok: true, points: WSFE }, 3), {
    defaultValue: 3,
    include: 'all',
    message: 'Punto de venta:',
    validate: validatePositiveInteger('El punto de venta'),
  });
  // Lugar 4: la factura de una nota E ingresada a mano en el selector, de WSFEX, todos.
  await askPointOfSale(listOf({ ok: true, points: WSFEX }, 4), {
    defaultValue: 4,
    include: 'all',
    message: 'Punto de venta:',
    validate: validatePositiveInteger('El punto de venta'),
  });
  // Sin la lista (ARCA no contesto): el aviso amarillo y el texto de siempre.
  await askPointOfSale(listOf({ error: new Error('ECONNRESET'), ok: false }), {
    include: 'enabled',
    message: 'Punto de venta:',
    validate: validatePointOfSale,
  });
  // En Configuración, si falla solo la lista de A, B y C: el aviso antes de la de exportación.
  writeSalesPointsFailed(true);
}

/** La fila más ancha de cada lista, con el cursor (`❯ `) delante. */
function widestRow(columns: number | undefined): number {
  const config = salesPointRows(configSalesPointOptions({ wsfe: WSFE, wsfex: WSFEX }, 3), columns);
  const flow = salesPointRows(salesPointOptions(WSFE, { configured: 3, include: 'all' }), columns);

  return Math.max(...[...config, ...flow].map((row) => visibleWidth(row.label) + 2));
}

let restoreTerminal: () => void;

beforeAll(() => {
  restoreTerminal = withoutTerminal();
});

afterAll(() => {
  restoreTerminal();
});

beforeEach(() => {
  vi.stubEnv('NO_COLOR', '1');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  process.stdout.columns = undefined as never;
});

describe('golden de pantallas: el punto de venta de la lista de ARCA (TUI-38)', () => {
  it('la de Configuración: WSFE y WSFEX juntas, cada fila con para qué sirve y la de la config arriba', () => {
    const rows = salesPointRows(configSalesPointOptions({ wsfe: WSFE, wsfex: WSFEX }, 3), undefined);

    expect(rows.map((row) => row.label)).toEqual([
      '3    CAE - RECE · A, B y C  (el de tu configuración)',
      '2    CAE - RECE · A, B y C',
      '4    Exportación (E)',
      '12   CAEA - RECE · A, B y C · Exportación (E)',
    ]);
  });

  // Una consulta de apoyo que falló y se sigue a mano: el aviso amarillo con qué hacer (design system).
  it('si la lista no se pudo traer, el aviso sale en amarillo, no en una línea gris', () => {
    vi.unstubAllEnvs();
    vi.stubEnv('FORCE_COLOR', '1');

    expect(formatSalesPointsFailed()).toBe(
      noticePanel('No se pudo traer la lista de ARCA: escribí el número.', 'warning'),
    );
    expect(formatSalesPointsFailed(true)).toBe(
      noticePanel(
        'No se pudo traer de ARCA la lista de A, B y C: van los de exportación, o escribí el número.',
        'warning',
      ),
    );
  });

  it('a 72 columnas', async () => {
    process.stdout.columns = 72;

    await golden('punto-de-venta/72-columnas', ALL_LISTS, allLists);

    expect(widestRow(72)).toBeLessThanOrEqual(72);
  });

  it('a 40 columnas, sin color y en ASCII: ninguna fila pasa de 40 ni tiene otros símbolos', async () => {
    vi.stubEnv('ARCLI_ASCII', '1');
    process.stdout.columns = 40;

    await golden('punto-de-venta/40-columnas-ascii', ALL_LISTS, allLists);

    expect(widestRow(40)).toBeLessThanOrEqual(40);

    // El aviso de que falló la lista se achica con la terminal: ninguna línea pasa de 40.
    const failed = formatSalesPointsFailed(true).split('\n');

    expect(failed.length).toBeGreaterThan(1);
    expect(failed.every((line) => visibleWidth(line) <= 40)).toBe(true);

    const labels = salesPointRows(configSalesPointOptions({ wsfe: WSFE, wsfex: WSFEX }, 3), 40).map((row) => row.label);

    // eslint-disable-next-line no-control-regex
    expect(labels.join('\n').match(/[^\u0000-\u007F¿¡áéíóúüñÁÉÍÓÚÜÑ]/g)).toBeNull();
  });
});
