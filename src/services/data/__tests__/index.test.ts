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
  // LIBRO-1 suma describeVoucherDatabase a propósito: lo que DATOS-1 muestra de la base (diseño 3.1).
  // CLIENTES-1 suma openSqliteClientStore a propósito: el store de clientes.db (diseño, PR 1).
  // Tests primero (CLIENTES-1 PR 1): pasa a it() al implementarlo.
  it.fails(
    'expone solo abrir las bases, describirlas y las copias, sin el driver ni lo de abrir, migrar o reponer',
    () => {
      expect(Object.keys(data).sort()).toEqual([
        'describeVoucherDatabase',
        'ensureClientsDatabase',
        'listVoucherBackups',
        'openSqliteClientStore',
        'openSqliteVoucherRecordStore',
        'restoreVoucherBackup',
      ]);
    },
  );

  it('reexporta las mismas funciones, sin envolverlas', () => {
    expect(data.openSqliteVoucherRecordStore).toBe(vouchers.openSqliteVoucherRecordStore);
    expect(data.listVoucherBackups).toBe(backups.listVoucherBackups);
    expect(data.restoreVoucherBackup).toBe(backups.restoreVoucherBackup);
    expect(data.ensureClientsDatabase).toBe(clients.ensureClientsDatabase);
  });
});
