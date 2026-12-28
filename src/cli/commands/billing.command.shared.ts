import type { Command } from 'commander';

import { InputValidationError } from '../../lib/errors/app-error';
import { expected } from '../../lib/objects/expected';
import { type BatchRows, rowOf } from '../../lib/text/batch-place';
import { billingDefaultsFromConfig } from '../../modules/billing/billing.defaults';
import { emitBilling, planBillingEmission } from '../../modules/billing/billing.emission';
import { assertSchedulableBilling } from '../../modules/billing/billing.pending';
import { type BillingPreviewItem, previewBilling, reviewBilling } from '../../modules/billing/billing.preview';
import type { BillingCommandInput } from '../../modules/billing/billing.schemas';
import type { BillingExecutionResult } from '../../modules/billing/billing.types.internal';
import { unsentAfterBillingPreview } from '../../modules/billing/billing.unsent';
import { buildVoucherReview } from '../../modules/billing/voucher-review';
import type { VoucherShortcut } from '../../modules/catalog/voucher-kind.types';
import { getVoucherKindByShortcut, isNote } from '../../modules/catalog/voucher-kind-map';
import { formatVoucherWithArticle } from '../../modules/catalog/voucher-names';
import { canCompleteSavedClientFromPadron } from '../../modules/clients/saved-client';
import { type ArcliConfig, isPadronLookupEnabled } from '../../modules/config/config.schemas';
import { BatchEmissionError } from '../../modules/emission/batch.errors';
import { localSaveOfBilling } from '../../modules/local-data/local-save.presenter';
import { missingIssuerWarning } from '../../modules/pdf/pdf-issuer-warning';
import { ArcaClientFactory } from '../../services/arca/arca-client.factory';
import { systemClock } from '../../services/time/system-clock';
import { certificateWarnings, type CliArcaRuntime, resolveArcaRuntime } from '../arca-runtime';
import { type BillingGateways, createBillingGateways } from '../billing-gateways';
import { recordEmission, recordFailedPdfs } from '../emitted-vouchers';
import { reportCliError } from '../error-output';
import { getGlobalOptions } from '../global-options';
import { isInteractiveTerminal } from '../interactive-terminal';
import { type DeliveryInterruption, guardEmission, isCutting, type WhileAskingOptions } from '../interruption';
import { failLeavingPending } from '../leave-pending';
import { savedClientsAccess, writeSavedClientNotices } from '../local-clients';
import {
  batchIdFor,
  LOCAL_RECORDS_WAITING_TEXT,
  openLocalPendings,
  openLocalVoucherRecords,
  withLocalSaveWarnings,
  writeLocalSaveNotices,
  writeLocalSaveNoticesAfterJson,
} from '../local-records';
import { withPendingSpinner } from '../pending-spinner';
import type { CorrectableRecords } from '../record-correction';
import { emitUnlessRepeated } from '../repeated-sale';
import { savedWarningsFor } from '../saved-warnings';
import { writeTaskNotices } from '../scheduled-task';
import { startSpinner } from '../spinner';
import { voucherEmailWarner } from '../voucher-email';

import { showsBatchResult, writeBatchResult } from './billing.command.batch-result';
import { asksEmission, runInteractiveBillingPreview } from './billing.command.interactive-preview';
import { writeBillingCommandResults, writePartialResultsFailure, writePdfOutcomes } from './billing.command.output';
import { loadBillingCommandPlan } from './billing.command.parser';
import {
  attachPdfs,
  defaultPdfStepDependencies,
  interruptiblePdfSteps,
  withoutGeneratingPdfs,
} from './billing.command.pdf';
import { scheduleBilling, showScheduledBilling } from './billing.command.schedule';
import { assertLeavePendingApplies, readLeavePendingFlag, willAskToEmit } from './leave-pending-flag';
import { readReviewFlag } from './review-flag';
import { asksToSchedule, readScheduleFlag } from './schedule-flag';
import { SCHEDULE_FLAG } from './schedule-flag.texts';
import { configToEmail } from './scheduled-email';
import { writeVoucherReview } from './voucher-review.output';

/** Exit code cuando ARCA rechaza algun comprobante: la operacion corrio bien, pero no hay CAE. */
export const REJECTED_EXIT_CODE = 2;

/**
 * 2 si ARCA rechazo alguno de los comprobantes emitidos; si no, no se toca (queda en 0).
 *
 * @internal Exportado para los tests.
 */
export function setExitCodeForResults(results: readonly BillingExecutionResult[]): void {
  if (results.some((result) => !result.dryRun && result.response.status === 'rechazado')) {
    process.exitCode = REJECTED_EXIT_CODE;
  }
}

/**
 * Imprime los resultados con su PDF, segun la config `pdf` o `--exportar-pdf`. Se usa con el lote completo y
 * con los ya emitidos de un lote que se corto: esos tambien tienen CAE y merecen su PDF. Un lote de texto de mas de
 * uno sale con resumen arriba y lo de cada uno debajo de su recuadro (`writeBatchResult`). Devuelve si fue asi: los
 * avisos de los clientes guardados de cada uno ya se vieron ahi.
 *
 * @internal Exportado para los tests.
 */
export async function writeResultsWithPdfs(
  results: BillingExecutionResult[],
  options: {
    /** Por defecto, en testing, si no se eligió en la vista del lote, que ya lo mostró. */
    readonly banner?: boolean;
    /** Se eligió en la vista del lote: el resultado se recorre con la misma vista, sin repetir el banner. */
    readonly batchViewShown?: boolean;
    readonly config: ArcliConfig;
    /** Los lugares del lote que se sacaron en la vista del lote. */
    readonly excluded?: readonly number[];
    /** El error de un lote cortado, que sale después: si una señal corta mientras se pregunta, se escribe antes. */
    readonly pendingError?: unknown;
    /** Los del lote entero; se toman los primeros `results.length`. */
    readonly inputs: readonly BillingCommandInput[];
    readonly interactive: boolean;
    readonly interruption: DeliveryInterruption;
    /** Ver `PdfStepOptions.records`. */
    readonly records?: CorrectableRecords;
    readonly output: Parameters<typeof writeBillingCommandResults>[1];
    /** La fila de cada lugar del lote, si vino de una planilla. */
    readonly rows?: BatchRows;
  },
): Promise<boolean> {
  const saves = results.map(localSaveOfBilling);
  const { positions } = options.output;

  if (!options.output.outputJson && positions && showsBatchResult(results, positions)) {
    // Lo que todavía no se escribió, por si una señal corta el proceso en una pregunta: lo emitido con CAE siempre se dice.
    const pendingError = (): void => {
      if (options.pendingError !== undefined) {
        reportCliError(options.pendingError, false);
      }
    };

    try {
      // Primero los PDF (y su pregunta): lo que pase con cada uno va en el resumen y debajo de su recuadro. Hasta el
      // resumen no se escribió nada de lo emitido.
      const withPdfs = await attachPdfsOf(results, options, {
        beforeCut: () => {
          writePartialResultsFailure(results);
          pendingError();
        },
      });

      recordFailedPdfs(withPdfs);
      await writeBatchResult(withPdfs, {
        // Lo emitido ya está en el resumen, arriba de la vista.
        ...(options.pendingError === undefined ? {} : { beforeCut: pendingError }),
        banner: options.banner ?? !options.batchViewShown,
        environment: options.output.environment,
        excluded: options.excluded ?? [],
        interruption: options.interruption,
        positions,
        raw: options.output.raw,
        rows: options.rows,
        view: Boolean(options.batchViewShown) && options.interactive,
      });
    } finally {
      writeLocalSaveNotices(saves);
    }

    return true;
  }
  // En JSON, lo que pasó al guardar va también en `avisos` de cada uno.
  const shown = options.output.outputJson
    ? results.map((result, index) => withLocalSaveWarnings(result, saves[index]))
    : results;

  // En JSON el PDF va dentro del mismo resultado; en texto primero se ve el CAE (y si no se guardó, el aviso) y después
  // se pregunta.
  if (!options.output.outputJson) {
    writeBillingCommandResults(results, options.output);
    writeLocalSaveNotices(saves);
  }

  const withPdfs = await attachPdfsOf(shown, options);

  recordFailedPdfs(withPdfs);

  if (options.output.outputJson) {
    writeBillingCommandResults(withPdfs, options.output);
    await writeLocalSaveNoticesAfterJson(saves);
  } else {
    writePdfOutcomes(results, withPdfs);
  }

  return false;
}

/** Los resultados con su PDF. Tras la segunda señal no se espera ni se pregunta nada: solo se muestra lo que se sabe. */
async function attachPdfsOf(
  results: BillingExecutionResult[],
  options: Pick<
    Parameters<typeof writeResultsWithPdfs>[1],
    'config' | 'inputs' | 'interactive' | 'interruption' | 'records'
  >,
  asking: WhileAskingOptions = {},
): Promise<BillingExecutionResult[]> {
  const pdfOptions = {
    config: options.config,
    inputs: options.inputs.slice(0, results.length),
    interactive: options.interactive,
    records: options.records,
    results,
  };

  return isCutting()
    ? attachPdfs({ ...pdfOptions, interactive: false }, withoutGeneratingPdfs(defaultPdfStepDependencies))
    : attachPdfs(pdfOptions, interruptiblePdfSteps(options.interruption, asking));
}

/** Un lote cortado con Ctrl+C o `SIGTERM`, antes de enviar el que seguía. */
function isCutBySignal(error: unknown): boolean {
  return error instanceof BatchEmissionError && error.isCutBySignal;
}

/** Si tampoco se puede escribir el aviso, lo que importa es el error de emision. */
function warnPartialResultsFailure(results: readonly BillingExecutionResult[]): void {
  try {
    writePartialResultsFailure(results);
  } catch {
    // El error de emision sale igual.
  }
}

/**
 * Lo ya procesado de un lote cortado, antes de su error: si no se mostrara, alguien volveria a correr el lote y
 * duplicaria comprobantes. Se espera a que termine (puede generar los PDFs), y si falla no tapa el error de emision.
 * Devuelve lo de `writeResultsWithPdfs`.
 */
async function writeInterruptedResults(
  results: BillingExecutionResult[],
  options: Parameters<typeof writeResultsWithPdfs>[1],
): Promise<boolean> {
  if (results.length === 0) {
    return false;
  }

  try {
    return await writeResultsWithPdfs(results, options);
  } catch {
    // Con --json no hay donde avisarlo sin cambiar la salida: `detalles.procesados` dice cuantos son.
    if (!options.output.outputJson) {
      warnPartialResultsFailure(results);
    }

    return false;
  }
}

/**
 * Lo que sigue a emitir A, B, C y FCE, de uno o de un lote: el resultado con sus PDF (`writeResultsWithPdfs`) y los
 * avisos de los clientes guardados. Un lote cortado muestra lo ya emitido y después tira su error. Lo usan el comando
 * y "Cargar un archivo" del asistente; el exit code lo decide quien llama.
 */
export async function deliverBillingOutcome(
  outcome: Awaited<ReturnType<typeof emitBilling>>,
  options: Parameters<typeof writeResultsWithPdfs>[1],
  savedClients: ReturnType<typeof savedClientsAccess>,
): Promise<void> {
  const { results } = outcome;
  const json = options.output.outputJson;

  if ('error' in outcome) {
    const perVoucherShown = await writeInterruptedResults(results, {
      ...options,
      // Cortado con una señal: no se abre la vista, sale todo seguido.
      batchViewShown: Boolean(options.batchViewShown) && !isCutBySignal(outcome.error),
      banner: !options.batchViewShown,
      pendingError: outcome.error,
    });

    await writeSavedClientNotices(results, savedClients, json, { perVoucherShown });

    throw outcome.error;
  }

  let perVoucherShown = false;

  try {
    perVoucherShown = await writeResultsWithPdfs(results, options);
  } catch (error) {
    // Lo emitido con CAE siempre se dice: si la entrega de un lote falla (la pregunta del PDF, la vista), como en un
    // lote cortado.
    if (!json && showsBatchResult(results, options.output.positions)) {
      warnPartialResultsFailure(results);
    }

    throw error;
  } finally {
    await writeSavedClientNotices(results, savedClients, json, { perVoucherShown });
  }
}

function withMissingIssuerWarning(item: BillingPreviewItem, config: ArcliConfig): BillingPreviewItem {
  const warning = missingIssuerWarning(config, item.input.pdf);

  if (!warning) {
    return item;
  }

  const warnings = [...item.warnings, warning];

  return { ...item, preview: { ...item.preview, warnings }, warnings };
}

export interface BillingCommandOptions {
  /** Avisos que arma quien llama, como los flags de la E salteados en `arcli factura a`. */
  readonly extraWarnings?: readonly string[];
  /** Solo mostrar lo que se programaría (`__mirar-programado`): nunca guarda ni emite, y sin `--programar` es un error. */
  readonly onlyShowsScheduled?: boolean;
}

/** @internal Exportado para los tests. */
export type BillingCommandGateways = BillingGateways;

/** Lo que el comando toma de afuera: en los tests, una config y un ARCA falsos. */
export interface BillingCommandDependencies {
  readonly createGateways: (runtime: CliArcaRuntime) => BillingGateways;
  readonly resolveRuntime: typeof resolveArcaRuntime;
}

const DEFAULT_DEPENDENCIES: BillingCommandDependencies = {
  createGateways: (runtime) => createBillingGateways(new ArcaClientFactory().create(runtime)),
  resolveRuntime: resolveArcaRuntime,
};

export async function executeBillingCommand(
  command: Command,
  shortcut: VoucherShortcut,
  options: BillingCommandOptions = {},
  dependencies: BillingCommandDependencies = DEFAULT_DEPENDENCIES,
): Promise<void> {
  const globalOptions = getGlobalOptions(command);
  // Con el tipo así, TypeScript no lo da por `null` al atajar un error: se asigna en otra función.
  let spinner = null as ReturnType<typeof startSpinner>;
  const voucherKind = getVoucherKindByShortcut(shortcut);

  try {
    // Antes de leer nada: con un flag de emisión es un error de entrada.
    const reviewing = readReviewFlag(command);
    const leavesPending = readLeavePendingFlag(command);
    const schedule = readScheduleFlag(command, voucherKind !== undefined && isNote(voucherKind));
    const onlyShows = options.onlyShowsScheduled === true;

    if (onlyShows && !schedule) {
      throw new InputValidationError(`Falta \`${SCHEDULE_FLAG}\`.`);
    }

    const clock = schedule?.clock ?? systemClock;
    const runtime = dependencies.resolveRuntime(globalOptions);
    // La base de clientes se abre solo con `--cliente` o `--guardar-cliente` (o sus claves de `--cargar`, CLIENTES-1), o
    // con un ítem guardado.
    const savedClients = savedClientsAccess(runtime.config, { quiet: runtime.outputJson });
    const plan = await loadBillingCommandPlan(
      command,
      shortcut,
      billingDefaultsFromConfig(runtime.config, { repeats: schedule?.repeats }),
      {
        find: savedClients.find,
        items: savedClients.items,
        list: savedClients.list,
        padron: canCompleteSavedClientFromPadron(runtime.environment, isPadronLookupEnabled(runtime.config)),
      },
      clock,
      { collectErrors: reviewing },
    );
    const schedulesAsking =
      schedule &&
      !onlyShows &&
      asksToSchedule({ ...plan, emit: plan.inputs.every(({ emit }) => emit) }, runtime.outputJson);

    if (schedule) {
      plan.inputs.forEach((input) => assertSchedulableBilling(input, schedule.repeats));
    }

    const [first] = plan.inputs;
    const emailConfig = schedule && first ? await configToEmail(runtime, first) : runtime.config;

    const willAsk = willAskToEmit(plan.modeSource, runtime.outputJson);
    const wasForEmission = (input: BillingCommandInput) => input.emit || willAsk;

    // Con todo el lote ilegible, el error es el de cada comprobante.
    assertLeavePendingApplies(leavesPending, plan.inputs.length === 0 || plan.inputs.some(wasForEmission));

    const loteId = batchIdFor(plan.isBatch);
    const pendings = openLocalPendings(runtime);
    const leaving = {
      environment: runtime.environment,
      flag: leavesPending,
      interactive: isInteractiveTerminal(),
      isArray: plan.isBatch,
      isBatch: plan.total > 1,
      json: runtime.outputJson,
      pendings,
      rows: plan.rows,
    };
    const gateways = dependencies.createGateways(runtime);
    const useRaw = typeof globalOptions.bruto === 'boolean' ? globalOptions.bruto : runtime.outputRaw;
    const emailWarnings = voucherEmailWarner(emailConfig);
    // El aviso de la planilla ya salió en stderr: con `--json` va también en `avisos`.
    const fileWarnings = runtime.outputJson && plan.notice !== undefined ? [plan.notice] : [];
    const previewOptions = {
      clock,
      extraWarnings: [...certificateWarnings(runtime), ...fileWarnings, ...(options.extraWarnings ?? [])],
      gateways,
      // `--revisar` no emite, pero revisa lo que se va a emitir.
      inputWarnings: (input: BillingCommandInput) => emailWarnings(input, reviewing || wasForEmission(input)),
      officialRate: schedule?.officialRate,
      savedWarnings: savedWarningsFor(runtime, plan.rows),
      plan,
      runtime,
    };

    if (reviewing) {
      // Nunca emite ni pregunta: ni con "emitir": true en el archivo ni con `emitirPorDefecto`. El aviso del
      // certificado no es de ningún comprobante: va una vez arriba (en texto ya salió aparte).
      const { errors, items } = await withPendingSpinner(runtime.outputJson ? null : 'Consultando ARCA...', () =>
        reviewBilling({ ...previewOptions, extraWarnings: options.extraWarnings ?? [] }),
      );

      writeVoucherReview(
        buildVoucherReview({
          errors,
          generalWarnings: [...certificateWarnings(runtime), ...fileWarnings],
          rows: plan.rows,
          valid: items,
        }),
        {
          batch: plan.isBatch,
          environment: runtime.environment,
          outputJson: runtime.outputJson,
        },
      );

      return;
    }

    if (schedule && schedulesAsking !== undefined) {
      const [item] = await withPendingSpinner(runtime.outputJson ? null : 'Consultando ARCA...', () =>
        previewBilling(previewOptions),
      );

      const scheduled = expected(item, 'el comprobante que se programa');

      if (onlyShows) {
        showScheduledBilling(scheduled, { runtime, schedule });

        return;
      }

      await scheduleBilling(scheduled, {
        asks: schedulesAsking,
        raw: useRaw,
        runtime,
        schedule,
      });

      return;
    }

    const previewed = await withPendingSpinner(runtime.outputJson ? null : 'Consultando ARCA...', () =>
      previewBilling(previewOptions),
    ).catch((error: unknown) =>
      failLeavingPending(error, {
        ...leaving,
        unsent: unsentAfterBillingPreview(error, { clock: systemClock, loteId, plan, runtime, wasForEmission }),
      }),
    );
    // Sin nadie que confirme no se piden los datos del emisor: cada comprobante que pide PDF lo avisa.
    const items = asksEmission({ items: previewed, modeSource: plan.modeSource, runtime })
      ? previewed
      : previewed.map((item) => withMissingIssuerWarning(item, runtime.config));

    const preview = await runInteractiveBillingPreview({
      batch: plan.isBatch,
      items,
      modeSource: plan.modeSource,
      rows: plan.rows,
      runtime,
      useRaw,
      voucherLabel: voucherKind ? formatVoucherWithArticle(voucherKind) : 'este comprobante',
    });

    if (!preview.proceed) {
      return;
    }

    const { excluded, previewShown } = preview;
    // Con comprobantes sacados en la vista del lote, `preview.items` trae solo los que se emiten, en orden.
    const inputs = preview.items.map(({ input }) => input);
    const config = preview.completedConfig ?? runtime.config;

    const emitting = inputs.some((input) => input.emit);
    const emittedVouchers =
      inputs.length > 1
        ? `${inputs.length} comprobantes`
        : voucherKind
          ? formatVoucherWithArticle(voucherKind)
          : 'el comprobante';

    const deliveryOptions = {
      batchViewShown: preview.batchViewShown,
      config,
      excluded,
      inputs,
      interactive: !runtime.outputJson && isInteractiveTerminal(),
      records: () => openLocalVoucherRecords(runtime),
      rows: plan.rows,
      output: {
        batch: plan.isBatch,
        environment: runtime.environment,
        outputJson: runtime.outputJson,
        // Cada resultado con su lugar en el archivo, tambien en un lote cortado o con sacados: `results` sigue a
        // `preview.items` uno a uno.
        positions: plan.isBatch
          ? preview.items.map(({ index }) => ({ index, row: rowOf(index, plan.rows), total: plan.total }))
          : undefined,
        previewShown,
        raw: useRaw,
      },
    };

    // Si la base está tomada, después del primer intento el spinner dice que se espera a guardar (diseño 2.6).
    const records = openLocalVoucherRecords(runtime, {
      onWaiting: () => {
        if (spinner) {
          spinner.text = LOCAL_RECORDS_WAITING_TEXT;
        }
      },
    });

    await emitUnlessRepeated(
      {
        // La persona que confirmó la vista previa.
        asks: asksEmission({ items: previewed, modeSource: plan.modeSource, runtime }),
        cleanUp: pendings.cleanUp,
        environment: runtime.environment,
        isBatch: plan.isBatch,
        rows: plan.rows,
        writeNotices: pendings.writeNotices,
      },
      async ({ seenSales, willAsk: asksIfRepeated }) => {
        spinner = runtime.outputJson
          ? null
          : startSpinner(emitting ? `Emitiendo ${emittedVouchers} en ARCA...` : 'Preparando la vista previa...');

        await guardEmission(
          { json: runtime.outputJson, onCut: () => spinner?.stop() },
          (interruption) =>
            emitBilling({
              ...interruption,
              clients: savedClients.touchStore(),
              clock: systemClock,
              gateway: gateways.billing,
              history: gateways.history,
              items: planBillingEmission(preview.items),
              loteId,
              onEmitted: (result) => {
                recordEmission(result);
              },
              pending: pendings.store,
              records,
              runtime: { ...runtime, config },
              savedItems: savedClients.itemStore(),
              scope: { ...plan, excluded },
              seenSales,
            }),
          async (outcome, interruption) => {
            spinner?.stop();

            if (asksIfRepeated(outcome)) {
              return;
            }

            if (!('error' in outcome)) {
              setExitCodeForResults(outcome.results);
            }

            try {
              await deliverBillingOutcome(outcome, { ...deliveryOptions, interruption }, savedClients);
            } catch (error) {
              // Con lo ya emitido a la vista. Un error de la entrega no deja nada pendiente.
              const unsent = 'error' in outcome && error === outcome.error ? (outcome.unsent ?? []) : [];

              await failLeavingPending(error, { ...leaving, unsent, whileAsking: interruption.whileAsking });
            } finally {
              await pendings.writeNotices();
            }

            await writeTaskNotices();
          },
        );
      },
    );
  } catch (error) {
    spinner?.stop();
    throw error;
  }
}
