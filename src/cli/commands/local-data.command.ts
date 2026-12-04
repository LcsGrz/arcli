import type { Command } from 'commander';

import { explicitEnvironment, resolveEnvironment } from '../../modules/config/arca-profile';
import type { ArcliEnvironment } from '../../modules/config/config.schemas';
import { localDataRestoreConfirmationError } from '../../modules/local-data/local-data-app-errors';
import {
  formatLocalDataBackupsAsText,
  formatLocalRestoreAsText,
  formatLocalRestorePlanAsText,
  serializeLocalDataBackups,
  serializeLocalRestore,
} from '../../modules/local-data/local-data-backups.presenter';
import { type LocalRestorePlan, planLocalRestore, runLocalRestore } from '../../modules/local-data/local-data-restore';
import type { LocalDatabaseRef } from '../../modules/local-data/local-data-status';
import {
  formatLocalDataStatusAsText,
  serializeLocalDataStatus,
} from '../../modules/local-data/local-data-status.presenter';
import { writeTerminalJson, writeTerminalOutput } from '../../ui';
import { withConfigService } from '../config-service';
import { confirmBelow } from '../confirm-below';
import { getGlobalOptions, registerEnvironmentOptions, registerJsonOption, resolveOutputJson } from '../global-options';
import { configureSpanishHelp, createLocalDataHelp } from '../help';
import { isPromptCancellation } from '../interactive/prompts';
import { listLocalBackups, type LocalData, openLocalData, readLocalData, withLocalDataWaiting } from '../local-data';

/*
 * DATOS-1: `arcli datos`, `arcli datos copias` y `arcli datos restaurar <copia|ultima>`. Solo miran (o restauran) los
 * archivos de esta computadora: no hay ARCA. El núcleo está en src/modules/local-data/ y el puerto real, en
 * src/cli/local-data.ts.
 */

interface LocalDataCommandOptions {
  readonly clientes?: boolean;
  readonly reemplazar?: boolean;
}

interface LocalDataContext {
  /** El de `--testing` o `--produccion`, o el de la config. */
  readonly environment: ArcliEnvironment;
  readonly json: boolean;
  readonly localData: LocalData;
}

/**
 * La config, el entorno del flag (o el de la config) y las bases del CUIT. Los dos flags juntos son
 * `INPUT_VALIDATION_ERROR` y sin CUIT, `CONFIGURATION_ERROR`, antes de tocar nada.
 */
function createContext(command: Command): LocalDataContext {
  const config = withConfigService((service) => service.getConfig());
  const environment = resolveEnvironment(getGlobalOptions(command), config);
  const json = resolveOutputJson(command, config);

  return { environment, json, localData: openLocalData(config, { quiet: json }) };
}

/** Comprobantes del entorno, o clientes, que es una para los dos. */
function databaseOf(environment: ArcliEnvironment, clients: boolean): LocalDatabaseRef {
  return clients ? { base: 'clientes' } : { base: 'comprobantes', environment };
}

async function showStatus(command: Command): Promise<void> {
  const requested = explicitEnvironment(getGlobalOptions(command));
  const { json, localData } = createContext(command);
  const status = await withLocalDataWaiting(localData, () =>
    readLocalData(localData, requested === undefined ? undefined : [requested]),
  );

  if (json) {
    writeTerminalJson(serializeLocalDataStatus(status));

    return;
  }

  writeTerminalOutput(formatLocalDataStatusAsText(status));
}

async function showBackups(command: Command, options: LocalDataCommandOptions): Promise<void> {
  const { environment, json, localData } = createContext(command);
  const database = databaseOf(environment, options.clientes === true);
  const backups = await listLocalBackups(localData, database);

  if (json) {
    writeTerminalJson(serializeLocalDataBackups(localData.cuit, database, backups));

    return;
  }

  writeTerminalOutput(formatLocalDataBackupsAsText(database, backups, localData.backupsEnabled));
}

/**
 * Antes de restaurar: con `--reemplazar`, nada. Sin terminal o con `--json`, `LOCAL_DATA_RESTORE_CONFIRMATION`. En una
 * terminal, muestra qué va a pasar y pregunta; "No" o Ctrl+C, el mismo error, sin tocar nada.
 */
async function confirmRestore(plan: LocalRestorePlan, replace: boolean, interactive: boolean): Promise<void> {
  if (replace) {
    return;
  }

  if (!interactive) {
    throw localDataRestoreConfirmationError();
  }

  try {
    if (
      await confirmBelow(formatLocalRestorePlanAsText(plan), '¿Restauramos?', 'Sí, restaurar', 'No, dejar la actual')
    ) {
      return;
    }
  } catch (error) {
    if (!isPromptCancellation(error)) {
      throw error;
    }
  }

  throw localDataRestoreConfirmationError();
}

async function restore(backup: string, command: Command, options: LocalDataCommandOptions): Promise<void> {
  const { environment, json, localData } = createContext(command);
  const plan = await withLocalDataWaiting(localData, () =>
    planLocalRestore(localData.port, { backup, clients: options.clientes === true, environment }),
  );

  await confirmRestore(
    plan,
    options.reemplazar === true,
    !json && Boolean(process.stdin.isTTY && process.stdout.isTTY),
  );

  const result = await runLocalRestore(localData.port, plan);

  if (json) {
    writeTerminalJson(serializeLocalRestore(result));

    return;
  }

  writeTerminalOutput(formatLocalRestoreAsText(result));
}

export function registerLocalDataCommand(program: Command): void {
  const datosCommand = registerJsonOption(
    registerEnvironmentOptions(
      program
        .command('datos')
        .description('ver los comprobantes y clientes guardados en esta computadora, sus copias y volver a una'),
    ),
  )
    .addHelpText('after', createLocalDataHelp())
    .action((_options: unknown, command: Command) => showStatus(command));

  configureSpanishHelp(datosCommand);

  const copiasCommand = registerJsonOption(
    registerEnvironmentOptions(
      datosCommand
        .command('copias')
        .description('listar las copias de la base, de la más nueva a la más vieja (comprobantes del entorno)'),
    ),
  )
    .option('--clientes', 'las de la base de clientes en vez de la de comprobantes')
    .action((options: LocalDataCommandOptions, command: Command) => showBackups(command, options));
  configureSpanishHelp(copiasCommand);

  const restaurarCommand = registerJsonOption(
    registerEnvironmentOptions(
      datosCommand
        .command('restaurar')
        .argument('<copia>', 'el nombre de una copia de `arcli datos copias`, o `ultima` para la más nueva')
        .description('volver a una copia: la base actual queda apartada, no se borra'),
    ),
  )
    .option('--clientes', 'restaurar la base de clientes (con `ultima`, la copia más nueva de clientes)')
    .option('--reemplazar', 'restaurar sin preguntar')
    .action((backup: string, options: LocalDataCommandOptions, command: Command) => restore(backup, command, options));
  configureSpanishHelp(restaurarCommand);
}
