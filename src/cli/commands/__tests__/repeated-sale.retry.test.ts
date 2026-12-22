import { describe, expect, it, vi } from 'vitest';

import { rowOf, run } from './pendientes.fixture';
import { FC, FE, inTerminal } from './pending-unsent.fixture';
import {
  authorizedNumbers,
  cutSale,
  emit,
  FAMILIES,
  NEXT,
  takeNumber,
  useRepeatedSales,
} from './repeated-sale.fixture';

/**
 * Una venta quedó sin confirmar, ARCA no la había recibido, y la persona la cargó de nuevo y salió. Después corre
 * `arcli pendientes reintentar`: la vieja no puede salir como otra venta sin que ella lo decida. Cada test cuenta lo que
 * autorizó ARCA. El motor, en pending-retry.repeated.test.ts.
 */
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));
vi.mock('../../interactive/list-select', async (original) => ({
  ...(await original<typeof import('../../interactive/list-select')>()),
  listSelect: vi.fn(),
}));

useRepeatedSales();

const SERVICES = [
  ['fc', FC],
  ['fe', FE],
] as const;
const retry = (...args: readonly string[]) => run('pendientes', 'reintentar', ...args);

/** Lo que dice el `--json` de cada uno. */
const outcomes = ({ stdout }: { readonly stdout: string }) =>
  (
    JSON.parse(stdout) as {
      readonly resultados: ReadonlyArray<{ readonly motivo: string; readonly resultado: string }>;
    }
  ).resultados.map(({ motivo, resultado }) => `${resultado}: ${motivo}`);

/** La cortada, que no llegó, y la repetida, que ocupó su número. */
async function repeatedWithFreeNumber(args: readonly string[]) {
  const pending = await cutSale(args, { arrives: false });
  const { code, stderr } = await emit(args);

  expect(code, stderr).toBe(0);
  expect(authorizedNumbers(), 'la repetida ocupa el número de la cortada').toEqual([NEXT]);

  return pending;
}

describe('la repetida ocupó el número de la cortada', () => {
  it.each(FAMILIES)('$name: reintentar, con y sin su id, no emite otra', async ({ args, keepAssociated }) => {
    keepAssociated();

    const { id } = await repeatedWithFreeNumber(args);

    expect(outcomes(await retry('--emitir', '--json'))).toEqual(['sin-emitir: dudoso']);
    // Ya en duda: sin su id no se mira, y con su id tampoco se manda.
    expect(outcomes(await retry('--emitir', '--json'))).toEqual([]);
    expect(outcomes(await retry(id, '--emitir', '--json'))).toEqual(['sin-emitir: dudoso']);

    expect(authorizedNumbers()).toEqual([NEXT]);
    expect(rowOf(id)).toMatchObject({ cae: null, estado: 'a-revisar', motivo: 'dudoso', numero: NEXT });
  });

  it.each(SERVICES)('%s: en una terminal tampoco pregunta si se emite', async (_name, args) => {
    const { id } = await repeatedWithFreeNumber(args);
    const asked = inTerminal();

    await retry();
    await retry(id);

    expect(asked).toEqual([]);
    expect(authorizedNumbers()).toEqual([NEXT]);
  });

  it.each(SERVICES)('%s: sale recién con --es-otra-venta', async (_name, args) => {
    const { id } = await repeatedWithFreeNumber(args);

    await retry('--emitir', '--json');

    const { code, stderr } = await retry(id, '--es-otra-venta', '--emitir', '--json');

    expect(code, stderr).toBe(0);
    expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1]);
  });
});

describe('el número de la cortada lo ocupó otra venta, y la repetida salió con el que sigue', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(SERVICES)('%s: reintentar no emite la misma venta otra vez', async (_name, args) => {
    takeNumber(await cutSale(args, { arrives: false }), { Imp_total: 99_999, ImpTotal: 99_999 });
    expect((await emit(args)).code).toBe(0);
    expect(authorizedNumbers(), 'la repetida').toEqual([NEXT + 1]);

    await retry('--emitir', '--json');

    expect(authorizedNumbers(), 'después de reintentar').toEqual([NEXT + 1]);
  });
});
