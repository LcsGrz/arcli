import { describe, expect, it } from 'vitest';

import * as backups from '../backups';
import * as descriptions from '../database-description';
import * as data from '../index';
import * as clients from '../sqlite-client-store';
import * as vouchers from '../sqlite-voucher-record-store';

/**
 * ARQ-33: el index es la única puerta de entrada a la base desde afuera (ESLint lo hace cumplir). Lo que sale de acá
 * es lo que el resto del CLI puede usar: sumar algo es decidir que deja de ser interno.
 */
describe('src/services/data/index (ARQ-33)', () => {
  // LIBRO-1 suma describeVoucherDatabase a propósito: lo que DATOS-1 muestra de la base (diseño 3.1).
  // DATOS-1 suma listClientBackups, restoreClientBackup y describeClientDatabase a propósito: las copias y el estado
  // de clientes.db, simétricos a los de comprobantes.db (diseño de LIBRO-1 PR 4).
  // CLIENTES-1 suma openSqliteClientStore a propósito: el store de clientes.db (diseño, PR 1). Absorbe a
  // ensureClientsDatabase, que se va: crear la base es la primera escritura del store.
  // La cola de pendientes suma openSqlitePendingStore y describePendingDatabase a propósito: el store de pendientes.db
  // y lo que `arcli datos` muestra de ella. No tiene copias.
  // Los recibidos suman las suyas a propósito: el store de recibidos.db, su estado y sus copias.
  // config.json y monotributo.json suman takeFileTurn a propósito: el turno de las bases, para cambiarlos de a uno.
  // `emisores agregar --copiar-de` suma copyClientsAndItems a propósito: es entre las bases de dos CUIT.
  it('expone solo abrir las bases, describirlas, las copias y el turno de un archivo, sin el driver ni lo de abrir, migrar o reponer', () => {
    expect(Object.keys(data).sort()).toEqual([
      'copyClientsAndItems',
      'describeClientDatabase',
      'describePendingDatabase',
      'describeReceivedDatabase',
      'describeVoucherDatabase',
      'listClientBackups',
      'listReceivedBackups',
      'listVoucherBackups',
      'openSqliteClientStore',
      'openSqliteItemStore',
      'openSqlitePendingStore',
      'openSqliteReceivedStore',
      'openSqliteVoucherRecordStore',
      'restoreClientBackup',
      'restoreReceivedBackup',
      'restoreVoucherBackup',
      'takeFileTurn',
      'withoutOpenPendings',
    ]);
  });

  it('reexporta las mismas funciones, sin envolverlas', () => {
    expect(data.openSqliteVoucherRecordStore).toBe(vouchers.openSqliteVoucherRecordStore);
    expect(data.listVoucherBackups).toBe(backups.listVoucherBackups);
    expect(data.restoreVoucherBackup).toBe(backups.restoreVoucherBackup);
    expect(data.openSqliteClientStore).toBe(clients.openSqliteClientStore);
    expect(data.listClientBackups).toBe(backups.listClientBackups);
    expect(data.restoreClientBackup).toBe(backups.restoreClientBackup);
    expect(data.describeVoucherDatabase).toBe(descriptions.describeVoucherDatabase);
    expect(data.describeClientDatabase).toBe(descriptions.describeClientDatabase);
    expect(data.describePendingDatabase).toBe(descriptions.describePendingDatabase);
  });
});
