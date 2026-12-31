import { basename } from 'node:path';

import { formatArgentineDateTime } from '../../lib/dates/argentine-date-time';
import { formatBytes } from '../../lib/numbers/format-bytes';
import { maskPath } from '../../lib/paths/mask-path';
import { upperFirst } from '../../lib/text/title-case';
import { attentionNoticesPanel, sheetPanel, withLegend } from '../../ui/components';
import { colorize, renderKeyValueSections, uiSymbol } from '../../ui/primitives';
import { type ArcliEnvironment, formatEnvironmentLabel } from '../config/config.schemas';

import { localDataProblemText } from './local-data-app-errors';
import type { LocalDataErrorReason } from './local-data-error';
import type {
  AnyLocalDatabaseRef,
  LocalDataBackupView,
  LocalDatabaseName,
  LocalDatabaseStatus,
  LocalDataStatus,
} from './local-data-status';
import { serializeLocalDataReason } from './local-save.presenter';
import { setAsideLabel } from './set-aside-name';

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

/** El título de una base: `Comprobantes · producción`, `Pendientes · testing` o `Clientes e ítems (ambos entornos)`. */
export function formatLocalDatabaseTitle(base: LocalDatabaseName, environment: ArcliEnvironment | null): string {
  return base === 'clientes' || environment === null
    ? 'Clientes e ítems (ambos entornos)'
    : `${upperFirst(base)} ${uiSymbol('separator')} ${formatEnvironmentLabel(environment)}`;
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

const RECORD_NOUNS: Readonly<Record<LocalDatabaseName, readonly [string, string]>> = {
  clientes: ['cliente', 'clientes'],
  comprobantes: ['comprobante', 'comprobantes'],
  pendientes: ['pendiente', 'pendientes'],
  recibidos: ['recibido', 'recibidos'],
};

/** `148 comprobantes`, `1 cliente`. */
export function formatRecordCount(base: LocalDatabaseName, count: number): string {
  const [singular, plural] = RECORD_NOUNS[base];

  return `${count} ${count === 1 ? singular : plural}`;
}

/** Cuándo aparece una base que todavía no está. */
const NOT_CREATED: Readonly<Record<LocalDatabaseName, string>> = {
  clientes: 'Todavía no hay: se crea al guardar un cliente o un ítem',
  comprobantes: 'Todavía no hay: se crea al emitir o consultar',
  pendientes: 'Todavía no hay: se crea al emitir',
  recibidos: 'Todavía no hay: se crea al importarlos',
};

/** Hasta cuántas apartadas se nombran; con más, la cuenta y la más nueva. */
const NAMED_SET_ASIDE = 3;

/**
 * La fila de las apartadas (decidido el 9/12/2026): la cantidad en la etiqueta y solo con más de una (`Apartadas (2)`),
 * y en el valor sus nombres cortos (sin la base ni `.db`, `setAsideLabel`), así `reemplazada-2026-11-28-100200` entra en
 * una línea a 40 columnas. Con más de `NAMED_SET_ASIDE`, solo la más nueva. El nombre entero, en el `--json`.
 */
function setAsideRow(setAside: readonly string[]): readonly [string, string] {
  const names = setAside.map((path) => setAsideLabel(basename(path)));
  const label = names.length === 1 ? 'Apartadas' : `Apartadas (${names.length})`;

  return [label, names.length <= NAMED_SET_ASIDE ? names.join(', ') : `la más nueva: ${names.at(-1) ?? ''}`];
}

/** La base de una fila del estado, para armar sus comandos. */
function refOf({ base, environment }: LocalDatabaseStatus): AnyLocalDatabaseRef {
  return base === 'clientes' || environment === null ? { base: 'clientes' } : { base, environment };
}

/**
 * Lo que se dice de una base que no se pudo leer. Dañada o de otra base: volver a la última copia, con la base
 * explícita (`--testing`, `--produccion`, `--clientes` o `--recibidos`: sin el flag, `ultima` usaría el entorno de la config); sin
 * copias, lo dice. Las demás llevan lo suyo (actualizar ARCLI, cerrar los otros, permisos).
 */
function problemText(database: LocalDatabaseStatus, problem: LocalDataErrorReason) {
  return localDataProblemText(problem, refOf(database), database.lastBackup !== undefined);
}

/** ` y 5 ítems`: los ítems guardados, que están en la base de clientes. Las otras no tienen. */
function itemsCount({ items }: LocalDatabaseStatus): string {
  return items === undefined ? '' : ` y ${items} ${items === 1 ? 'ítem' : 'ítems'}`;
}

function baseRows(database: LocalDatabaseStatus): Array<readonly [string, string]> {
  if (database.problem !== undefined) {
    return [
      ['Base', colorize(problemText(database, database.problem).status, 'warning')],
      ...(database.sizeBytes === undefined ? [] : [['Tamaño', formatBytes(database.sizeBytes)] as const]),
    ];
  }

  const separator = ` ${uiSymbol('separator')} `;

  return [
    [
      'Base',
      database.exists
        ? `${formatBytes(database.sizeBytes ?? 0)}${separator}${formatRecordCount(database.base, database.records ?? 0)}${itemsCount(database)}`
        : colorize(NOT_CREATED[database.base], 'muted'),
    ],
  ];
}

function databaseRows(database: LocalDatabaseStatus): Array<readonly [string, string]> {
  const lastBackup: Array<readonly [string, string]> = database.lastBackup
    ? [['Última copia', formatBackupSummary(database.lastBackup)]]
    : database.exists && database.base !== 'pendientes'
      ? [['Última copia', colorize('Todavía no hay', 'muted')]]
      : [];
  const setAside: Array<readonly [string, string]> =
    database.setAside.length > 0 ? [setAsideRow(database.setAside)] : [];

  return [...baseRows(database), ...lastBackup, ...setAside];
}

/** Cómo cambiar la clave `copias`: va en la leyenda, no en el valor. */
function backupsLegend(enabled: boolean): string {
  return enabled
    ? 'Las copias diarias se apagan con `arcli config establecer copias no`.'
    : 'Las copias diarias se prenden con `arcli config establecer copias si`.';
}

/**
 * El aviso de las bases que no se pudieron leer, debajo del panel: cuál, qué le pasa y qué hacer. Si todas están
 * dañadas, el título lo dice.
 */
function problemsPanel(databases: readonly LocalDatabaseStatus[]): string | undefined {
  const notices = databases.flatMap((database) =>
    database.problem === undefined ? [] : [problemText(database, database.problem).notice],
  );

  if (notices.length === 0) {
    return undefined;
  }

  const allDamaged = databases.every((database) => database.problem === undefined || database.problem === 'damaged');
  const title = allDamaged ? (notices.length === 1 ? 'Base dañada' : 'Bases dañadas') : 'No se puede leer';

  return attentionNoticesPanel(title, notices);
}

/**
 * El panel de `arcli datos`: la carpeta, si hay copias diarias (con cómo cambiarlo en la leyenda) y cada base con su
 * última copia y sus apartadas. Las bases que no se pudieron leer, en un aviso debajo con qué hacer.
 */
export function formatLocalDataStatusAsText(status: LocalDataStatus): string {
  const header: Array<readonly [string, string]> = [
    ['Carpeta', maskPath(status.folder)],
    ['Copias diarias', status.backupsEnabled ? 'Sí' : 'No'],
  ];
  const sections = status.databases.map((database) => ({
    rows: databaseRows(database),
    title: formatLocalDatabaseTitle(database.base, database.environment),
  }));
  const panel = withLegend(
    sheetPanel('Datos locales', renderKeyValueSections([header, ...sections], { preset: 'standard' })),
    [backupsLegend(status.backupsEnabled)],
  );
  const problems = problemsPanel(status.databases);

  return problems === undefined ? panel : [panel, problems].join('\n\n');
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
