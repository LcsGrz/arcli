import { Separator } from '@inquirer/core';
import { basename } from 'node:path';

import { AppError } from '../../lib/errors/app-error';
import type { ArcliConfig } from '../../modules/config/config.schemas';
import { resolveActiveEnvironment } from '../../modules/interactive/config-fields';
import { BACK } from '../../modules/interactive/wizard';
import {
  formatLocalDataBackupsAsText,
  formatLocalRestoreAsText,
  formatLocalRestorePlanAsText,
} from '../../modules/local-data/local-data-backups.presenter';
import { planLocalRestore, runLocalRestore } from '../../modules/local-data/local-data-restore';
import type { LocalDataBackupView, LocalDatabaseRef } from '../../modules/local-data/local-data-status';
import {
  formatBackupSummary,
  formatLocalDatabaseTitle,
  formatLocalDataStatusAsText,
} from '../../modules/local-data/local-data-status.presenter';
import { bold, noticePanel, writeTerminalOutput } from '../../ui';
import { withConfigService } from '../config-service';
import { listLocalBackups, type LocalData, openLocalData, readLocalData, withLocalDataWaiting } from '../local-data';
import type { GlobalCliOptions } from '../types';

import { type Choice, chooseStep, confirm } from './prompts';
import { showAssistantError } from './show-assistant-error';

/*
 * DATOS-1: Configuración > Datos locales. Lo mismo que `arcli datos`, `arcli datos copias` y `arcli datos restaurar`,
 * con los mismos paneles y la misma confirmación. Las copias de comprobantes son las del entorno de la sesión. Cada
 * opción abre las bases de nuevo (`openLocalData`): después de restaurar, lo que se muestra es la restaurada.
 */

type EnvironmentFlags = Pick<GlobalCliOptions, 'produccion' | 'testing'>;

type LocalDataOption = 'copias' | 'restaurar' | 'ver';

interface Session {
  readonly config: ArcliConfig;
  readonly localData: LocalData;
  /** Comprobantes del entorno de la sesión y clientes, en ese orden. */
  readonly databases: readonly LocalDatabaseRef[];
}

/** La config de ahora (se puede haber cambiado en otra opción) y las bases de su CUIT. Sin CUIT, `CONFIGURATION_ERROR`. */
function openSession(flags: EnvironmentFlags): Session {
  const config = withConfigService((service) => service.getConfig());

  return {
    config,
    databases: [{ base: 'comprobantes', environment: resolveActiveEnvironment(config, flags) }, { base: 'clientes' }],
    localData: openLocalData(config),
  };
}

async function showStatus(flags: EnvironmentFlags): Promise<void> {
  const { localData } = openSession(flags);

  const status = await withLocalDataWaiting(localData, () => readLocalData(localData));

  writeTerminalOutput(formatLocalDataStatusAsText(status));
}

async function showBackups(flags: EnvironmentFlags): Promise<void> {
  const { databases, localData } = openSession(flags);

  for (const database of databases) {
    writeTerminalOutput(
      formatLocalDataBackupsAsText(database, await listLocalBackups(localData, database), localData.backupsEnabled),
    );
  }
}

interface PickedBackup {
  readonly backup: LocalDataBackupView;
  readonly database: LocalDatabaseRef;
}

/** Las copias de cada base bajo su título, de la más nueva a la más vieja. */
async function backupChoices(session: Session): Promise<Array<Choice<PickedBackup> | Separator>> {
  const groups = await Promise.all(
    session.databases.map(async (database) => ({
      backups: await listLocalBackups(session.localData, database),
      database,
    })),
  );

  return groups
    .filter(({ backups }) => backups.length > 0)
    .flatMap(({ backups, database }, index) => [
      ...(index > 0 ? [new Separator(' ')] : []),
      new Separator(
        bold(formatLocalDatabaseTitle(database.base, database.base === 'clientes' ? null : database.environment)),
      ),
      ...backups.map((backup) => ({
        description: formatBackupSummary(backup),
        name: basename(backup.path),
        value: { backup, database },
      })),
    ]);
}

/** Elegir una copia, ver qué va a pasar y confirmar, como `arcli datos restaurar`. "No" no toca nada. */
async function restoreBackup(flags: EnvironmentFlags): Promise<void> {
  const session = openSession(flags);
  const choices = await backupChoices(session);

  if (choices.length === 0) {
    writeTerminalOutput(
      noticePanel(
        session.localData.backupsEnabled
          ? 'Todavía no hay copias para restaurar: ARCLI hace una por día, la primera vez que guarda algo.'
          : 'Todavía no hay copias para restaurar. Las copias diarias están apagadas: se prenden con `arcli config establecer copias si`.',
        'muted',
      ),
    );

    return;
  }

  const picked = await chooseStep('¿A qué copia volvemos?', choices, undefined, undefined, { filter: true });

  if (picked === BACK) {
    return;
  }

  const { database } = picked;
  const plan = await withLocalDataWaiting(session.localData, () =>
    planLocalRestore(session.localData.port, {
      backup: basename(picked.backup.path),
      clients: database.base === 'clientes',
      environment:
        database.base === 'clientes' ? resolveActiveEnvironment(session.config, flags) : database.environment,
    }),
  );

  writeTerminalOutput(formatLocalRestorePlanAsText(plan));

  // Arranca en "No", como `arcli datos restaurar`: reemplaza la base.
  if (!(await confirm('¿Restauramos?', 'Sí, restaurar', 'No, dejar la actual', undefined, { defaultAnswer: false }))) {
    writeTerminalOutput(noticePanel('No se restauró nada: la base sigue como estaba.', 'muted'));

    return;
  }

  writeTerminalOutput(formatLocalRestoreAsText(await runLocalRestore(session.localData.port, plan)));
}

const RUN: Readonly<Record<LocalDataOption, (flags: EnvironmentFlags) => Promise<void>>> = {
  copias: showBackups,
  restaurar: restoreBackup,
  ver: showStatus,
};

/** Configuración > Datos locales: ver, copias y restaurar, hasta "Volver". Un error no corta el menú. */
export async function runLocalDataMenu(flags: EnvironmentFlags = {}): Promise<void> {
  let last: LocalDataOption | undefined;

  for (;;) {
    const option = await chooseStep<LocalDataOption>(
      '¿Qué hacemos con los datos locales?',
      [
        {
          description: 'Dónde están, cuánto ocupan y su última copia, como `arcli datos`',
          name: 'Ver datos locales',
          value: 'ver',
        },
        {
          description: 'Las de comprobantes de este entorno y las de clientes, como `arcli datos copias`',
          name: 'Copias',
          value: 'copias',
        },
        {
          description: 'Volver a una copia: la base actual queda apartada, no se borra',
          name: 'Restaurar una copia',
          value: 'restaurar',
        },
      ],
      last,
    );

    if (option === BACK) {
      return;
    }

    last = option;

    try {
      await RUN[option](flags);
    } catch (error) {
      if (!(error instanceof AppError)) {
        throw error;
      }

      await showAssistantError(error);
    }
  }
}
