import { setTimeout as pause } from 'node:timers/promises';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { ArcaLedger } from '../../../testing/arca-ledger';
import { START_TIME_VARIABLE } from '../../../testing/arca-preload';
import { type PendingRow, readPendingRows } from '../../../testing/pending-database';

import { arca, arcli, FC, FE, location, startArcli, useArcliProcesses } from './arcli-process.fixture';

/**
 * Los que se repiten todos los meses, con el `arcli` compilado y `kill -9` en cada momento: nunca dos filas del mismo mes,
 * ni una serie sin el que sigue. Los demás casos, en programadas.mensual.test.ts.
 */
useArcliProcesses();
afterEach(() => vi.unstubAllEnvs());

const NUMBER_QUERIES = ['FECompUltimoAutorizado', 'FEXGetLast_CMP'];
const EMISSIONS = ['FECAESolicitar', 'FEXAuthorize'];

/** Los fines de mes que siguen a hoy: el resultado no depende de cuándo corren los tests. */
const lastDay = (monthsLater: number) => {
  const now = new Date();

  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + monthsLater + 1, 0)).toISOString().slice(0, 10);
};
const MONTHS = [1, 2, 3, 4].map(lastDay);
let today = '';
const goTo = (day: string) => {
  today = day;
  vi.stubEnv(START_TIME_VARIABLE, `${day}T12:00:00-03:00`);
};

let ledger: ArcaLedger;

/** El mes de cada fila ya vista: las que salieron hace 30 días se vacían, y de esas quedan el id y el CAE. */
const monthById = new Map<string, string>();

const rowsByMonth = () => {
  const months = new Map<string, PendingRow[]>();

  for (const row of readPendingRows(location())) {
    const para = row.contexto?.programada?.para ?? monthById.get(row.id)!;

    monthById.set(row.id, para);
    months.set(para, [...(months.get(para) ?? []), row]);
  }

  return months;
};

/** Los meses van seguidos, uno por fila, y el último es el único que sigue programado. */
function expectWholeSeries(): void {
  const byMonth = rowsByMonth();
  const states = [...byMonth.values()].map((rows) => rows.map(({ estado }) => estado));

  expect(states.map((rows) => rows.length)).toEqual(states.map(() => 1));
  expect([...byMonth.keys()]).toEqual([...byMonth.keys()].toSorted());
  expect(states.flat().map((estado) => estado === 'programado')).toEqual(
    states.map((_, index) => index === states.length - 1),
  );
}

beforeEach(async () => {
  ledger = arca().useLedger(() => today.replaceAll('-', ''));
  goTo(new Date().toISOString().slice(0, 10));
});

async function programMonthly(args: readonly string[]): Promise<void> {
  const [year, month, day] = MONTHS[0]!.split('-');
  const result = await arcli(
    ...[...args, '--programar', `${day}/${month}/${year}`, '--repetir', 'mensual', '--emitir', '--testing', '--json'],
  );

  expect(result.code, result.stderr).toBe(0);
}

/** Corre y lo mata `delay` ms después de que ARCA recibe una de `operations`. */
async function killOn(operations: readonly string[], delay: number): Promise<void> {
  const { child, closed } = startArcli('programadas', 'correr');
  let killed: Promise<void> | undefined;

  arca().respond((operation) => {
    if (operations.includes(operation)) {
      killed ??= pause(delay).then(() => void child.kill('SIGKILL'));
    }

    return undefined;
  });
  await closed;
  await killed;
  arca().respond(() => undefined);
}

it.each([
  { args: FC, name: 'fc' },
  { args: FE, name: 'fe' },
])(
  '$name: con kill -9 antes, durante y después de soltarlo, un comprobante por mes y la serie entera',
  async ({ args }) => {
    await programMonthly(args);

    // Al pedir el número (todavía programado), al soltarlo y guardarlo, y ya mandado.
    const cuts = [
      [NUMBER_QUERIES, 0],
      [NUMBER_QUERIES, 15],
      [EMISSIONS, 0],
      [EMISSIONS, 15],
    ] as const;

    for (const [index, [operations, delay]] of cuts.entries()) {
      goTo(MONTHS[index]!);
      await killOn(operations, delay);
      expectWholeSeries();

      // La tarea vuelve a correr en una hora, y dos a la vez.
      await Promise.all([arcli('programadas', 'correr'), arcli('programadas', 'correr')]);
      expectWholeSeries();
      expect([...rowsByMonth().keys()]).toHaveLength(index + 2);
      expect(ledger.authorizations.length).toBeLessThanOrEqual(index + 1);
    }
  },
);

it('matándolo en cualquier momento, y corriendo de nuevo, nunca falta el que sigue ni sale dos veces', async () => {
  await programMonthly(FC);
  goTo(MONTHS[0]!);

  for (let delay = 0; delay < 40 && rowsByMonth().size === 1; delay += 4) {
    await killOn(NUMBER_QUERIES, delay);
    expectWholeSeries();
  }

  await arcli('programadas', 'correr');
  expectWholeSeries();
  expect(rowsByMonth().size).toBe(2);
  expect(ledger.authorizations.length).toBeLessThanOrEqual(1);
});
