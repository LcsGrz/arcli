import { readdirSync, truncateSync } from 'node:fs';
import { dirname } from 'node:path';
import { describe, expect, it } from 'vitest';

import { companyClient } from '../../../modules/clients/__tests__/client-store.fixtures';
import { clientsDatabaseSpec } from '../clients-database';
import { openRecoveringDatabase } from '../damaged';
import { openSqliteClientStore } from '../sqlite-client-store';
import { loadSqliteDriver } from '../sqlite-driver';

import { clientsFile, CUIT, makeOld, movableClock, NOW, temporaryDataDirectory, VERSION } from './local-data.fixtures';

/*
 * Reponer una clientes.db dañada sin copias arma una vacía. clientes.db no tiene tabla `eventos` (`eventLog: false`):
 * la base vacía no anota `base-repuesta`. Hoy ningún camino de clientes repone (una dañada da `damaged`), pero el
 * código de reponer es el mismo de las dos bases (revisión de #356).
 */
describe('reponer una clientes.db dañada sin copias (DATOS-1)', () => {
  it('la aparta y arma una vacía, sin anotar el evento que clientes.db no tiene', async () => {
    const dataDirectory = temporaryDataDirectory();

    await openSqliteClientStore({ clock: movableClock(), cuit: CUIT, dataDirectory, version: VERSION }).create(
      companyClient(),
    );

    const file = clientsFile(dataDirectory);

    truncateSync(file, 100);
    makeOld(file);

    const driver = await loadSqliteDriver();
    const spec = clientsDatabaseSpec({ cuit: CUIT, dataDirectory });
    const { connection, recovered } = await openRecoveringDatabase(driver, spec, { now: NOW, version: VERSION });

    try {
      expect(connection.get('SELECT count(*) AS cantidad FROM clientes')?.cantidad).toBe(0);
    } finally {
      connection.close();
    }

    expect(recovered).toMatchObject({ setAside: expect.stringMatching(/clientes\.danada-.*\.db$/) });
    expect(recovered).not.toHaveProperty('restoredFrom');
    expect(readdirSync(dirname(file)).some((name) => name.startsWith('clientes.danada-'))).toBe(true);
  });
});
