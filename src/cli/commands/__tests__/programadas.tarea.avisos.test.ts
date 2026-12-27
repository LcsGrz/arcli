import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

import { LocalDataError } from '../../../modules/local-data/local-data-error';
import type { SqliteVoucherRecordStoreOptions } from '../../../services/data';
import { notify } from '../../../services/process/notifier';

import { location, run } from './pendientes.fixture';
import { authorized, FC, NEXT, useRetryCommand } from './pendientes.reintentar.fixture';
import { addOtherIssuer, on, OTHER_CUIT, programada } from './programadas.fixture';

/** Lo que la tarea avisa de uno que se emitió y no se pudo guardar: nadie ve la salida del comando. */
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));
vi.mock('../../../services/process/installed-arcli', () => ({ installedArcli: () => ({}) }));
vi.mock('../../../services/process/notifier', () => ({ notify: vi.fn() }));
vi.mock('../../../services/arca/connection', () => ({ waitForConnection: () => Promise.resolve(true) }));
vi.mock('../../../services/data', async (original) => {
  const actual = await original<typeof import('../../../services/data')>();

  return {
    ...actual,
    openSqliteVoucherRecordStore: (options: SqliteVoucherRecordStoreOptions) => ({
      ...actual.openSqliteVoucherRecordStore(options),
      save: () => Promise.reject(new LocalDataError('disk-full', 'base falsa')),
    }),
  };
});

useRetryCommand();

it('la notificación y el registro dicen que está emitido y no se guardó, con el comando de su CUIT', async () => {
  await addOtherIssuer();
  await programada(FC, undefined, '--emisor', 'estudio');
  on(20);
  vi.stubEnv('ARCLI_TAREA', '1');
  await run('programadas', 'correr');
  vi.stubEnv('ARCLI_TAREA', undefined);

  expect(authorized()).toEqual([NEXT]);

  const [, notification = ''] = vi.mocked(notify).mock.calls[0] ?? [];
  const path = join(location().dataDirectory, 'programadas', 'registro.log');
  const log = existsSync(path) ? readFileSync(path, 'utf8') : '';
  const says = /está emitido \(CAE \d+\), pero no se pudo guardar en esta computadora: no hay lugar en el disco/;

  expect(notification).toMatch(says);
  expect(notification).toContain('Se emitió Factura C');
  expect(log).toMatch(says);
  expect(log).toContain(`arcli consultar --emisor ${OTHER_CUIT} fc`);
});
