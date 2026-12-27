import { existsSync, readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';

import { LAST_NUMBER } from '../../../testing/arca-ledger';

import { arca, arcli, errorOf, FC, FE, file, useArcliProcesses } from './arcli-process.fixture';

/**
 * Los programados que salen solos, con el `arcli` compilado y el ARCA falso: lo que corre la tarea, sin instalar ninguna.
 * Los casos, en programadas.tarea.test.ts.
 */
useArcliProcesses();
afterEach(() => vi.unstubAllEnvs());

const log = () =>
  existsSync(file('programadas/registro.log')) ? readFileSync(file('programadas/registro.log'), 'utf8') : '';

it('la tarea emite el de hoy una sola vez, aunque corran dos a la vez, y lo anota', async () => {
  const ledger = arca().useLedger();
  const { code, stderr } = await arcli(...FC, '--programar', 'hoy', '--emitir', '--testing', '--json');

  expect(code, stderr).toBe(0);
  expect(ledger.authorizations).toEqual([]);

  vi.stubEnv('ARCLI_TAREA', '1');
  await Promise.all([arcli('programadas', 'correr'), arcli('programadas', 'correr')]);

  expect((await arcli('programadas', 'correr')).code).toBe(0);
  expect(ledger.authorizations).toMatchObject([{ number: LAST_NUMBER + 1, type: 11 }]);
  expect(log().match(/Se emitió Factura C/g)).toHaveLength(1);
});

it('sin ninguno para hoy, la tarea no le pide nada a ARCA', async () => {
  await arcli(...FE, '--programar', '+1', '--emitir', '--testing', '--json');

  const before = arca().requests.length;

  vi.stubEnv('ARCLI_TAREA', '1');
  expect((await arcli('programadas', 'correr')).code).toBe(0);
  expect(arca().requests).toHaveLength(before);
  expect(log()).toBe('');
});

it('desde un test no se instala la tarea, ni con --confirmar', async () => {
  const { code, stderr, stdout } = await arcli('programadas', 'activar', '--confirmar', '--json');

  expect([code, stdout]).toEqual([1, '']);
  expect(errorOf(stderr).codigo).toBe('SCHEDULED_TASK_ERROR');
  // El HOME de estos procesos es su carpeta.
  expect(['Library', '.config'].filter((name) => existsSync(file(name)))).toEqual([]);
  expect(JSON.parse((await arcli('programadas', '--json')).stdout)).toMatchObject({ salenSolas: false });
});
