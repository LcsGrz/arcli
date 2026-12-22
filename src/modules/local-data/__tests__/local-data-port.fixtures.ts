import { join } from 'node:path';

import type {
  AnyLocalDatabaseRef,
  LocalDataBackupView,
  LocalDatabaseDescription,
  LocalDatabaseRef,
  LocalDataPort,
  RestoredLocalBackup,
} from '../local-data-status';

/** Un `LocalDataPort` en memoria: lo que describe y lista cada base, y lo que se le pidió restaurar. */
export interface FakeLocalDataPort extends LocalDataPort {
  readonly calls: {
    readonly describe: Array<{ readonly database: AnyLocalDatabaseRef; readonly since?: string }>;
    readonly restore: Array<{ readonly backup: string; readonly database: LocalDatabaseRef }>;
  };
}

const keyOf = (database: AnyLocalDatabaseRef): string =>
  database.base === 'clientes' ? 'clientes' : `${database.base}-${database.environment}`;

export const FOLDER = join('/', 'Users', 'ana-ficticia', 'arcli', 'datos', '20111111112');

export function backupView(name: string, createdAt: string, kind: LocalDataBackupView['kind'] = 'daily') {
  return { createdAt, kind, path: join(FOLDER, 'copias', name), sizeBytes: 2048 } satisfies LocalDataBackupView;
}

export function fakeLocalDataPort(
  options: {
    readonly backups?: Readonly<Record<string, readonly LocalDataBackupView[]>>;
    readonly descriptions?: Readonly<Record<string, LocalDatabaseDescription>>;
    /** Lo que lanza `describe` de esa base. */
    readonly describeError?: Readonly<Record<string, unknown>>;
    readonly restoreError?: unknown;
    readonly restored?: Partial<RestoredLocalBackup>;
  } = {},
): FakeLocalDataPort {
  const calls: FakeLocalDataPort['calls'] = { describe: [], restore: [] };

  return {
    calls,
    describe(database, since) {
      calls.describe.push({ database, ...(since === undefined ? {} : { since }) });

      const error = options.describeError?.[keyOf(database)];

      if (error !== undefined) {
        return Promise.reject(error);
      }

      return Promise.resolve(options.descriptions?.[keyOf(database)] ?? { exists: false, records: 0, setAside: [] });
    },
    listBackups(database) {
      return Promise.resolve(options.backups?.[keyOf(database)] ?? []);
    },
    restore(database, backup) {
      calls.restore.push({ backup, database });

      if (options.restoreError !== undefined) {
        return Promise.reject(options.restoreError);
      }

      return Promise.resolve({ restoredFrom: backup, ...options.restored });
    },
  };
}
