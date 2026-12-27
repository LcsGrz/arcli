import type { Command } from 'commander';

import { toBatchItemError } from '../../modules/billing/billing.batch';
import { buildVoucherReview, isEnvironmentError, type VoucherReview } from '../../modules/billing/voucher-review';
import { EXPORT_VOUCHER_KIND, type ExportVoucherKind, isExportNote } from '../../modules/catalog/export-kinds';
import { formatVoucherWithArticle } from '../../modules/catalog/voucher-names';
import { deliveryPanels } from '../../modules/email/email-outcome.presenter';
import { emitExport, previewExport } from '../../modules/export/export.emission';
import type { ExportGateway } from '../../modules/export/export.gateway';
import {
  assertSchedulableExport,
  scheduledFromExport,
  unsentAfterExportPreview,
} from '../../modules/export/export.pending';
import { formatExportResultAsText } from '../../modules/export/export.presenter';
import { serializeExportResult } from '../../modules/export/export.serialize';
import type { ExportExecutionResult, ExportReadSoFar } from '../../modules/export/export.types';
import { localSaveOfExport } from '../../modules/local-data/local-save.presenter';
import { resolvePdfAfterConfirmation } from '../../modules/pdf/pdf-decision';
import { missingIssuerWarning } from '../../modules/pdf/pdf-issuer-warning';
import { systemClock } from '../../services/time/system-clock';
import { writeTerminalJson, writeTerminalOutput } from '../../ui';
import { type CliArcaRuntime, exportCertificateWarnings, resolveArcaRuntime } from '../arca-runtime';
import { formatEmissionQuestion } from '../emission-texts';
import { recordExportEmission, recordFailedExportPdf } from '../emitted-vouchers';
import { createExportVoucherGateway } from '../export-voucher-gateway';
import { getGlobalOptions } from '../global-options';
import { createEmissionIssuer } from '../interactive/issuer';
import { isInteractiveTerminal } from '../interactive-terminal';
import { guardEmission } from '../interruption';
import { failLeavingPending } from '../leave-pending';
import { savedClientsAccess, writeSavedClientNotices } from '../local-clients';
import {
  LOCAL_RECORDS_BUSY_TEXT,
  LOCAL_RECORDS_WAITING_TEXT,
  openLocalPendings,
  openLocalVoucherRecords,
  withLocalSaveWarnings,
  writeLocalSaveNotices,
  writeLocalSaveNoticesAfterJson,
} from '../local-records';
import { emitUnlessRepeated } from '../repeated-sale';
import { savedWarningsFor } from '../saved-warnings';
import { scheduleVoucher } from '../schedule';
import { writeTaskNotices } from '../scheduled-task';
import { startSpinner } from '../spinner';
import { voucherEmailWarner } from '../voucher-email';

import { interruptiblePdfSteps } from './billing.command.pdf';
import { REJECTED_EXIT_CODE } from './billing.command.shared';
import { confirmEmissionOrNotify } from './confirm-emission';
import { loadExportCommandPlan, loadExportReviewPlan } from './export.command.parser';
import { attachExportPdf } from './export.command.pdf';
import { assertLeavePendingApplies, readLeavePendingFlag, willAskToEmit } from './leave-pending-flag';
import { readReviewFlag } from './review-flag';
import { asksToSchedule, readScheduleFlag } from './schedule-flag';
import { configToEmail } from './scheduled-email';
import { writeVoucherReview } from './voucher-review.output';

function writeExportResult(
  result: ExportExecutionResult,
  options: {
    readonly environment: 'produccion' | 'testing';
    readonly outputJson: boolean;
    readonly previewShown: boolean;
    readonly raw: boolean;
  },
): void {
  if (options.outputJson) {
    writeTerminalJson(serializeExportResult(result, { raw: options.raw }));

    return;
  }

  writeTerminalOutput(
    formatExportResultAsText(result, {
      environment: options.environment,
      previewShown: options.previewShown,
      raw: options.raw,
    }),
  );
}

export interface ExportCommandOptions {
  /** Avisos que arma quien llama, como los flags de A, B y C salteados en `arcli factura e`. */
  readonly extraWarnings?: readonly string[];
  /** Factura, nota de debito o nota de credito E. Sin esto, factura. */
  readonly voucherKind?: ExportVoucherKind;
}

/** Lo que el comando toma de afuera: en los tests, una config y un WSFEX falsos. */
export interface ExportCommandDependencies {
  readonly createGateway: (runtime: CliArcaRuntime) => ExportGateway;
  readonly resolveRuntime: typeof resolveArcaRuntime;
}

const DEFAULT_DEPENDENCIES: ExportCommandDependencies = {
  createGateway: createExportVoucherGateway,
  resolveRuntime: resolveArcaRuntime,
};

/** La base de la vista previa, por los textos del asociado de una nota: si está tomada, el spinner lo dice. */
const previewRecords = (runtime: CliArcaRuntime, spinner: ReturnType<typeof startSpinner>) =>
  openLocalVoucherRecords(runtime, {
    onWaiting: () => {
      if (spinner) {
        spinner.text = LOCAL_RECORDS_BUSY_TEXT;
      }
    },
  });

/**
 * `--revisar` en la E y sus notas: la misma vista previa que antes de emitir (las reglas de la E y lo que consulta en
 * WSFEX), sin emitir ni preguntar. La E es siempre un comprobante: la revisión tiene uno, con el índice 1.
 */
async function reviewExportCommand(
  command: Command,
  options: Pick<ExportCommandDependencies, 'createGateway'> & {
    readonly extraWarnings?: readonly string[];
    readonly runtime: CliArcaRuntime;
    readonly savedClients: ReturnType<typeof savedClientsAccess>;
    readonly voucherKind: ExportVoucherKind;
  },
): Promise<void> {
  const { runtime, savedClients, voucherKind } = options;
  const loaded = await loadExportReviewPlan(
    command,
    { defaultEmit: runtime.config.output.emitirPorDefecto, emitterCuit: runtime.cuit, voucherKind },
    savedClients.find,
    savedClients,
  );
  // El aviso del certificado no es del comprobante: va una vez arriba (en texto ya salió aparte).
  const generalWarnings = exportCertificateWarnings(runtime);
  const output = { batch: false, environment: runtime.environment, outputJson: runtime.outputJson };
  // Como un item de un lote de A, B o C: lo que falla del comprobante o de su vista previa es su error.
  const failed = (error: unknown) =>
    buildVoucherReview({ errors: [toBatchItemError(1, error)], generalWarnings, valid: [] });

  if ('error' in loaded) {
    writeVoucherReview(failed(loaded.error), output);

    return;
  }

  const spinner = runtime.outputJson ? null : startSpinner('Consultando WSFEX...');
  let review: VoucherReview;

  try {
    const { preview } = await previewExport({
      clock: systemClock,
      extraWarnings: [
        ...loaded.plan.warnings,
        ...(options.extraWarnings ?? []),
        ...voucherEmailWarner(runtime.config)(loaded.plan.input, true),
      ],
      gateway: options.createGateway(runtime),
      input: loaded.plan.input,
      savedWarnings: savedWarningsFor(runtime),
      records: previewRecords(runtime, spinner),
      runtime,
    });

    review = buildVoucherReview({
      errors: [],
      generalWarnings,
      valid: [{ index: 1, warnings: preview.warnings ?? [] }],
    });
  } catch (error) {
    // Lo del entorno (WSAA, red, servicio no autorizado, certificado) corta con su error, como en A, B y C.
    if (isEnvironmentError(error)) {
      throw error;
    }

    review = failed(error);
  } finally {
    spinner?.stop();
  }

  writeVoucherReview(review, output);
}

/**
 * Un comprobante por ejecucion: resuelve el payload contra WSFEX, muestra la vista previa si corresponde,
 * emite y, si hay CAE, genera el PDF.
 */
export async function executeExportCommand(
  command: Command,
  options: ExportCommandOptions = {},
  dependencies: ExportCommandDependencies = DEFAULT_DEPENDENCIES,
): Promise<void> {
  const globalOptions = getGlobalOptions(command);
  let spinner: ReturnType<typeof startSpinner> = null;

  try {
    // Antes de leer nada: con un flag de emisión es un error de entrada.
    const reviewing = readReviewFlag(command);
    const leavesPending = readLeavePendingFlag(command);
    const voucherKind = options.voucherKind ?? EXPORT_VOUCHER_KIND;
    const schedule = readScheduleFlag(command, isExportNote(voucherKind));
    const clock = schedule?.clock ?? systemClock;
    const runtime = dependencies.resolveRuntime(globalOptions, { service: 'wsfex' });
    // La base de clientes se abre solo con `--cliente` o `--guardar-cliente` (o sus claves de `--cargar`, CLIENTES-1), o
    // con un ítem guardado.
    const savedClients = savedClientsAccess(runtime.config, { quiet: runtime.outputJson });

    if (reviewing) {
      await reviewExportCommand(command, {
        ...dependencies,
        extraWarnings: options.extraWarnings,
        runtime,
        savedClients,
        voucherKind,
      });

      return;
    }

    const plan = await loadExportCommandPlan(
      command,
      { defaultEmit: runtime.config.output.emitirPorDefecto, emitterCuit: runtime.cuit, voucherKind },
      savedClients.find,
      savedClients,
      clock,
    );
    const schedulesAsking =
      schedule &&
      asksToSchedule({ emit: plan.input.emit, isBatch: false, modeSource: plan.modeSource }, runtime.outputJson);

    if (schedule) {
      assertSchedulableExport(plan.input, schedule.repeats);
    }

    const emailConfig = schedule ? await configToEmail(runtime, plan.input) : runtime.config;

    const useRaw = typeof globalOptions.bruto === 'boolean' ? globalOptions.bruto : runtime.outputRaw;
    const interactive = !runtime.outputJson && isInteractiveTerminal();

    // Sin flags de emision y con terminal hay alguien que confirme; si no, lo que falta del emisor se avisa.
    const asks = !plan.input.emit && willAskToEmit(plan.modeSource, runtime.outputJson);

    assertLeavePendingApplies(leavesPending, plan.input.emit || asks);

    const pendings = openLocalPendings(runtime);
    const gateway = dependencies.createGateway(runtime);
    const issuerWarning = asks || schedule ? undefined : missingIssuerWarning(runtime.config, plan.input.pdf);

    spinner = runtime.outputJson ? null : startSpinner('Consultando WSFEX...');

    let read: ExportReadSoFar = {};

    const { preview, resolved, warnings } = await previewExport({
      clock,
      // Los avisos de la resolucion (por ejemplo, la cotizacion de un dia anterior) van despues de estos.
      extraWarnings: [
        ...exportCertificateWarnings(runtime),
        ...plan.warnings,
        ...(options.extraWarnings ?? []),
        ...(issuerWarning ? [issuerWarning] : []),
        ...voucherEmailWarner(emailConfig)(plan.input, plan.input.emit || asks),
      ],
      gateway,
      input: plan.input,
      officialRate: schedule?.officialRate,
      savedWarnings: savedWarningsFor(runtime),
      onRead: (soFar) => {
        read = soFar;
      },
      records: previewRecords(runtime, spinner),
      runtime,
    }).catch((error: unknown) => {
      spinner?.stop();

      if (schedule) {
        throw error;
      }

      return failLeavingPending(error, {
        environment: runtime.environment,
        flag: leavesPending,
        interactive,
        isArray: false,
        isBatch: false,
        json: runtime.outputJson,
        pendings,
        ...(plan.input.emit || asks
          ? unsentAfterExportPreview({ config: runtime.config, error, input: plan.input, now: systemClock.now(), read })
          : { unsent: [] }),
      });
    });

    spinner?.stop();
    spinner = null;

    if (schedule && schedulesAsking !== undefined) {
      await scheduleVoucher({
        asks: schedulesAsking,
        pending: scheduledFromExport(plan.input, resolved, { now: clock.now(), repeats: schedule.repeats }),
        preview: {
          json: () => serializeExportResult(preview, { raw: useRaw }),
          text: () => formatExportResultAsText(preview, { environment: runtime.environment, raw: useRaw }),
          warnings: preview.warnings,
        },
        runtime,
      });

      return;
    }

    let previewShown = false;
    let { input } = plan;
    let { config } = runtime;

    if (!plan.input.emit) {
      // Sin flags de emision y con terminal: se muestra la vista previa y se pregunta. Con --json o sin
      // terminal nadie puede responder, asi que queda en vista previa.
      if (!asks) {
        writeExportResult(preview, {
          environment: runtime.environment,
          outputJson: runtime.outputJson,
          previewShown: false,
          raw: useRaw,
        });

        return;
      }

      writeTerminalOutput(formatExportResultAsText(preview, { environment: runtime.environment, raw: useRaw }));

      // Esc cuenta como no, igual que en A, B y C. Si ningun flag decidio el PDF, la pregunta tambien lo decide.
      const issuer = createEmissionIssuer(runtime.config, [plan.input]);
      const choice = await confirmEmissionOrNotify(
        formatEmissionQuestion(formatVoucherWithArticle(voucherKind), runtime.environment),
        issuer,
      );

      if (!choice) {
        return;
      }

      input = { ...plan.input, emit: true, pdf: resolvePdfAfterConfirmation(plan.input.pdf, choice) };
      previewShown = true;
      config = issuer.config();
    }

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
        asks,
        cleanUp: pendings.cleanUp,
        environment: runtime.environment,
        isBatch: false,
        writeNotices: pendings.writeNotices,
      },
      async ({ seenSales, willAsk }) => {
        spinner = runtime.outputJson
          ? null
          : startSpinner(`Emitiendo ${formatVoucherWithArticle(voucherKind)} en ARCA...`);

        await guardEmission(
          { json: runtime.outputJson, onCut: () => spinner?.stop() },
          (interruption) =>
            emitExport({
              ...interruption,
              clients: savedClients.touchStore(),
              clock: systemClock,
              gateway,
              history: gateway,
              input,
              onEmitted: (result) => {
                recordExportEmission(result);
              },
              pending: pendings.store,
              records,
              resolved,
              runtime: { ...runtime, config },
              savedItems: savedClients.itemStore(),
              seenSales,
              warnings,
            }),
          async (outcome, interruption) => {
            spinner?.stop();

            if (willAsk(outcome)) {
              return;
            }

            if ('error' in outcome) {
              // Como en A, B y C: lo que no se pudo anotar del cliente guardado se avisa antes del error.
              await writeSavedClientNotices(outcome.results, savedClients, runtime.outputJson);
              await pendings.writeNotices();

              throw outcome.error;
            }

            const [emitted] = outcome.results;

            // Se emite un solo comprobante y, sin error, su resultado siempre esta.
            if (!emitted) {
              throw new Error('La emisión de la factura E terminó sin resultado.');
            }

            const save = localSaveOfExport(emitted);
            // En JSON, lo que pasó al guardar va también en `avisos`.
            const result = runtime.outputJson ? withLocalSaveWarnings(emitted, save) : emitted;
            const outputOptions = {
              environment: runtime.environment,
              outputJson: runtime.outputJson,
              previewShown,
              raw: useRaw,
            };

            if (result.response.status === 'rechazado') {
              process.exitCode = REJECTED_EXIT_CODE;
            }

            // Como en A, B y C: en JSON el PDF va dentro del mismo resultado; en texto primero se ve el CAE.
            if (!runtime.outputJson) {
              writeExportResult(result, outputOptions);
              writeLocalSaveNotices([save]);
            }

            const withPdf = await attachExportPdf(
              result,
              { config, input, interactive, records: () => openLocalVoucherRecords(runtime) },
              interruptiblePdfSteps(interruption),
            );

            recordFailedExportPdf(withPdf);

            if (runtime.outputJson) {
              writeExportResult(withPdf, outputOptions);
              await writeLocalSaveNoticesAfterJson([save]);
            } else if (withPdf.pdf) {
              writeTerminalOutput(deliveryPanels(withPdf).join('\n'));
            }

            await writeSavedClientNotices([emitted], savedClients, runtime.outputJson);
            await pendings.writeNotices();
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
