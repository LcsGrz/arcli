import { describe, expect, it } from 'vitest';

import * as backups from '../backups';
import * as clients from '../clients-database';
import * as data from '../index';
import * as vouchers from '../sqlite-voucher-record-store';

/**
 * ARQ-33: el index es la única puerta de entrada a la base desde afuera (ESLint lo hace cumplir). Lo que sale de acá
 * es lo que el resto del CLI puede usar: sumar algo es decidir que deja de ser interno.
 */
describe('src/services/data/index (ARQ-33)', () => {
  it('expone solo abrir las bases y las copias, sin el driver ni lo de abrir, migrar o reponer', () => {
    expect(Object.keys(data).sort()).toEqual([
      'ensureClientsDatabase',
      'listVoucherBackups',
      'openSqliteVoucherRecordStore',
      'restoreVoucherBackup',
    ]);
  });

  it('reexporta las mismas funciones, sin envolverlas', () => {
    expect(data.openSqliteVoucherRecordStore).toBe(vouchers.openSqliteVoucherRecordStore);
    expect(data.listVoucherBackups).toBe(backups.listVoucherBackups);
    expect(data.restoreVoucherBackup).toBe(backups.restoreVoucherBackup);
    expect(data.ensureClientsDatabase).toBe(clients.ensureClientsDatabase);
  });
});
