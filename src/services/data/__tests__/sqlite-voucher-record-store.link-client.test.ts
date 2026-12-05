import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

import { openStore, temporaryDataDirectory, voucherRecord, vouchersFile } from './local-data.fixtures';

/**
 * `linkClient` (CLIENTES-1 PR 5): el asistente guarda el receptor como cliente después del PDF, cuando el comprobante
 * ya está guardado, y lo vincula a posteriori por su CAE. Uno ya vinculado no se pisa; sin base no la crea.
 */

const CLIENT_ID = '6f1c1d6e-6d0b-4c4f-9a57-1d3c4b5a6e7f';
const OTHER_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const RECORD = voucherRecord({ cae: '76200000000001', numero: 1 });

/** Los eventos de un CAE, del más viejo al más nuevo. */
function eventsOf(dataDirectory: string, cae: string): Array<{ readonly datos: string; readonly tipo: string }> {
  const database = new DatabaseSync(vouchersFile(dataDirectory), { readOnly: true });

  try {
    return database.prepare('SELECT tipo, datos FROM eventos WHERE cae = ? ORDER BY id').all(cae) as never;
  } finally {
    database.close();
  }
}

describe('linkClient (CLIENTES-1 PR 5)', () => {
  it('vincula el comprobante guardado con el cliente y deja el evento completado', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);

    await store.save(RECORD);

    expect(await store.linkClient(RECORD.cae, CLIENT_ID)).toEqual({ linked: true });
    expect(await store.findByCae(RECORD.cae)).toMatchObject({ clienteId: CLIENT_ID });
    expect(eventsOf(dataDirectory, RECORD.cae)).toEqual([
      { datos: '{"campos":["cliente_id"],"fuente":"emitido"}', tipo: 'completado' },
    ]);
  });

  it('un id vacío o un CAE que no es de dígitos: el error de entrada del adaptador, antes de abrir la base', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);

    await expect(store.linkClient(RECORD.cae, '  ')).rejects.toMatchObject({ code: 'INPUT_VALIDATION_ERROR' });
    await expect(store.linkClient('abc', CLIENT_ID)).rejects.toMatchObject({ code: 'INPUT_VALIDATION_ERROR' });
    expect(existsSync(vouchersFile(dataDirectory))).toBe(false);
  });

  it('uno ya vinculado no se pisa', async () => {
    const store = openStore(temporaryDataDirectory());

    await store.save({ ...RECORD, clienteId: CLIENT_ID });

    expect(await store.linkClient(RECORD.cae, OTHER_ID)).toEqual({ linked: false });
    expect(await store.findByCae(RECORD.cae)).toMatchObject({ clienteId: CLIENT_ID });
  });

  it('un CAE que no está: linked false; sin base, no la crea', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);

    expect(await store.linkClient(RECORD.cae, CLIENT_ID)).toEqual({ linked: false });
    expect(existsSync(vouchersFile(dataDirectory))).toBe(false);

    await store.save(RECORD);

    expect(await store.linkClient('76200000000099', CLIENT_ID)).toEqual({ linked: false });
  });
});
