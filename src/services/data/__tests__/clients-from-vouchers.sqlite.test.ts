import { describe, expect, it } from 'vitest';

import {
  addClientsFromVouchers,
  clientDataFromReceiver,
  findClientCandidates,
} from '../../../modules/clients/client-from-vouchers';
import type { ClientPadronOptions } from '../../../modules/clients/client-padron';
import { openSqliteClientStore } from '../index';

import { CUIT, movableClock, openStore, temporaryDataDirectory, VERSION, voucherRecord } from './local-data.fixtures';

/*
 * "Agregar desde tus comprobantes" con las dos bases de verdad: comprobantes.db agrupa a "Société Générale" y
 * "SOCIÉTÉ GÉNÉRALE" por separado (`lower` de SQLite es solo ASCII), y la regla de ARCLI (`findSameForeignClient`) los
 * junta al ofrecerlos y al guardarlos.
 */

const NO_PADRON: ClientPadronOptions = {
  clock: movableClock(),
  enabled: false,
  environment: 'produccion',
  gateway: () => {
    throw new Error('No se consulta el padrón.');
  },
};

const exported = (cae: string, fecha: string, receptorNombre: string) =>
  voucherRecord({
    cae,
    fecha,
    numero: Number(cae.slice(-2)),
    receptorNombre,
    receptorPais: 203,
    servicio: 'wsfex',
    tipo: 19,
  });

describe('clientes desde comprobantes, con SQLite', () => {
  it('"Société Générale" y "SOCIÉTÉ GÉNÉRALE": un solo candidato y, elegidos los dos, un solo cliente', async () => {
    const directory = temporaryDataDirectory();
    const vouchers = openStore(directory);
    const clients = openSqliteClientStore({
      clock: movableClock(),
      cuit: CUIT,
      dataDirectory: directory,
      version: VERSION,
    });

    await vouchers.saveAll([
      exported('76600000000001', '2026-11-01', 'Société Générale'),
      exported('76600000000002', '2026-11-02', 'SOCIÉTÉ GÉNÉRALE'),
    ]);

    const receivers = await vouchers.listReceivers();

    // La base los ve como dos.
    expect(receivers).toHaveLength(2);

    const found = await findClientCandidates({ clients, vouchers });

    expect(found).toMatchObject({ candidates: [{ cantidad: 2 }], kind: 'found' });

    // Los dos elegidos, como los agruparía la base: uno solo queda guardado.
    const both = receivers.map(({ cantidad, ultimo }) => ({ cantidad, data: clientDataFromReceiver(ultimo)!, ultimo }));
    const { results } = await addClientsFromVouchers(clients, both, { padron: NO_PADRON });

    expect(results.map(({ kind }) => kind)).toEqual(['created', 'already-saved']);
    expect(await clients.list()).toHaveLength(1);
  });
});
