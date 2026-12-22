import type { Command } from 'commander';

import { AppError, InputValidationError } from '../../lib/errors/app-error';
import { describeFileError } from '../../lib/files/file-error';
import { normalizeDroppedPath } from '../../lib/paths/dropped-path';
import { resolveCuit } from '../../modules/config/arca-profile';
import { toLocalDataAppError } from '../../modules/local-data/local-data-app-errors';
import { describeLocalLookup } from '../../modules/local-data/local-save.presenter';
import { readIssuedVouchersFile } from '../../modules/vouchers/voucher-import';
import { checkFileOwner, type FileOwner, type OwnerArca } from '../../modules/vouchers/voucher-import.owner';
import {
  caesOf,
  importableRows,
  type ImportReport,
  importReport,
  recordsOf,
  repeatedIn,
  serializeImport,
} from '../../modules/vouchers/voucher-import.report';
import type { VoucherRecord } from '../../modules/vouchers/voucher-record-store';
import { ArcaParametersGateway } from '../../services/arca/arca-parameters.gateway';
import { ArcaVoucherHistoryGateway } from '../../services/arca/arca-voucher-history.gateway';
import { nodeLocalFiles } from '../../services/files/local-files';
import { writeTerminalOutput } from '../../ui';
import { createArcaQuery, createExportQuery } from '../arca-query';
import { loadLocalRuntime } from '../arca-runtime';
import { writeCommandOutput } from '../command-output';
import { confirmBelow } from '../confirm-below';
import { getGlobalOptions, registerQueryOptions } from '../global-options';
import { configureSpanishHelp, createImportVouchersHelp } from '../help';
import {
  foreignFileError,
  formatImportAsText,
  importCancelledPanel,
  importHintPanel,
  importNotices,
  type ImportView,
  nothingToImportPanel,
} from '../import-vouchers-output';
import { isPromptCancellation } from '../interactive/prompts';
import { isInteractiveTerminal } from '../interactive-terminal';
import { openLocalVoucherRecords, writeLocalDataNoticesAfterJson } from '../local-records';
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

function readFile(file: string) {
  const path = normalizeDroppedPath(file, process.platform);

  try {
    return readIssuedVouchersFile(nodeLocalFiles.readBytes(path));
  } catch (error) {
    const described = describeFileError(error);

    throw described ? new InputValidationError(described.message, undefined, described.suggestion, error) : error;
  }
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

/** El error de la base al guardar: es una transacción, así que no quedó ninguno. */
function nothingSaved(error: unknown): unknown {
  return error instanceof AppError
    ? new AppError(error.message, {
        cause: error,
        code: error.code,
        details: error.details,
        suggestion: ['No se importó nada.', error.suggestion].filter(Boolean).join(' '),
      })
    : error;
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
  const rows = readFile(file);
  const records = recordsOf(importableRows(rows));
  const repeated = repeatedIn(rows);
  const waiting = waitingSpinner(runtime);
  const store = openLocalVoucherRecords({ config, cuit, environment }, { onWaiting: waiting.onWaiting });
  const usingStore = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (error) {
      throw toLocalDataAppError(error, 'read', { base: 'comprobantes', environment });
    } finally {
      waiting.stop();
    }
  };
  const planned = importReport(rows, await usingStore(() => store.previewImport(records, repeated)));
  const hasChanges = planned.nuevos + planned.completados > 0;
  // Con un CAEA, que ARCA no lo informe no dice de quién es.
  const comparable = records.filter(({ cae }) => !repeated.has(cae));
  const owner = await ownerOf(comparable, {
    // Sin nada para guardar no hace falta saberlo.
    known: !hasChanges || (await usingStore(() => store.hasAnyCae(caesOf(rows)))),
    open: (service) => openOwnerArca(command, service),
    spinner: json ? null : 'Comprobando en ARCA de quién es el archivo...',
  });

  if (owner.kind === 'ajeno') {
    throw foreignFileError(owner, cuit);
  }

  // Los comandos sugeridos llevan el entorno solo si no es el de la config.
  const commandEnvironment = config.entornoPorDefecto === environment ? undefined : environment;
  const view = (report: ImportReport, stage: ImportView['stage']): ImportView => ({
    avisos: importNotices(report, owner, { commandEnvironment, cuit }),
    commandEnvironment,
    cuit,
    report,
    stage,
  });
  const preview = view(planned, hasChanges ? 'vista' : 'sin-cambios');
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

  const { outcomes, ...effects } = await usingStore(() => store.importAll(records, repeated)).catch(
    (error: unknown) => {
      throw nothingSaved(error);
    },
  );
  // Con lo que se guardó, no con la vista previa: otro ARCLI pudo guardar en el medio.
  const result = view(importReport(rows, outcomes), 'importado');

  writeCommandOutput(json, {
    json: () => serializeImport(result.report, { ...result, importado: true }),
    text: () => formatImportAsText(result),
  });
  await writeLocalDataNoticesAfterJson(describeLocalLookup(effects, { environment, pointOfSale: 0, shortcut: '' }));
}

/** Con alguno ya guardado de este CUIT alcanza; si no, lo dice ARCA. */
function ownerOf(
  records: readonly VoucherRecord[],
  {
    known,
    open,
    spinner,
  }: {
    readonly known: boolean;
    readonly open: (service: string) => OwnerArca;
    readonly spinner: string | null;
  },
): Promise<FileOwner> {
  return known ? Promise.resolve({ kind: 'propio' }) : queryWithSpinner(spinner, () => checkFileOwner(records, open));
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
