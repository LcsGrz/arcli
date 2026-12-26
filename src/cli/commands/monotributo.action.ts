import type { Command } from 'commander';

import { InputValidationError } from '../../lib/errors/app-error';
import { resolveEnvironment } from '../../modules/config/arca-profile';
import { type ArcliConfig, CONFIG_DEFAULTS } from '../../modules/config/config.schemas';
import { UnknownIssuerError } from '../../modules/config/issuers';
import { type MonotributoCategoryLetter, parseMonotributoLetter } from '../../modules/monotributo/monotributo';
import {
  formatMonotributoCategoryAsText,
  formatMonotributoFullAsText,
  formatMonotributoNotices,
  formatMonotributoSummaryAsText,
  serializeMonotributo,
} from '../../modules/monotributo/monotributo.presenter';
import { ArcaClientFactory } from '../../services/arca/arca-client.factory';
import { writeTerminalJson, writeTerminalNotice, writeTerminalOutput } from '../../ui';
import { loadArcaRuntime } from '../arca-runtime';
import { withConfigService } from '../config-service';
import { getGlobalOptions } from '../global-options';
import { loadMonotributoReport } from '../monotributo-report';
import { resolveOutputJson } from '../output-json';

export interface MonotributoCommandOptions {
  readonly actualizar?: boolean;
  readonly categoria?: string;
  readonly completa?: boolean;
}

/**
 * La tabla no necesita config: si no se puede leer, se muestra igual, sin la categoria propia. Un `--emisor` que no existe
 * sí es un error.
 */
function readConfigIfAny(): ArcliConfig | undefined {
  try {
    return withConfigService((service) => {
      return service.getConfig();
    });
  } catch (error) {
    if (error instanceof UnknownIssuerError) throw error;

    return undefined;
  }
}

function parseCategoryOption(value: string | undefined): MonotributoCategoryLetter | undefined {
  if (value === undefined) return undefined;

  const letter = parseMonotributoLetter(value);

  if (!letter) {
    throw new InputValidationError(`\`--categoria\` "${value}" no es válido: usá una letra de la A a la K.`);
  }

  return letter;
}

export async function showMonotributo(options: MonotributoCommandOptions, self: Command): Promise<void> {
  const letter = parseCategoryOption(options.categoria);

  if (letter && options.completa) {
    throw new InputValidationError('Usá `--categoria` o `--completa`, no los dos.');
  }

  const globalOptions = getGlobalOptions(self);
  const config = readConfigIfAny();
  const environment = resolveEnvironment(globalOptions, config ?? CONFIG_DEFAULTS);
  const outputJson = resolveOutputJson(self, config);
  const report = await loadMonotributoReport({
    config,
    createArca: () => new ArcaClientFactory().create(loadArcaRuntime(globalOptions)),
    environment,
    quiet: outputJson,
    refresh: options.actualizar === true,
  });

  if (outputJson) {
    writeTerminalJson(serializeMonotributo(report, letter));

    return;
  }

  // Los avisos (tabla vieja, sin conexion, pagina cambiada) a stderr, arriba de la tabla.
  writeTerminalNotice(() => formatMonotributoNotices(report.notices));
  writeTerminalOutput(
    letter
      ? formatMonotributoCategoryAsText(report, letter)
      : options.completa
        ? formatMonotributoFullAsText(report)
        : formatMonotributoSummaryAsText(report, { hints: true }),
  );
}
