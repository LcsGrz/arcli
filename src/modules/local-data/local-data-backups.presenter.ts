import { basename } from 'node:path';

import { formatArgentineDateTime } from '../../lib/dates/argentine-date-time';
import { maskPath } from '../../lib/paths/mask-path';
import { attentionPanel, listingPanel, noticePanel, sheetPanel } from '../../ui/components';
import { colorize, renderKeyValueRows, resolveKeyValueLabelWidth, uiSymbol } from '../../ui/primitives';
import { formatEnvironmentLabel } from '../config/config.schemas';

import { restoreCommandFor } from './local-data-commands';
import type { LocalRestorePlan, LocalRestoreResult } from './local-data-restore';
import { environmentOf, type LocalDataBackupView, type LocalDatabaseRef } from './local-data-status';
import {
  formatBackupKindLabel,
  formatBackupSummary,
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

/** De qué base son, en minúscula: `comprobantes de testing`, `clientes`. */
function databaseNoun(database: LocalDatabaseRef): string {
  return database.base === 'clientes' ? 'clientes' : `comprobantes de ${formatEnvironmentLabel(database.environment)}`;
}

/** Cuándo se hace la primera copia diaria de una base. */
const FIRST_BACKUP: Readonly<Record<LocalDatabaseRef['base'], string>> = {
  clientes: 'la primera se hace al guardar un cliente',
  comprobantes: 'la primera se hace al emitir o consultar',
};

/**
 * La lista de `arcli datos copias`: de la más nueva a la más vieja, cada una con su nombre y, debajo, la fecha y hora,
 * el tipo y el tamaño. Sin copias, lo dice y cuándo se hace la primera (con `copias` apagada, cómo prenderla).
 */
export function formatLocalDataBackupsAsText(
  database: LocalDatabaseRef,
  backups: readonly LocalDataBackupView[],
  backupsEnabled: boolean,
): string {
  if (backups.length === 0) {
    const message = backupsEnabled
      ? `Todavía no hay copias de ${databaseNoun(database)}: ${FIRST_BACKUP[database.base]}.`
      : `Todavía no hay copias de ${databaseNoun(database)}. Las copias diarias están apagadas: se prenden con \`arcli config establecer copias si\`.`;

    return noticePanel(message, 'info');
  }

  const lines = backups.flatMap((backup, index) => [
    ...(index > 0 ? [''] : []),
    basename(backup.path),
    `  ${colorize(formatBackupSummary(backup), 'muted')}`,
  ]);

  return listingPanel(`Copias ${uiSymbol('separator')} ${titleOf(database)}`, lines, {
    legend: [`Para volver a una: ${restoreCommandFor(database, '<copia>')}.`],
  });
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

  const count = formatRecordCount(plan.database.base, plan.savedAfter);
  const one = plan.savedAfter === 1;
  const where = one ? 'queda solo en la apartada' : 'quedan solo en la apartada';

  return plan.database.base === 'clientes'
    ? `${count} ${one ? 'se creó, cambió o eliminó' : 'se crearon, cambiaron o eliminaron'} después de la copia: ${where}.`
    : `${count} ${one ? 'se guardó' : 'se guardaron'} después de la copia: ${where}. Se vuelven a traer de ARCA con \`arcli consultar\`.`;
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
  const fileName = plan.database.base === 'clientes' ? 'clientes' : 'comprobantes';

  return attentionPanel('Restaurar una copia', [
    ...renderKeyValueRows(rows, { labelTone: 'muted', labelWidth: resolveKeyValueLabelWidth('standard', rows) }),
    '',
    ...(plan.currentExists
      ? [`La base actual queda apartada como ${fileName}.reemplazada-<día>-<hora>.db: no se borra.`, '']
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
    renderKeyValueRows(rows, { labelTone: 'muted', labelWidth: resolveKeyValueLabelWidth('standard', rows) }),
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
