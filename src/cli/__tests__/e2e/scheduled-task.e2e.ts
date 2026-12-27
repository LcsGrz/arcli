import { existsSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { arcaDateToIsoDate, formatDateAsArcaDate } from '../../../lib/dates/arca-date';
import { LAST_NUMBER } from '../../../testing/arca-ledger';
import { START_TIME_VARIABLE } from '../../../testing/arca-preload';

import { arca, arcli, FC, FE, file, useArcliProcesses } from './arcli-process.fixture';

/**
 * Los programados que salen solos, con el `arcli` compilado y el ARCA falso: lo que corre la tarea, sin instalar ninguna.
 * Los casos, en programadas.tarea.test.ts.
 */
useArcliProcesses();
afterEach(() => vi.unstubAllEnvs());

/** Hoy en Argentina, y a qué hora arranca cada proceso: el resultado no depende de cuándo corren los tests. */
const TODAY = arcaDateToIsoDate(formatDateAsArcaDate(new Date()));
const startAt = (time: string) => vi.stubEnv(START_TIME_VARIABLE, `${TODAY}T${time}:00-03:00`);
const runTask = async () => {
  vi.stubEnv('ARCLI_TAREA', '1');

  return arcli('programadas', 'correr');
};

beforeEach(() => startAt('12:00'));

const log = () =>
  existsSync(file('programadas/registro.log')) ? readFileSync(file('programadas/registro.log'), 'utf8') : '';

it('la tarea no emite antes de las 8, y después emite el de hoy una sola vez, aunque corran dos a la vez, y lo anota', async () => {
  const ledger = arca().useLedger();
  const { code, stderr } = await arcli(...FC, '--programar', 'hoy', '--emitir', '--testing', '--json');

  expect(code, stderr).toBe(0);
  expect(ledger.authorizations).toEqual([]);

  startAt('07:58');
  expect((await runTask()).code).toBe(0);
  expect(ledger.authorizations).toEqual([]);

  startAt('08:00');
  await Promise.all([runTask(), runTask()]);

  expect((await runTask()).code).toBe(0);
  expect(ledger.authorizations).toMatchObject([{ number: LAST_NUMBER + 1, type: 11 }]);
  // La que llega segunda la puede encontrar ya emitida, y también la anota: es el mismo número.
  expect(new Set(log().match(/Se emitió Factura C \S+/g))).toHaveLength(1);
});

it('sin ninguno para hoy, la tarea no le pide nada a ARCA', async () => {
  await arcli(...FE, '--programar', '+1', '--emitir', '--testing', '--json');

  const before = arca().requests.length;

  expect((await runTask()).code).toBe(0);
  expect(arca().requests).toHaveLength(before);
  expect(log()).toBe('');
});

it('desde un test no se instala la tarea, ni con --confirmar', async () => {
  const { code, stderr, stdout } = await arcli('programadas', 'activar', '--confirmar', '--json');

  expect([code, stdout]).toEqual([1, '']);
  // En Linux corta antes de empezar, al preguntar si está systemd: el código del error es otro.
  expect(stderr).toMatch(/Los tests no tocan el sistema/);
  // El HOME de estos procesos es su carpeta.
  expect(['Library', '.config'].filter((name) => existsSync(file(name)))).toEqual([]);
  expect(JSON.parse((await arcli('programadas', '--json')).stdout)).toMatchObject({ salenSolas: false });
});
