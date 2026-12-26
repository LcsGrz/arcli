import { afterEach, beforeEach, expect, it } from 'vitest';

import { setDebugOutput } from '../../../lib/debug/debug-log';
import { LocalDataError } from '../../../modules/local-data/local-data-error';
import { withWriteRetry } from '../write-retry';

import {
  cutFile,
  inspect,
  makeOld,
  openStore,
  SCHEMA_V1,
  temporaryDataDirectory,
  voucherRecord,
  vouchersFile,
} from './local-data.fixtures';

/** Lo que cuenta `--debug` de las bases: qué les pasó, nunca su ruta, que lleva el CUIT. */
let lines: string[] = [];
const steps = () => lines.map((line) => line.replace(/^\[debug\] \+\d+ms /, '').replace(/ ms=\d+/, ''));

beforeEach(() => {
  lines = [];
  setDebugOutput((line) => lines.push(line));
});
afterEach(() => setDebugOutput(undefined));

it('crearla, migrarla y reponerla', async () => {
  const dataDirectory = temporaryDataDirectory();
  const store = openStore(dataDirectory);

  await store.save(voucherRecord());
  expect(steps()).toEqual(['datos base=comprobantes accion=creada', 'datos base=comprobantes accion=abierta']);

  inspect(vouchersFile(dataDirectory), (database) =>
    database.exec(`DELETE FROM migraciones WHERE esquema > ${SCHEMA_V1}; PRAGMA user_version = ${SCHEMA_V1}`),
  );
  lines = [];
  await store.save(voucherRecord());
  expect(steps()).toEqual([
    expect.stringMatching(new RegExp(`^datos base=comprobantes accion=migrada desde=${SCHEMA_V1} hasta=\\d+$`)),
    'datos base=comprobantes accion=abierta',
  ]);

  cutFile(vouchersFile(dataDirectory), () => 100);
  makeOld(vouchersFile(dataDirectory));
  lines = [];
  await store.save(voucherRecord());
  expect(steps()).toContain('datos base=comprobantes accion=repuesta');
  expect(lines.join('\n')).not.toMatch(/\d{11}|\.db/);
});

it('tomada por otro: cada reintento, con su motivo', async () => {
  let attempts = 0;

  await withWriteRetry(
    () => {
      attempts += 1;

      if (attempts < 3) {
        throw new LocalDataError('locked', 'tomada');
      }
    },
    { pause: () => Promise.resolve() },
  );

  expect(steps()).toEqual(Array(2).fill('datos accion=reintento clase=LocalDataError motivo=locked'));
});
