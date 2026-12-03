import { basename } from 'node:path';

import { formatArgentineDateTime } from '../../lib/dates/argentine-date-time';
import { formatBytes } from '../../lib/numbers/format-bytes';
import { maskPath } from '../../lib/paths/mask-path';
import { sheetPanel } from '../../ui/components';
import { colorize, renderKeyValueRows, resolveKeyValueLabelWidth, uiSymbol } from '../../ui/primitives';
import { type ArcliEnvironment, formatEnvironmentLabel } from '../config/config.schemas';

import { localDataProblemText } from './local-data-app-errors';
import { restoreCommandFor } from './local-data-commands';
import type { LocalDataErrorReason } from './local-data-error';
import type {
  LocalDataBackupView,
  LocalDatabaseName,
  LocalDatabaseRef,
  LocalDatabaseStatus,
  LocalDataStatus,
} from './local-data-status';
import { serializeLocalDataReason } from './local-save.presenter';

/*
 * DATOS-1 (docs/backlog/diseno-libro-1-4.md, "Comandos" y "JSON"): el panel y el JSON de `arcli datos` (también
 * Configuración > Datos locales del asistente), y los formatos que comparte con los de `datos copias` y `datos
 * restaurar` (local-data-backups.presenter.ts). Las rutas llegan absolutas y salen enmascaradas con `maskPath`, en el
 * texto y en el JSON (como `config --json`, decidido el 1/12).
 */

/** Cómo se lee el tipo de una copia en el texto. */
export function formatBackupKindLabel(kind: LocalDataBackupView['kind']): string {
  return kind === 'daily' ? 'diaria' : 'antes de actualizar ARCLI';
}

/** El `tipo` de una copia en el `--json`. */
function serializeBackupKind(kind: LocalDataBackupView['kind']): 'antes-de-migrar' | 'diaria' {
  return kind === 'daily' ? 'diaria' : 'antes-de-migrar';
}

/** El título de una base: `Comprobantes · producción` o `Clientes (los dos entornos)`. */
export function formatLocalDatabaseTitle(base: LocalDatabaseName, environment: ArcliEnvironment | null): string {
  return base === 'clientes' || environment === null
    ? 'Clientes (los dos entornos)'
    : `Comprobantes ${uiSymbol('separator')} ${formatEnvironmentLabel(environment)}`;
}

/** `01/12/2026 09:14 · diaria · 1,1 MB`. */
export function formatBackupSummary(backup: LocalDataBackupView): string {
  const separator = ` ${uiSymbol('separator')} `;

  return [
    formatArgentineDateTime(backup.createdAt),
    formatBackupKindLabel(backup.kind),
    formatBytes(backup.sizeBytes),
  ].join(separator);
}

/** `148 comprobantes`, `1 cliente`. */
export function formatRecordCount(base: LocalDatabaseName, count: number): string {
  const [singular, plural] = base === 'clientes' ? ['cliente', 'clientes'] : ['comprobante', 'comprobantes'];

  return `${count} ${count === 1 ? singular : plural}`;
}

/** Cuándo aparece una base que todavía no está. */
const NOT_CREATED: Readonly<Record<LocalDatabaseName, string>> = {
  clientes: 'Todavía no hay: se crea al guardar un cliente',
  comprobantes: 'Todavía no hay: se crea al emitir o consultar',
};

/** Hasta cuántas apartadas se nombran; con más, la cuenta y la más nueva. */
const NAMED_SET_ASIDE = 3;

function setAsideText(setAside: readonly string[]): string {
  const names = setAside.map((path) => basename(path));

  if (names.length <= NAMED_SET_ASIDE) {
    return `${names.length} (${names.join(', ')})`;
  }

  return `${names.length} (la más nueva: ${names.at(-1) ?? ''})`;
}

/** La base de una fila del estado, para armar sus comandos. */
function refOf(database: LocalDatabaseStatus): LocalDatabaseRef {
  return database.base === 'clientes' || database.environment === null
    ? { base: 'clientes' }
    : { base: 'comprobantes', environment: database.environment };
}

/**
 * Qué hacer con una base que no se pudo leer. Dañada o de otra base: volver a la última copia, con la base explícita
 * (`--testing`, `--produccion` o `--clientes`: sin el flag, `ultima` usaría el entorno de la config); sin copias, lo
 * dice. Las demás llevan lo suyo (actualizar ARCLI, cerrar los otros, permisos).
 */
function problemAdvice(database: LocalDatabaseStatus, problem: LocalDataErrorReason): string {
  const { suggestion } = localDataProblemText(problem, refOf(database));

  if (suggestion !== undefined) {
    return suggestion;
  }

  return database.lastBackup === undefined
    ? 'No hay copias para volver a una.'
    : `Volvé a la última copia con ${restoreCommandFor(refOf(database))}.`;
}

function baseRows(database: LocalDatabaseStatus): Array<readonly [string, string]> {
  if (database.problem !== undefined) {
    return [
      [
        'Base',
        colorize(`No se puede leer: ${localDataProblemText(database.problem, refOf(database)).reason}`, 'warning'),
      ],
      ...(database.sizeBytes === undefined ? [] : [['Tamaño', formatBytes(database.sizeBytes)] as const]),
    ];
  }

  const separator = ` ${uiSymbol('separator')} `;

  return [
    [
      'Base',
      database.exists
        ? `${formatBytes(database.sizeBytes ?? 0)}${separator}${formatRecordCount(database.base, database.records ?? 0)}`
        : colorize(NOT_CREATED[database.base], 'muted'),
    ],
  ];
}

function databaseRows(database: LocalDatabaseStatus): Array<readonly [string, string]> {
  const lastBackup: Array<readonly [string, string]> = database.lastBackup
    ? [['Última copia', formatBackupSummary(database.lastBackup)]]
    : database.exists
      ? [['Última copia', colorize('Todavía no hay', 'muted')]]
      : [];
  const setAside: Array<readonly [string, string]> =
    database.setAside.length > 0 ? [['Apartadas', setAsideText(database.setAside)]] : [];

  const advice: Array<readonly [string, string]> =
    database.problem === undefined ? [] : [['Qué hacer', problemAdvice(database, database.problem)]];

  return [...baseRows(database), ...lastBackup, ...setAside, ...advice];
}

/** La clave `copias` y cómo cambiarla. */
function backupsText(enabled: boolean): string {
  return enabled
    ? 'Sí (se cambia con `arcli config establecer copias no`)'
    : 'No (se cambia con `arcli config establecer copias si`)';
}

/** El panel de `arcli datos`: la carpeta, las copias diarias y cada base con su última copia y sus apartadas. */
export function formatLocalDataStatusAsText(status: LocalDataStatus): string {
  const header: Array<readonly [string, string]> = [
    ['Carpeta', maskPath(status.folder)],
    ['Copias diarias', backupsText(status.backupsEnabled)],
  ];
  const sections = status.databases.map((database) => ({
    rows: databaseRows(database),
    title: formatLocalDatabaseTitle(database.base, database.environment),
  }));
  // Un solo ancho de etiqueta para todo el panel, así los valores quedan en la misma columna.
  const labelWidth = resolveKeyValueLabelWidth('standard', [...header, ...sections.flatMap(({ rows }) => rows)]);
  const lines = [
    ...renderKeyValueRows(header, { labelTone: 'muted', labelWidth: labelWidth + 2 }),
    ...sections.flatMap(({ rows, title }) => [
      '',
      colorize(title, 'info'),
      // Corridos bajo el título, así la sección se lee aun sin color (NO_COLOR, pipes).
      ...renderKeyValueRows(rows, { indent: 2, labelTone: 'muted', labelWidth }),
    ]),
  ];

  return sheetPanel('Datos locales', lines);
}

export function serializeBackupSummary(backup: LocalDataBackupView) {
  return {
    bytes: backup.sizeBytes,
    fecha: backup.createdAt,
    nombre: basename(backup.path),
    tipo: serializeBackupKind(backup.kind),
  };
}

/** El `--json` de `arcli datos`. */
export function serializeLocalDataStatus(status: LocalDataStatus) {
  return {
    bases: status.databases.map((database) => ({
      apartadas: database.setAside.map((path) => basename(path)),
      base: database.base,
      bytes: database.sizeBytes ?? null,
      entorno: database.environment,
      existe: database.exists,
      problema: database.problem === undefined ? null : serializeLocalDataReason(database.problem),
      registros: database.records,
      ultimaCopia: database.lastBackup ? serializeBackupSummary(database.lastBackup) : null,
    })),
    carpeta: maskPath(status.folder),
    copias: status.backupsEnabled,
    cuit: status.cuit,
  };
}
