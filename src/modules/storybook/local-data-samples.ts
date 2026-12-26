import { join } from 'node:path';

import {
  formatLocalDataBackupsAsText,
  formatLocalRestoreAsText,
  formatLocalRestorePlanAsText,
} from '../local-data/local-data-backups.presenter';
import type { LocalDataBackupView } from '../local-data/local-data-status';
import { formatLocalDataStatusAsText } from '../local-data/local-data-status.presenter';

/*
 * DATOS-1 en el storybook (escena Datos): `arcli datos` con una base de cada tipo (con datos, sin crear, con una
 * apartada y una que no se puede leer), `datos copias` de comprobantes (agrupadas), de clientes (en tabla) y sin
 * copias, y lo que muestra `datos restaurar` antes y después. Datos de ejemplo, sin tocar el disco. Los nombres de las
 * copias son como los reales: `<base>-AAAA-MM-DD-HHMMSS.db`.
 */

const FOLDER = join('/', 'Users', 'demo', 'Library', 'Preferences', 'arcli', 'datos', '20123456789');
const PRODUCTION = join(FOLDER, 'produccion');

const backup = (
  folder: string,
  name: string,
  createdAt: string,
  sizeBytes: number,
  kind: LocalDataBackupView['kind'],
) => ({ createdAt, kind, path: join(folder, 'copias', name), sizeBytes }) satisfies LocalDataBackupView;

const DAILY = backup(PRODUCTION, 'comprobantes-2026-12-01-091400.db', '2026-12-01T12:14:00.000Z', 1_153_434, 'daily');
const PREVIOUS_DAILY = backup(
  PRODUCTION,
  'comprobantes-2026-11-30-180500.db',
  '2026-11-30T21:05:00.000Z',
  1_120_000,
  'daily',
);
const MIGRATION = backup(
  PRODUCTION,
  'comprobantes-2026-11-28-180200-antes-de-1001.db',
  '2026-11-28T21:02:00.000Z',
  1_098_000,
  'migration',
);
const CLIENTS = backup(FOLDER, 'clientes-2026-11-30-180200.db', '2026-11-30T21:02:00.000Z', 53_248, 'daily');
const PREVIOUS_CLIENTS = backup(FOLDER, 'clientes-2026-11-27-101500.db', '2026-11-27T13:15:00.000Z', 49_152, 'daily');

export function buildLocalDataSamples(): string[] {
  return [
    formatLocalDataStatusAsText({
      backupsEnabled: true,
      cuit: '20123456789',
      databases: [
        {
          base: 'comprobantes',
          environment: 'produccion',
          exists: true,
          lastBackup: DAILY,
          records: 148,
          setAside: [],
          sizeBytes: 1_258_291,
        },
        { base: 'comprobantes', environment: 'testing', exists: false, records: 0, setAside: [] },
        {
          base: 'clientes',
          environment: null,
          exists: true,
          lastBackup: CLIENTS,
          items: 8,
          records: 12,
          setAside: [join(FOLDER, 'clientes.rota-2026-11-28-100200.db')],
          sizeBytes: 57_344,
        },
      ],
      folder: FOLDER,
    }),
    formatLocalDataStatusAsText({
      backupsEnabled: false,
      cuit: '20123456789',
      databases: [
        {
          base: 'comprobantes',
          environment: 'testing',
          exists: true,
          problem: 'damaged',
          records: null,
          setAside: [],
          sizeBytes: 4096,
        },
      ],
      folder: FOLDER,
    }),
    formatLocalDataBackupsAsText(
      { base: 'comprobantes', environment: 'produccion' },
      [DAILY, PREVIOUS_DAILY, MIGRATION],
      true,
    ),
    formatLocalDataBackupsAsText({ base: 'clientes' }, [CLIENTS, PREVIOUS_CLIENTS], true),
    formatLocalDataBackupsAsText({ base: 'comprobantes', environment: 'testing' }, [], false),
    formatLocalRestorePlanAsText({
      backup: DAILY,
      currentExists: true,
      database: { base: 'comprobantes', environment: 'produccion' },
      savedAfter: 3,
    }),
    formatLocalRestoreAsText({
      database: { base: 'comprobantes', environment: 'produccion' },
      replaced: join(PRODUCTION, 'comprobantes.reemplazada-2026-12-02-101500.db'),
      restoredFrom: DAILY.path,
      savedAfter: 3,
    }),
  ];
}
