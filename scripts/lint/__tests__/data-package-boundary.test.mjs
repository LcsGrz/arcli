import { describe, expect, it } from 'vitest';

import { restrictedImports } from './restricted-imports.mjs';

/**
 * ARQ-33: la base es un paquete. Desde afuera de src/services/data solo se importa su index; sus archivos internos,
 * no. Se mira la config que ESLint calcula para cada archivo y se corren solo sus `no-restricted-imports`, sin lint
 * tipado, sobre un import de ejemplo.
 */

describe('la base como paquete (ARQ-33)', () => {
  it.each([
    [
      'src/cli/commands/billing.command.shared.ts',
      "import { loadSqliteDriver } from '../../services/data/sqlite-driver';",
    ],
    ['src/cli/interactive/session.ts', "import { withWriteRetry } from '../../services/data/write-retry';"],
    ['src/cli/__tests__/tildes.test.ts', "import { migrate } from '../../services/data/migrations';"],
    [
      'src/modules/vouchers/__tests__/voucher-number.test.ts',
      "import { migrate } from '../../../services/data/migrations';",
    ],
    ['src/services/files/conf-config-store.ts', "import { loadSqliteDriver } from '../data/sqlite-driver';"],
    ['src/services/arca/arca-client.factory.ts', "import type { DatabaseSpec } from '../data/database-file';"],
    [
      'src/services/files/conf-config-store.ts',
      "export { openSqliteVoucherRecordStore } from '../data/sqlite-voucher-record-store';",
    ],
  ])('%s no importa un archivo interno: %s', async (file, code) => {
    expect(await restrictedImports(file, code)).toEqual([expect.stringContaining('ARQ-33')]);
  });

  it.each([
    [
      'src/cli/commands/billing.command.shared.ts',
      "import { openSqliteVoucherRecordStore } from '../../services/data';",
    ],
    ['src/cli/__tests__/tildes.test.ts', "import { listVoucherBackups } from '../../services/data/index';"],
    ['src/services/files/conf-config-store.ts', "import { ensureClientsDatabase } from '../data';"],
    ['src/services/arca/arca-client.factory.ts', "import type { LocalDataBackup } from '../data/index';"],
  ])('%s puede importar el index: %s', async (file, code) => {
    expect(await restrictedImports(file, code)).toEqual([]);
  });

  it.each([
    ['src/services/data/backups.ts', "import { loadSqliteDriver } from './sqlite-driver';"],
    ['src/services/data/__tests__/backups.test.ts', "import { migrate } from '../migrations';"],
  ])('adentro, %s importa sus archivos', async (file, code) => {
    expect(await restrictedImports(file, code)).toEqual([]);
  });
});
