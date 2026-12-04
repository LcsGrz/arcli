import type { Clock } from '../../lib/time/clock';
import { type EmissionOutcome, emitBatch, notifyEmitted, type OnEmitted } from '../billing/billing.batch-run';
import { shouldEmit } from '../billing/billing.emit-decision';
import type { EmissionInterruption } from '../billing/emission-interruption';
import type { ClientStore } from '../clients/client-store';
import { markSavedClientUse } from '../clients/saved-client-use';
import { recordFromExportEmission } from '../vouchers/voucher-record.mapping';
import { createLocalRecorder, type LocalSaveReport, withLocalRecords } from '../vouchers/voucher-record-saving';
import type { VoucherRecordStore } from '../vouchers/voucher-record-store';

import type { ExportEmissionGateway, ExportPreviewGateway } from './export.gateway';
import { type ExportRuntime, ExportService } from './export.service';
import type {
  ExportExecutionResult,
  ExportIssuedVoucher,
  ExportVoucherInput,
  ResolvedExportVoucher,
} from './export.types';

export interface PreviewExportOptions {
  /** El asociado de la nota, si quien llama ya lo consulto: si es el de la entrada, no se consulta de nuevo. */
  readonly associated?: ExportIssuedVoucher;
  readonly clock: Clock;
  /** Avisos de quien llama (certificado, entrada, flags salteados): van antes que los de la resolucion. */
  readonly extraWarnings?: readonly string[];
  readonly gateway: ExportPreviewGateway;
  readonly input: ExportVoucherInput;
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
  const service = new ExportService({ clock: options.clock });
  const resolved = await service.resolve(input, gateway, runtime, associated);
  const warnings = [...extraWarnings, ...(resolved.warnings ?? [])];

  const preview = service.preview(resolved, runtime, warnings);

  return { preview: input.savedClient ? { ...preview, savedClient: input.savedClient } : preview, resolved, warnings };
}

export interface EmitExportOptions extends EmissionInterruption, Pick<ExportPreview, 'resolved' | 'warnings'> {
  readonly clock: Clock;
  /**
   * La base de clientes, para anotar el último uso del cliente guardado después del CAE, como en `emitBilling`
   * (CLIENTES-1 PR 3). Sin base, no se anota.
   */
  readonly clients?: Pick<ClientStore, 'touch'>;
  readonly gateway: ExportEmissionGateway;
  /**
   * La entrada con la respuesta a "¿Emitimos?", si hubo pregunta: tiene que pedir emitir. `savedClient`, el cliente
   * guardado (`--cliente`): va en el resultado, en lo guardado (`cliente_id`) y en el último uso.
   */
  readonly input: Pick<ExportVoucherInput, 'emit' | 'savedClient'>;
  /** Apenas ARCA responde. Tambien un rechazo. Ver `OnEmitted`. */
  readonly onEmitted?: OnEmitted<ExportExecutionResult>;
  /** La base de esta computadora (LIBRO-1), como en `emitBilling`: lo que tiene CAE se guarda por wsfex. */
  readonly records?: VoucherRecordStore;
  readonly runtime: ExportRuntime;
}

/**
 * Emite la E y sus notas, siempre de a una. Como `emitBilling`: nunca tira, el error vuelve como dato. Tambien el de
 * una entrada que no pide emitir, que es de quien llama y no de quien factura.
 */
export async function emitExport(options: EmitExportOptions): Promise<EmissionOutcome<ExportExecutionResult>> {
  const { gateway, input, onEmitted, resolved, runtime, warnings } = options;
  const service = new ExportService({ clock: options.clock });
  // Como en `emitBilling`: afuera de la carrera con `abandoned`.
  const recorder = createLocalRecorder(options.records, {
    abandoned: options.abandoned,
    onSaving: options.onSaving,
  });
  const reports = new Map<ExportExecutionResult, LocalSaveReport>();
  const useFailures = new Map<ExportExecutionResult, unknown>();

  const outcome = await emitBatch({
    emit: async (_item, _position, beforeSending) => {
      if (!shouldEmit(input)) {
        throw new Error('emitExport recibió una entrada que no pide emitir.');
      }

      const result = await service.execute({ beforeSending, gateway, resolved, runtime, warnings });

      return input.savedClient ? { ...result, savedClient: input.savedClient } : result;
    },
    interruption: options,
    items: [{ index: 1 }],
    onAnswered: async (_item, result, position) => {
      await notifyEmitted(onEmitted, result, position);

      const report = await recorder.save(() => recordFromExportEmission(result, { clienteId: input.savedClient?.id }));

      if (report) {
        reports.set(result, report);
      }

      const useFailure = await markSavedClientUse(options.clients, input.savedClient, result.response.cae);

      if (useFailure !== undefined) {
        useFailures.set(result, useFailure);
      }
    },
    scope: { isBatch: false, total: 1 },
  });

  return {
    ...outcome,
    results: withLocalRecords(outcome.results, reports).map((result, position) => {
      const failure = useFailures.get(outcome.results[position]!);

      return failure === undefined ? result : { ...result, savedClientUseFailed: failure };
    }),
  };
}
