import type { Command } from 'commander';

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
  PDF_BROWSER_DEPRECATION_WARNING,
} from '../../modules/config/config.schemas';
import { type ConfigChange, type ConfigService, deprecatedConfigKeyWarning } from '../../modules/config/config.service';
import { buildConfigDoctorReport, type ConfigDoctorRuntimeCheck } from '../../modules/config/config-doctor';
import { acceptsAlias } from '../../modules/config/config-keys';
import { nodeLocalFiles } from '../../services/files/local-files';
import { readOldPdfPlugin } from '../../services/pdf/old-pdf-plugin';
import { attentionNoticesPanel, writeTerminalNotice } from '../../ui';
import { checkProfileFromConfig } from '../arca-runtime';
import { writeCommandOutput } from '../command-output';
import { oldPdfPluginPath, openConfigService, withConfigService } from '../config-service';
import { removedAccountsClientWarnings } from '../local-clients';
import { resolveOutputJson } from '../output-json';
import { startSpinner } from '../spinner';
import { UsageErrorWithSuggestion } from '../usage-error';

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

  writeCommandOutput(useJson, {
    json: () => serializeConfig(config, paths, pending, warnings),
    text: () => formatConfigAsText(config, paths, { pending, saved: true }),
  });

  if (!useJson) {
    writeTerminalNotice(() => formatConfigChangeWarnings(pending, [...deprecations, ...warnings]));
  } else if (deprecations.length > 0) {
    writeTerminalNotice(() => attentionNoticesPanel('Avisos', deprecations));
  }
}

/** Una clave deprecada (`comprobantesPorLista`, `cbu`, `cotizacion`, `pdfNavegador`) sigue andando: se avisa para que la cambien. */
function deprecationWarnings(key: string, action: 'eliminar' | 'establecer'): string[] {
  const warning = deprecatedConfigKeyWarning(key, action);

  return [
    ...(action === 'establecer' && key === 'cotizacion' ? [COTIZACION_DEPRECATION_WARNING] : []),
    ...(action === 'establecer' && key === 'pdfNavegador' ? [PDF_BROWSER_DEPRECATION_WARNING] : []),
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

export interface AddAccountOptions {
  readonly nombre?: string;
  readonly predeterminada?: boolean;
}

export function showConfig(command: Command): void {
  const service = openConfigService();
  const config = service.getConfig();
  const paths = service.resolvePaths(config);
  writeCommandOutput(resolveOutputJson(command, config), {
    json: () => serializeConfig(config, paths),
    text: () => formatConfigAsText(config, paths),
  });
}

export function reviewConfig(command: Command): void {
  const service = openConfigService();
  let spinner: ReturnType<typeof startSpinner> = null;

  try {
    const config = service.getConfig();
    const useJson = resolveOutputJson(command, config);
    spinner = useJson ? null : startSpinner('Generando revisión...');
    const report = buildConfigDoctorReport(
      config,
      new Date(),
      nodeLocalFiles,
      buildRuntimeChecks(config),
      readOldPdfPlugin(oldPdfPluginPath(service)).bytes,
    );
    spinner?.stop();
    writeCommandOutput(useJson, {
      json: () => serializeConfigDoctor(report),
      text: () => formatConfigDoctorAsText(report),
    });
  } catch (error) {
    spinner?.stop();
    throw error;
  }
}

export function showConfigPath(command: Command): void {
  const service = openConfigService();
  const config = service.getConfig();
  const path = service.getPath();

  writeCommandOutput(resolveOutputJson(command, config), {
    json: () => serializeConfigPath(path),
    text: () => path,
  });
}

export function setConfigValue(key: string, value: string, alias: string | undefined, command: Command): void {
  rejectExcessArguments(key, command);

  // Sin validar la config antes: si quedo invalida, establecer o eliminar la clave es la forma de arreglarla.
  withConfigService((service) => {
    const change = service.repairValue(key, value, alias);

    printConfigChange(service, change, command, deprecationWarnings(key, 'establecer'));
  });
}

export async function unsetConfigValue(key: string, account: string | undefined, command: Command): Promise<void> {
  // Sin validar la config antes: si quedo invalida, establecer o eliminar la clave es la forma de arreglarla.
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
}

export function addAccount(cbu: string, alias: string | undefined, options: AddAccountOptions, command: Command): void {
  withConfigService((service) => {
    printConfigChange(service, service.addAccount(cbu, alias, options), command);
  });
}
