import { basename } from 'node:path';

import { formatArgentineDateTime } from '../../lib/dates/argentine-date-time';
import { formatBytes } from '../../lib/numbers/format-bytes';
import { maskPath } from '../../lib/paths/mask-path';
import { attentionPanel, formatTableRows, listingPanel, noticePanel, sheetPanel } from '../../ui/components';
import {
  colorize,
  panelContentWidth,
  renderKeyValueRows,
  resolveKeyValueLabelWidth,
  uiSymbol,
  visibleWidth,
} from '../../ui/primitives';

import { databaseNoun } from './local-data-app-errors';
import { restoreCommandFor } from './local-data-commands';
import type { LocalRestorePlan, LocalRestoreResult } from './local-data-restore';
import { environmentOf, type LocalDataBackupView, type LocalDatabaseRef } from './local-data-status';
import {
  formatBackupKindLabel,
  formatLocalDatabaseTitle,
  formatRecordCount,
  serializeBackupSummary,
} from './local-data-status.presenter';

/*
 * DATOS-1 (docs/backlog/diseno-libro-1-4.md, "Comandos" y "JSON"): `arcli datos copias` y `arcli datos restaurar`
 * (también Copias y Restaurar una copia del asistente): la lista, lo que se muestra antes de confirmar, el resultado y
 * sus `--json`. Las rutas salen enmascaradas con `maskPath`.
 */

const titleOf = (database: LocalDatabaseRef) => formatLocalDatabaseTitle(database.base, environmentOf(database));

/** Cuándo se hace la primera copia diaria de una base. */
const FIRST_BACKUP: Readonly<Record<LocalDatabaseRef['base'], string>> = {
  clientes: 'la primera se hace al guardar un cliente o un ítem',
  comprobantes: 'la primera se hace al emitir o consultar',
  recibidos: 'la primera se hace al importarlos',
};

/** Un grupo de copias de la lista: las diarias o las de antes de actualizar ARCLI. */
interface BackupGroup {
  readonly backups: readonly LocalDataBackupView[];
  readonly title?: string;
}

/** Los grupos de las bases de comprobantes y recibidos, en este orden; uno sin copias no va. */
const BACKUP_GROUPS: ReadonlyArray<readonly [LocalDataBackupView['kind'], string]> = [
  ['daily', 'Diarias'],
  ['migration', 'Antes de actualizar ARCLI'],
];

/**
 * Las de comprobantes y recibidos, agrupadas por tipo; las de clientes, en una sola tabla con el tipo en una columna (decidido el
 * 4/12 en la galería de la 2.7).
 */
function backupGroups(database: LocalDatabaseRef, backups: readonly LocalDataBackupView[]): BackupGroup[] {
  if (database.base === 'clientes') {
    return [{ backups }];
  }

  return BACKUP_GROUPS.map(([kind, title]) => ({
    backups: backups.filter((backup) => backup.kind === kind),
    title,
  })).filter((group) => group.backups.length > 0);
}

/** Sangría de la tabla bajo el título de su grupo. */
const GROUP_INDENT = '  ';

/**
 * Las filas de la lista: una tabla por grupo, con las mismas columnas (Copia, Hecha, Tamaño y, sin grupos, Tipo). Un
 * grupo cuya tabla no entra a lo ancho (una copia de nombre largo, una terminal angosta) va con cada copia en dos
 * líneas: el nombre entero y debajo la fecha, el tipo y el tamaño.
 */
function backupListLines(groups: readonly BackupGroup[]): string[] {
  const grouped = groups.some((group) => group.title !== undefined);
  const indent = grouped ? GROUP_INDENT : '';
  const cells = (backup: LocalDataBackupView) => [
    basename(backup.path),
    formatArgentineDateTime(backup.createdAt),
    ...(grouped ? [] : [formatBackupKindLabel(backup.kind)]),
    formatBytes(backup.sizeBytes),
  ];
  const titles = ['Copia', 'Hecha', ...(grouped ? [] : ['Tipo']), 'Tamaño'];
  const fitsWide = (table: { header: string; rows: readonly string[] }) =>
    [table.header, ...table.rows].every(
      (line) => visibleWidth(indent) + visibleWidth(line) <= panelContentWidth('wide'),
    );
  // Con todas las columnas alineadas entre grupos si entran; si no, cada grupo con las suyas.
  const shared = formatTableRows(
    titles,
    groups.flatMap((group) => group.backups.map(cells)),
  );
  const sharedFits = fitsWide(shared);
  let used = 0;

  return groups.flatMap((group, index) => {
    const table = sharedFits
      ? { header: shared.header, rows: shared.rows.slice(used, used + group.backups.length) }
      : formatTableRows(titles, group.backups.map(cells));

    used += group.backups.length;

    if (fitsWide(table)) {
      return [
        ...(index > 0 ? [''] : []),
        ...(group.title === undefined ? [] : [colorize(group.title, 'info')]),
        ...[table.header, ...table.rows].map((line) => `${indent}${line}`),
      ];
    }

    // En dos líneas, si algún nombre no entra con la sangría del grupo, los nombres van sin ella: así no se parte un
    // nombre que entra en el panel (`comprobantes-2026-11-27-120000.db` son 33 columnas y a 40 hay 34).
    const names = group.backups.map((backup) => basename(backup.path));
    const nameIndent = names.every((name) => visibleWidth(indent) + visibleWidth(name) <= panelContentWidth('wide'))
      ? indent
      : '';

    return [
      ...(index > 0 ? [''] : []),
      ...(group.title === undefined ? [] : [colorize(group.title, 'info')]),
      ...group.backups.flatMap((backup, row) => [
        ...(row > 0 ? [''] : []),
        `${nameIndent}${names[row]}`,
        `${nameIndent}  ${colorize(
          cells(backup)
            .slice(1)
            .join(` ${uiSymbol('separator')} `),
          'muted',
        )}`,
      ]),
    ];
  });
}

/**
 * La lista de `arcli datos copias`: de la más nueva a la más vieja, con su nombre, cuándo se hizo, el tipo y el tamaño.
 * Sin copias, lo dice y cuándo se hace la primera (con `copias` apagada, cómo prenderla).
 */
export function formatLocalDataBackupsAsText(
  database: LocalDatabaseRef,
  backups: readonly LocalDataBackupView[],
  backupsEnabled: boolean,
): string {
  if (backups.length === 0) {
    if (database.base === 'recibidos' && database.environment === 'testing') {
      return noticePanel(`No hay copias de ${databaseNoun(database)}: solo se importan en producción.`, 'muted');
    }

    const message = backupsEnabled
      ? `Todavía no hay copias de ${databaseNoun(database)}: ${FIRST_BACKUP[database.base]}.`
      : `Todavía no hay copias de ${databaseNoun(database)}. Las copias diarias están apagadas: se prenden con \`arcli config establecer copias si\`.`;

    return noticePanel(message, 'muted');
  }

  return listingPanel(
    `Copias ${uiSymbol('separator')} ${titleOf(database)}`,
    backupListLines(backupGroups(database, backups)),
    { legend: [`Para volver a una: ${restoreCommandFor(database, '<copia>')}.`] },
  );
}

/** El `--json` de `arcli datos copias`: las de una base, de la más nueva a la más vieja. */
export function serializeLocalDataBackups(
  cuit: string,
  database: LocalDatabaseRef,
  backups: readonly LocalDataBackupView[],
) {
  return {
    base: database.base,
    copias: backups.map((backup) => ({ ...serializeBackupSummary(backup), ruta: maskPath(backup.path) })),
    cuit,
    entorno: environmentOf(database),
  };
}

/** Lo que se pierde de la base actual al restaurar: queda solo en la apartada. */
function savedAfterText(plan: LocalRestorePlan): string {
  if (!plan.currentExists) {
    return 'Todavía no hay base: se crea desde la copia.';
  }

  if (plan.savedAfter === undefined) {
    return 'La base actual no se pudo leer: no sabemos cuánto se guardó después de la copia.';
  }

  if (plan.savedAfter === 0) {
    return 'Después de la copia no se guardó nada más.';
  }

  const one = plan.savedAfter === 1;
  const where = one ? 'queda solo en la apartada' : 'quedan solo en la apartada';

  if (plan.database.base === 'clientes') {
    return `${plan.savedAfter} ${one ? 'cliente o ítem se creó, cambió o eliminó' : 'clientes o ítems se crearon, cambiaron o eliminaron'} después de la copia: ${where}.`;
  }

  const again =
    plan.database.base === 'recibidos'
      ? 'Se vuelven a sumar con `arcli comprobantes importar <archivo>`.'
      : 'Se vuelven a traer de ARCA con `arcli consultar`.';

  return `${formatRecordCount(plan.database.base, plan.savedAfter)} ${one ? 'se guardó' : 'se guardaron'} después de la copia: ${where}. ${again}`;
}

/**
 * Lo que se muestra antes de confirmar restaurar (la pregunta la hace la app): la copia y su fecha, que la actual queda
 * apartada como `….reemplazada-<día>-<hora>.db` (no se borra), lo guardado después y que hay que cerrar los otros
 * ARCLI.
 */
export function formatLocalRestorePlanAsText(plan: LocalRestorePlan): string {
  const rows: Array<readonly [string, string]> = [
    ['Base', titleOf(plan.database)],
    ['Copia', basename(plan.backup.path)],
    [
      'Hecha',
      `${formatArgentineDateTime(plan.backup.createdAt)} ${uiSymbol('separator')} ${formatBackupKindLabel(plan.backup.kind)}`,
    ],
  ];

  return attentionPanel('Restaurar una copia', [
    ...renderKeyValueRows(rows, { labelWidth: resolveKeyValueLabelWidth('standard', rows) }),
    '',
    ...(plan.currentExists
      ? [`La base actual queda apartada como ${plan.database.base}.reemplazada-<día>-<hora>.db: no se borra.`, '']
      : []),
    savedAfterText(plan),
    '',
    'Cerrá los otros ARCLI antes de seguir: lo que guarden mientras tanto puede quedar en la apartada.',
  ]);
}

/** El resultado de restaurar: de qué copia salió y dónde quedó la base que estaba. */
export function formatLocalRestoreAsText(result: LocalRestoreResult): string {
  const rows: Array<readonly [string, string]> = [
    ['Base', titleOf(result.database)],
    ['Restaurada desde', basename(result.restoredFrom)],
    // El nombre, sin la carpeta: es la misma de la base (`arcli datos` la muestra) y así no se parte al medio.
    ...(result.replaced === undefined ? [] : [['La anterior quedó como', basename(result.replaced)] as const]),
  ];

  return sheetPanel(
    'Copia restaurada',
    renderKeyValueRows(rows, { labelWidth: resolveKeyValueLabelWidth('standard', rows) }),
    { footer: 'Nada se borró', tone: 'success' },
  );
}

/**
 * El `--json` de `arcli datos restaurar`. `apartada` es `null` si no había base; `guardadosDespues`, si la actual no
 * se pudo leer (dañada).
 */
export function serializeLocalRestore(result: LocalRestoreResult) {
  return {
    apartada: result.replaced === undefined ? null : maskPath(result.replaced),
    base: result.database.base,
    entorno: environmentOf(result.database),
    guardadosDespues: result.savedAfter ?? null,
    restauradaDesde: maskPath(result.restoredFrom),
  };
}
