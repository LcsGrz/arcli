import type { Clock } from '../../lib/time/clock';
import {
  type EmissionOutcome,
  emitBatch,
  notifyEmitted,
  type OnEmitted,
  type RetriedPending,
} from '../billing/billing.batch-run';
import { shouldEmit } from '../billing/billing.emit-decision';
import type { EmissionInterruption } from '../billing/emission-interruption';
import type { ClientStore } from '../clients/client-store';
import {
  createClientSaver,
  type EmittedClientSave,
  isVoucherLinkable,
  savedClientLinkOf,
} from '../clients/client-to-save';
import { markSavedClientUse, rememberSavedClientCountry } from '../clients/saved-client-use';
import { createPendingRecorder, pendingAnswerOf, type PendingSaveReport } from '../pending/pending-recorder';
import type { PendingStore } from '../pending/pending-store';
import { verifySent } from '../pending/pending-verification';
import { createRepeatedSaleGuard } from '../pending/repeated-sale';
import { matchVoucher } from '../pending/voucher-match';
import { recordFromExportEmission } from '../vouchers/voucher-record.mapping';
import { createLocalRecorder, type LocalSaveReport, withLocalRecords } from '../vouchers/voucher-record-saving';
import type { VoucherRecordStore } from '../vouchers/voucher-record-store';

import type { ExportEmissionGateway, ExportGateway, ExportPreviewGateway } from './export.gateway';
import { pendingFromExport } from './export.pending';
import { clientDataFromExportResult } from './export.save-client';
import { type ExportRuntime, ExportService, resolveExportNumbers } from './export.service';
import type {
  ExportExecutionResult,
  ExportIssuedVoucher,
  ExportReadSoFar,
  ExportVoucherInput,
  ResolvedExportVoucher,
} from './export.types';

export interface PreviewExportOptions {
  /** El asociado de la nota, si quien llama ya lo consulto: si es el de la entrada, no se consulta de nuevo. */
  readonly associated?: ExportIssuedVoucher;
  readonly clock: Clock;
  /** Ver `ExportServiceOptions.countsTableDeadlines`: el asistente pasa `false`. */
  readonly countsTableDeadlines?: boolean;
  /** Avisos de quien llama (certificado, entrada, flags salteados): van antes que los de la resolucion. */
  readonly extraWarnings?: readonly string[];
  readonly gateway: ExportPreviewGateway;
  readonly input: ExportVoucherInput;
  /** Ver `ExportServiceOptions.namesOptions`: el asistente pasa `false`. */
  readonly namesOptions?: boolean;
  /** Cada vez que lee de ARCA algo que hace falta para dejarlo pendiente si falla (`unsentAfterExportPreview`): todo lo leído. */
  readonly onRead?: (read: ExportReadSoFar) => void;
  /** Ver `ExportServiceOptions.records`. Solo se lee con una nota con asociado. */
  readonly records?: Pick<VoucherRecordStore, 'findByNumber'>;
  readonly runtime: ExportRuntime;
}

export interface ExportPreview {
  readonly preview: ExportExecutionResult;
  /** Lo resuelto contra WSFEX: es lo que se emite, tal cual (ARQ-21). */
  readonly resolved: ResolvedExportVoucher;
  readonly warnings: readonly string[];
}

/** La vista previa de la E y sus notas. Consulta WSFEX, tambien el numero siguiente, pero nunca emite. */
export async function previewExport(options: PreviewExportOptions): Promise<ExportPreview> {
  const { associated, extraWarnings = [], gateway, input, runtime } = options;
  const service = new ExportService({
    clock: options.clock,
    countsTableDeadlines: options.countsTableDeadlines,
    namesOptions: options.namesOptions,
    records: options.records,
  });
  const resolved = await service.resolve(input, gateway, runtime, associated, options.onRead);
  const warnings = [...extraWarnings, ...(resolved.warnings ?? [])];

  const preview = service.preview(resolved, runtime, warnings);

  return { preview: withInputLinks(preview, input), resolved, warnings };
}

/** Lo de la entrada que va en el resultado tal cual: el cliente guardado y lo deprecado que se escribió. */
function withInputLinks(
  result: ExportExecutionResult,
  input: Pick<ExportVoucherInput, 'deprecations' | 'savedClient'>,
): ExportExecutionResult {
  return {
    ...result,
    ...(input.savedClient ? { savedClient: input.savedClient } : {}),
    ...(input.deprecations?.length ? { deprecations: input.deprecations } : {}),
  };
}

export interface EmitExportOptions extends EmissionInterruption, Pick<ExportPreview, 'resolved' | 'warnings'> {
  readonly clock: Clock;
  /**
   * La base de clientes, para anotar el último uso del cliente guardado después del CAE, como en `emitBilling`
   * (CLIENTES-1 PR 3), y el nombre de su país que trajo la tabla de ARCA (sin `findById` y `update`, solo el último
   * uso). Sin base, no se anota nada. Con `create`, `findByDocument` y `list`, guarda el receptor (`--guardar-cliente`)
   * después de guardar el comprobante, como `emitBilling`.
   */
  readonly clients?: Pick<ClientStore, 'touch'> &
    Partial<Pick<ClientStore, 'create' | 'findByDocument' | 'findById' | 'list' | 'update'>>;
  readonly gateway: ExportEmissionGateway;
  /**
   * Con que consultar en ARCA el numero si no contesto claro, como en `emitBilling`, y con que pedir otro si la persona dijo
   * que es otra venta (`seenSales`).
   */
  readonly history?: Pick<ExportGateway, 'getLastRequestId' | 'getLastVoucherNumber' | 'getVoucher'>;
  /**
   * La entrada completa, con la respuesta a "¿Emitimos?" si hubo pregunta: tiene que pedir emitir. En la cola se guarda
   * entera. `savedClient`, el cliente
   * guardado (`--cliente`): va en el resultado, en lo guardado (`cliente_id`) y en el último uso. `saveClient`
   * (`--guardar-cliente`, CLIENTES-1 PR 5): con CAE, se guarda el receptor después de guardar el comprobante y se lo
   * vincula, como en `emitBilling`. `deprecations`, lo deprecado que se escribió: va en el resultado.
   */
  readonly input: ExportVoucherInput;
  /** Apenas ARCA responde. Tambien un rechazo. Ver `OnEmitted`. */
  readonly onEmitted?: OnEmitted<ExportExecutionResult>;
  /** La cola de pendientes, como en `emitBilling`. */
  readonly pending?: PendingStore;
  /** La base de esta computadora (LIBRO-1), como en `emitBilling`: lo que tiene CAE se guarda por wsfex. */
  readonly records?: VoucherRecordStore;
  /** Ya estaba en `pending` y se reintenta, como en `emitBilling`. */
  readonly retried?: RetriedPending;
  readonly runtime: ExportRuntime;
  /** Como en `emitBilling`. */
  readonly seenSales?: readonly string[];
}

/**
 * Los numeros de la vista previa pudo ocuparlos la venta igual que ya salio: si la persona dijo que esta es otra, se piden
 * de nuevo. Los que se escribieron quedan.
 */
async function withFreshNumbers({
  history,
  input,
  resolved,
  seenSales = [],
}: Pick<EmitExportOptions, 'history' | 'input' | 'resolved' | 'seenSales'>): Promise<ResolvedExportVoucher> {
  if (!history || seenSales.length === 0) {
    return resolved;
  }

  const { payload, voucherKind } = resolved;
  const { requestId, voucherNumber } = await resolveExportNumbers(
    { input, pointOfSale: payload.Punto_vta, voucherKind },
    history,
  );

  return { ...resolved, payload: { ...payload, Cbte_nro: voucherNumber, Id: requestId } };
}

/**
 * Emite la E y sus notas, siempre de a una. Como `emitBilling`: nunca tira, el error vuelve como dato. Tambien el de
 * una entrada que no pide emitir, que es de quien llama y no de quien factura.
 */
export async function emitExport(options: EmitExportOptions): Promise<EmissionOutcome<ExportExecutionResult>> {
  const { gateway, history, input, onEmitted, runtime, warnings } = options;
  let resolved: ResolvedExportVoucher;

  try {
    resolved = await withFreshNumbers(options);
  } catch (error) {
    return { error, results: [] };
  }

  const service = new ExportService({ clock: options.clock });
  // Como en `emitBilling`: afuera de la carrera con `abandoned`.
  const recorder = createLocalRecorder(options.records, {
    abandoned: options.abandoned,
    onSaving: options.onSaving,
  });
  const reports = new Map<ExportExecutionResult, LocalSaveReport>();
  const useFailures = new Map<ExportExecutionResult, unknown>();
  const countryFailures = new Map<ExportExecutionResult, unknown>();
  const pendingReports = new Map<ExportExecutionResult, PendingSaveReport>();
  const pending = options.pending && {
    answerOf: ({ payload, response }: ExportExecutionResult) => pendingAnswerOf(response, payload.Cbte_nro),
    onReport: (result: ExportExecutionResult, report: PendingSaveReport) => pendingReports.set(result, report),
    recorder: createPendingRecorder(options.pending, options),
    retried: options.retried,
  };
  const saveClient = createClientSaver(
    { clients: options.clients, vouchers: options.records },
    { abandoned: options.abandoned, onSaving: options.onSaving },
  );
  const clientSaves = new Map<ExportExecutionResult, EmittedClientSave>();
  const guard =
    options.pending && history && !options.retried
      ? createRepeatedSaleGuard({
          ...options,
          emisor: runtime.config.emisor,
          exportHistory: history,
          history: undefined,
          recorder,
          seen: options.seenSales,
          store: options.pending,
        })
      : undefined;

  const outcome = await emitBatch<{ readonly index: number }, ExportExecutionResult>({
    emit: async (_item, _position, beforeSending, saveBeforeSending) => {
      if (!shouldEmit(input)) {
        throw new Error('emitExport recibió una entrada que no pide emitir.');
      }

      const result = await service.execute({
        beforeSending,
        gateway,
        resolved,
        runtime,
        saveBeforeSending: (request) => saveBeforeSending(() => pendingFromExport(input, resolved), request),
        warnings,
      });

      return withInputLinks(result, input);
    },
    interruption: options,
    isIssued: ({ response }) => Boolean(response.cae),
    items: [{ index: 1 }],
    onAnswered: async (_item, result, position) => {
      await notifyEmitted(onEmitted, result, position);

      const { cae } = result.response;
      const report = await recorder.save(() =>
        recordFromExportEmission(result, { clienteId: input.savedClient?.id, emisor: runtime.config.emisor }),
      );

      if (report) {
        reports.set(result, report);
      }

      // `--guardar-cliente` (CLIENTES-1 PR 5): con CAE y con el comprobante ya guardado, que se vincula por su CAE.
      const { saveClient: toSave } = input;

      if (toSave && cae) {
        clientSaves.set(
          result,
          isVoucherLinkable(report)
            ? await saveClient(() => clientDataFromExportResult(result, { alias: toSave.alias }), cae)
            : { result: { kind: 'voucher-not-saved' } },
        );
      }

      const useFailure = await markSavedClientUse(options.clients, input.savedClient, cae);

      if (useFailure !== undefined) {
        useFailures.set(result, useFailure);
      }

      const countryFailure = await rememberSavedClientCountry(options.clients, input.savedClient, result.response.cae, {
        code: result.payload.Dst_cmp,
        name: result.display.countryName,
      });

      if (countryFailure !== undefined) {
        countryFailures.set(result, countryFailure);
      }
    },
    pending,
    repeated: guard && {
      check: () => guard.check([{ index: 1, request: resolved.payload }]),
      environment: runtime.environment,
      recheck: ({ index }, request, onlyThis) => guard.recheck(index, request, onlyThis),
    },
    scope: { isBatch: false, total: 1 },
    verify:
      history &&
      (async (_item, { notice, queued }) => {
        const { payload } = resolved;
        const previous = options.retried?.pending.solicitud;
        const { confirmed, ...check } = await verifySent({
          abandoned: options.abandoned,
          cancellable: options.cancellable,
          find: () =>
            history.getVoucher({
              arcaType: payload.Cbte_Tipo,
              number: payload.Cbte_nro,
              pointOfSale: payload.Punto_vta,
            }),
          match: (arca) =>
            matchVoucher({
              arca,
              resent: previous && { previousId: 'Id' in previous ? previous.Id : undefined },
              sent: payload,
              service: 'wsfex',
            }),
          queued,
        });

        if (!confirmed) {
          return check;
        }

        const { cae, unidentifiedReceiver, voucher } = confirmed;
        const result = service.confirmedResult(
          { resolved, runtime, warnings },
          { cae, notice: notice(unidentifiedReceiver), voucher },
        );

        return { confirmed: withInputLinks(result, input) };
      }),
  });

  return {
    // Sin `unsent`: los numeros ya se pidieron en la vista previa, asi que lo unico que habla con ARCA es la llamada que
    // emite (`unsentAfterExportPreview`).
    ...('error' in outcome ? { error: outcome.error, ...(outcome.repeated && { repeated: outcome.repeated }) } : {}),
    results: withLocalRecords(outcome.results, reports, pendingReports).map((result, position) => {
      const answered = outcome.results[position]!;
      const useFailure = useFailures.get(answered);
      const countryFailure = countryFailures.get(answered);
      const clientSave = clientSaves.get(answered);
      const link = savedClientLinkOf(clientSave);

      if (useFailure === undefined && countryFailure === undefined && clientSave === undefined) {
        return result;
      }

      return {
        ...result,
        ...(link ? { savedClient: link } : {}),
        ...(clientSave ? { savedClientSave: clientSave } : {}),
        ...(useFailure === undefined ? {} : { savedClientUseFailed: useFailure }),
        ...(countryFailure === undefined ? {} : { savedClientCountryFailed: countryFailure }),
      };
    }),
  };
}
