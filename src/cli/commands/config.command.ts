import { Command } from 'commander';
import { join } from 'node:path';

import { errorText } from '../../lib/files/file-error';
import {
  formatConfigAsText,
  formatConfigChangeWarnings,
  formatConfigDoctorAsText,
  serializeConfig,
  serializeConfigDoctor,
  serializeConfigPath,
} from '../../modules/config/config.presenter';
import {
  type ArcliConfig,
  type ArcliEnvironment,
  COTIZACION_DEPRECATION_WARNING,
} from '../../modules/config/config.schemas';
import { type ConfigChange, type ConfigService, deprecatedConfigKeyWarning } from '../../modules/config/config.service';
import { buildConfigDoctorReport, type ConfigDoctorRuntimeCheck } from '../../modules/config/config-doctor';
import { acceptsAlias } from '../../modules/config/config-keys';
import { nodeLocalFiles } from '../../services/files/local-files';
import { PdfPlugin } from '../../services/pdf/pdf-plugin';
import { attentionNoticesPanel, writeTerminalJson, writeTerminalNotice, writeTerminalOutput } from '../../ui';
import { checkProfileFromConfig } from '../arca-runtime';
import { openConfigService, withConfigService } from '../config-service';
import { registerJsonOption, resolveOutputJson } from '../global-options';
import { configureSpanishHelp, createConfigAddAccountHelp, createConfigHelp, createConfigSetHelp } from '../help';
import { removedAccountsClientWarnings } from '../local-clients';
import { startSpinner } from '../spinner';
import { UsageErrorWithSuggestion } from '../usage-error';

function createConfigService(): ConfigService {
  const service = openConfigService();
  service.ensureInitialized();

  return service;
}

function printConfigResult(textValue: string, jsonValue: object, useJson = false): void {
  if (useJson) {
    writeTerminalJson(jsonValue);
    return;
  }

  writeTerminalOutput(textValue);
}

/**
 * La config como quedo, con el pie `GUARDADO`, y debajo, en una sola caja de avisos, la clave deprecada que se usó y lo
 * que hizo de mas (otras claves que siguen rotas, el alias que se borro). Con JSON, lo que hizo de mas va en `avisos` y
 * la clave deprecada, en su caja por stderr, como antes.
 */
function printConfigChange(
  service: ConfigService,
  { config, pending, warnings = [] }: ConfigChange,
  command: Command,
  deprecations: readonly string[] = [],
): void {
  const paths = service.resolvePaths(config);
  const useJson = resolveOutputJson(command, config);

  printConfigResult(
    formatConfigAsText(config, paths, { pending, saved: true }),
    serializeConfig(config, paths, pending, warnings),
    useJson,
  );

  if (!useJson) {
    writeTerminalNotice(() => formatConfigChangeWarnings(pending, [...deprecations, ...warnings]));
  } else if (deprecations.length > 0) {
    writeTerminalNotice(() => attentionNoticesPanel('Avisos', deprecations));
  }
}

/** Una clave deprecada (`comprobantesPorLista`, `cbu`, `cotizacion`) sigue andando: se avisa para que la cambien. */
function deprecationWarnings(key: string, action: 'eliminar' | 'establecer'): string[] {
  const warning = deprecatedConfigKeyWarning(key, action);

  return [
    ...(action === 'establecer' && key === 'cotizacion' ? [COTIZACION_DEPRECATION_WARNING] : []),
    ...(warning ? [warning] : []),
  ];
}

/**
 * Solo `cuenta` lleva un tercer argumento: para las demas claves sobra, con el mismo error de commander que si no
 * estuviera declarado.
 */
function rejectExcessArguments(key: string, command: Command): void {
  const expected = acceptsAlias(key) ? 3 : 2;

  if (command.args.length > expected) {
    const code = 'commander.excessArguments';
    const message = `error: too many arguments for '${command.name()}'. Expected ${expected} arguments but got ${command.args.length}: ${command.args.join(', ')}.`;

    if (key.trim() === 'cbu') {
      throw new UsageErrorWithSuggestion(
        code,
        message,
        'Para guardar el CBU con su alias, usá `arcli config establecer cuenta <CBU> <ALIAS>`.',
      );
    }

    command.error(message, { code });
  }
}

const ENVIRONMENTS: readonly ArcliEnvironment[] = ['testing', 'produccion'];

/** Valida el entorno por defecto y cualquier otro que tenga cert o key cargados: `revisar` cubre los dos. */
export function buildRuntimeChecks(config: ArcliConfig): ConfigDoctorRuntimeCheck[] {
  return ENVIRONMENTS.filter(
    (environment) =>
      environment === config.entornoPorDefecto || Boolean(config.cert[environment] || config.key[environment]),
  ).map((environment) => {
    try {
      checkProfileFromConfig(config, environment);

      return { environment };
    } catch (error) {
      return {
        environment,
        error: errorText(error),
      };
    }
  });
}

export function registerConfigCommand(program: Command): void {
  const configCommand = program
    .command('config')
    .description('guardar valores por defecto y credenciales, y revisar si el CLI está listo para emitir');

  configureSpanishHelp(configCommand);

  registerJsonOption(configCommand).action((_options: unknown, command: Command) => {
    const service = createConfigService();

    try {
      const config = service.getConfig();
      const paths = service.resolvePaths(config);
      printConfigResult(
        formatConfigAsText(config, paths),
        serializeConfig(config, paths),
        resolveOutputJson(command, config),
      );
    } finally {
      service.close();
    }
  });

  configCommand.addHelpText('after', createConfigHelp());

  const revisarCommand = configCommand
    .command('revisar')
    .description('revisar configuración, valores por defecto, credenciales y validación de cada entorno')
    .action((_options: unknown, command: Command) => {
      const service = createConfigService();
      let spinner: ReturnType<typeof startSpinner> = null;

      try {
        const config = service.getConfig();
        const useJson = resolveOutputJson(command, config);
        spinner = useJson ? null : startSpinner('Generando revisión...');
        const pdfPlugin = new PdfPlugin({
          configuredBrowser: config.pdfNavegador,
          path: join(service.getPluginsPath(), 'pdf'),
        }).getStatus();
        const report = buildConfigDoctorReport(
          config,
          new Date(),
          nodeLocalFiles,
          buildRuntimeChecks(config),
          pdfPlugin,
          service.getPath(),
        );
        spinner?.stop();
        printConfigResult(formatConfigDoctorAsText(report), serializeConfigDoctor(report), useJson);
      } catch (error) {
        spinner?.stop();
        throw error;
      } finally {
        service.close();
      }
    });
  registerJsonOption(revisarCommand);
  configureSpanishHelp(revisarCommand);

  const rutaCommand = registerJsonOption(
    configCommand.command('ruta').description('mostrar la ruta del archivo de configuración'),
  ).action((_options: unknown, command: Command) => {
    const service = createConfigService();

    try {
      const path = service.getPath();

      printConfigResult(path, serializeConfigPath(path), resolveOutputJson(command, service.getConfig()));
    } finally {
      service.close();
    }
  });
  configureSpanishHelp(rutaCommand);

  const establecerCommand = configCommand
    .command('establecer')
    .description('guardar un valor de configuración')
    .argument('<clave>', 'clave pública de configuración')
    .argument('<valor>', 'valor a guardar; en `cuenta`, el CBU o el nombre de una guardada para usarla por defecto')
    .argument(
      '[alias]',
      'solo en `cuenta` con un CBU: el alias del CBU; sin él, si ese CBU ya estaba guardado, se le borra el alias',
    )
    .allowExcessArguments()
    .addHelpText('after', createConfigSetHelp())
    .action((key: string, value: string, alias: string | undefined, _options: unknown, command: Command) => {
      rejectExcessArguments(key, command);

      // Sin ensureInitialized: si la config quedo invalida, establecer o eliminar la clave es la forma de arreglarla.
      withConfigService((service) => {
        const change = service.repairValue(key, value, alias);

        printConfigChange(service, change, command, deprecationWarnings(key, 'establecer'));
      });
    });
  registerJsonOption(establecerCommand);
  configureSpanishHelp(establecerCommand);

  const eliminarCommand = configCommand
    .command('eliminar')
    .description('eliminar un valor de configuración')
    .argument('<clave>', 'clave pública de configuración')
    .argument(
      '[cuenta]',
      'solo en `cuenta`: el nombre o el CBU de la que se borra; con una sola guardada, no hace falta',
    )
    .action(async (key: string, account: string | undefined, _options: unknown, command: Command) => {
      // Sin ensureInitialized: si la config quedo invalida, establecer o eliminar la clave es la forma de arreglarla.
      const change = withConfigService((service) => service.repairUnset(key, account));
      // Una cuenta que era la habitual de un cliente se elimina igual: se avisa a quiénes (decidido el 11/12).
      const clientWarnings = await removedAccountsClientWarnings(change.config, change.removedBankAccounts);
      const warnings = [...(change.warnings ?? []), ...clientWarnings];

      withConfigService((service) =>
        printConfigChange(
          service,
          { ...change, ...(warnings.length > 0 ? { warnings } : {}) },
          command,
          deprecationWarnings(key, 'eliminar'),
        ),
      );
    });
  registerJsonOption(eliminarCommand);
  configureSpanishHelp(eliminarCommand);

  const agregarCommand = configCommand.command('agregar').description('sumar un valor a una lista de la configuración');

  configureSpanishHelp(agregarCommand);

  const agregarCuentaCommand = agregarCommand
    .command('cuenta')
    .description('guardar otra cuenta bancaria (CBU y alias) para la FCE, sin borrar las guardadas')
    .argument('<cbu>', 'el CBU, de 22 dígitos')
    .argument('[alias]', 'el alias del CBU, si lo tiene')
    .option('--nombre <nombre>', 'un nombre corto para elegirla; sin él, cuenta-<últimos 4 dígitos>')
    .option('--predeterminada', 'usarla por defecto; la primera que se guarda ya lo es')
    .addHelpText('after', createConfigAddAccountHelp())
    .action(
      (
        cbu: string,
        alias: string | undefined,
        options: { readonly nombre?: string; readonly predeterminada?: boolean },
        command: Command,
      ) => {
        withConfigService((service) => {
          printConfigChange(service, service.addAccount(cbu, alias, options), command);
        });
      },
    );
  registerJsonOption(agregarCuentaCommand);
  configureSpanishHelp(agregarCuentaCommand);
}
