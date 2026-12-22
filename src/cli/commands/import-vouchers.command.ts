import type { Command } from 'commander';

import { InputValidationError } from '../../lib/errors/app-error';
import { normalizeDroppedPath } from '../../lib/paths/dropped-path';
import { resolveCuit } from '../../modules/config/arca-profile';
import { describeLocalLookup } from '../../modules/local-data/local-save.presenter';
import type { OwnerArca } from '../../modules/vouchers/voucher-import.owner';
import { serializeImport } from '../../modules/vouchers/voucher-import.report';
import { ArcaParametersGateway } from '../../services/arca/arca-parameters.gateway';
import { ArcaVoucherHistoryGateway } from '../../services/arca/arca-voucher-history.gateway';
import { writeTerminalOutput } from '../../ui';
import { createArcaQuery, createExportQuery } from '../arca-query';
import { loadLocalRuntime } from '../arca-runtime';
import { writeCommandOutput } from '../command-output';
import { confirmBelow } from '../confirm-below';
import { getGlobalOptions, registerQueryOptions } from '../global-options';
import { configureSpanishHelp, createImportVouchersHelp } from '../help';
import {
  formatImportAsText,
  importCancelledPanel,
  importHintPanel,
  nothingToImportPanel,
} from '../import-vouchers-output';
import { OWNER_CHECK_TEXT, planImport, readImportFile } from '../import-vouchers-run';
import { isPromptCancellation } from '../interactive/prompts';
import { isInteractiveTerminal } from '../interactive-terminal';
import { writeLocalDataNoticesAfterJson } from '../local-records';
import { queryWithSpinner } from '../spinner';
import { waitingSpinner } from '../voucher-query';

/**
 * `arcli comprobantes importar`: guarda en esta computadora los comprobantes del CSV de emitidos de "Mis Comprobantes".
 * Lee el archivo, mira lo guardado sin escribir, comprueba de quién es y, si se confirma, guarda todos o ninguno.
 */
export function registerImportVouchersCommand(parent: Command): void {
  const command = registerQueryOptions(
    parent
      .command('importar')
      .argument('<archivo>', 'el CSV de emitidos que se baja de Mis Comprobantes, en ARCA')
      .description('guardar en esta computadora los comprobantes emitidos que bajás de ARCA, también los de la web')
      .option('--confirmar', 'importar sin preguntar (sin terminal o con --json, hace falta)'),
  )
    .addHelpText('after', createImportVouchersHelp())
    .action((file: string, options: { readonly confirmar?: boolean }, self: Command) =>
      importVouchers(file, options.confirmar === true, self),
    );

  configureSpanishHelp(command);
}

/** Lo que se le pregunta a ARCA, con el certificado del servicio del comprobante. */
function openOwnerArca(command: Command, service: string): OwnerArca {
  if (service === 'wsfex') {
    const { gateway } = createExportQuery(command);

    return {
      pointsOfSale: async () => (await gateway.getSalesPoints()).map(({ number }) => number),
      query: async ({ numero, puntoVenta, tipo }) =>
        (await gateway.getVoucher({ arcaType: tipo, number: numero, pointOfSale: puntoVenta })) ?? undefined,
    };
  }

  const { gateway } = createArcaQuery(command, (arca) => ({
    history: new ArcaVoucherHistoryGateway(arca),
    parameters: new ArcaParametersGateway(arca),
  }));

  return {
    pointsOfSale: async () => (await gateway.parameters.getSalesPoints()).map(({ number }) => number),
    query: ({ numero, puntoVenta, tipo }) => gateway.history.getVoucher(numero, puntoVenta, tipo),
  };
}

/** Commander le da a `comprobantes` los flags que conoce, aunque vayan después de `importar`: ahí no hacen nada. */
function rejectListingFlags(command: Command): void {
  const { parent } = command;
  const ignored = parent?.options.find(
    (option) =>
      parent.getOptionValueSource(option.attributeName()) === 'cli' &&
      !command.options.some(({ long }) => long === option.long),
  );

  if (ignored) {
    throw new InputValidationError(
      `\`${ignored.long}\` no va con \`comprobantes importar\`, que importa el archivo entero.`,
      undefined,
      'Sacalo. Para filtrar o exportar, usá `arcli comprobantes` después de importar.',
    );
  }
}

async function importVouchers(file: string, confirmed: boolean, command: Command): Promise<void> {
  rejectListingFlags(command);

  const runtime = loadLocalRuntime(getGlobalOptions(command));
  const { config, environment, outputJson: json } = runtime;

  if (environment !== 'produccion') {
    throw new InputValidationError(
      'Los comprobantes de Mis Comprobantes son de producción, y estás en testing.',
      undefined,
      'Corré el mismo comando con `--produccion`.',
    );
  }

  const cuit = resolveCuit(config);
  const rows = readImportFile(normalizeDroppedPath(file, process.platform));
  const waiting = waitingSpinner(runtime);
  const { hasChanges, planned, preview, save } = await planImport(runtime, cuit, rows, {
    checkingOwner: (check) => queryWithSpinner(json ? null : OWNER_CHECK_TEXT, check),
    onWaiting: waiting.onWaiting,
    openArca: (service) => openOwnerArca(command, service),
    waiting: async (_step, run) => {
      try {
        return await run();
      } finally {
        waiting.stop();
      }
    },
  });
  const asks = !confirmed && !json && isInteractiveTerminal();

  if (!hasChanges || (!confirmed && !asks)) {
    const found = confirmed && planned.iguales > 0;

    writeCommandOutput(json, {
      json: () => serializeImport(planned, { ...preview, importado: found }),
      text: () =>
        [formatImportAsText(preview), hasChanges ? importHintPanel() : nothingToImportPanel(planned)].join('\n\n'),
    });

    return;
  }

  if (asks && !(await askToImport(formatImportAsText(preview)))) {
    writeTerminalOutput(importCancelledPanel());

    return;
  }

  const { effects, result } = await save();

  writeCommandOutput(json, {
    json: () => serializeImport(result.report, { ...result, importado: true }),
    text: () => formatImportAsText(result),
  });
  await writeLocalDataNoticesAfterJson(describeLocalLookup(effects, { environment, pointOfSale: 0, shortcut: '' }));
}

async function askToImport(preview: string): Promise<boolean> {
  try {
    return await confirmBelow(preview, '¿Los importamos?', 'Sí, importar', 'No, dejarlo');
  } catch (error) {
    if (isPromptCancellation(error)) {
      return false;
    }

    throw error;
  }
}
