import { join } from 'node:path';

import {
  formatLocalDataBackupsAsText,
  formatLocalRestoreAsText,
  formatLocalRestorePlanAsText,
} from '../local-data/local-data-backups.presenter';
import type { LocalDataBackupView } from '../local-data/local-data-status';
import { formatLocalDataStatusAsText } from '../local-data/local-data-status.presenter';

/*
 * DATOS-1 en el storybook (escena Configuración): `arcli datos` con una base de cada tipo (con datos, sin crear y una
 * que no se puede leer), `datos copias` con y sin copias, y lo que muestra `datos restaurar` antes y después. Datos de
 * ejemplo, sin tocar el disco.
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
const MIGRATION = backup(
  PRODUCTION,
  'comprobantes-2026-11-28-180200-antes-de-1001.db',
  '2026-11-28T21:02:00.000Z',
  1_098_000,
  'migration',
);
const CLIENTS = backup(FOLDER, 'clientes-2026-11-30-180200.db', '2026-11-30T21:02:00.000Z', 53_248, 'daily');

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
          records: 12,
          setAside: [join(FOLDER, 'clientes.danada-2026-11-28-100200.db')],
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
    formatLocalDataBackupsAsText({ base: 'comprobantes', environment: 'produccion' }, [DAILY, MIGRATION], true),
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
