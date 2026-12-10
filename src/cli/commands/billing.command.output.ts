import { formatBillingResultAsText } from '../../modules/billing/billing.presenter';
import { serializeBillingOutput } from '../../modules/billing/billing.serialize';
import type { BillingExecutionResult } from '../../modules/billing/billing.types.internal';
import { type BatchPosition, formatBatchTitle } from '../../modules/billing/voucher-text';
import { formatPdfOutcomeAsText } from '../../modules/pdf/pdf.presenter';
import { noticePanel, testingBanner, writeTerminalError, writeTerminalJson, writeTerminalOutput } from '../../ui';
import { describeEmittedVouchers, listEmittedVouchers, markEmissionsAnnounced } from '../emitted-vouchers';

function batchPositionOf(
  index: number,
  count: number,
  inBatch: boolean,
  positions: readonly BatchPosition[] | undefined,
): BatchPosition | undefined {
  return positions?.[index] ?? (inBatch ? { index: index + 1, total: count } : undefined);
}

/**
 * Los recuadros de uno o varios resultados. En testing el banner va una sola vez, arriba de todos (no con la vista
 * previa ya mostrada, ni con `banner: false`, cuando lo muestra quien llama).
 */
export function formatBillingOutputs(
  results: BillingExecutionResult[],
  options: {
    readonly banner?: boolean;
    /** Entro un array en `--cargar`: el titulo lleva "· 1 de 1" aunque tenga un solo resultado. */
    readonly batch?: boolean;
    readonly environment: 'produccion' | 'testing';
    /**
     * El lugar en el archivo de cada resultado, alineado con `results`, cuando no es su orden: un lote del que se
     * sacaron comprobantes en la terminal. Sin el, "· 1 de N" cuenta los resultados.
     */
    readonly positions?: readonly BatchPosition[];
    readonly previewShown?: boolean;
    readonly raw: boolean;
  },
): string {
  const inBatch = results.length > 1 || options.batch === true;
  const banner =
    options.banner !== false && options.environment === 'testing' && !options.previewShown && results.length > 0
      ? [testingBanner()]
      : [];

  return [
    ...banner,
    ...results.map((result, index) =>
      formatBillingResultAsText(result, {
        banner: false,
        batchPosition: batchPositionOf(index, results.length, inBatch, options.positions),
        environment: options.environment,
        previewShown: options.previewShown,
        raw: options.raw,
      }),
    ),
  ].join('\n\n');
}

export function writeBillingCommandResults(
  results: BillingExecutionResult[],
  options: {
    /** Entro un array en `--cargar`: el JSON sale como array aunque tenga un solo resultado. */
    readonly batch?: boolean;
    readonly environment: 'produccion' | 'testing';
    readonly outputJson: boolean;
    /** Ver `formatBillingOutputs`: solo en texto, el `--json` no lleva el lugar. */
    readonly positions?: readonly BatchPosition[];
    readonly previewShown?: boolean;
    readonly raw: boolean;
  },
): void {
  if (options.outputJson) {
    writeTerminalJson(serializeBillingOutput(results, { batch: options.batch, raw: options.raw }));

    return;
  }

  writeTerminalOutput(
    formatBillingOutputs(results, {
      batch: options.batch,
      environment: options.environment,
      positions: options.positions,
      previewShown: options.previewShown,
      raw: options.raw,
    }),
  );
}

/**
 * Fallo la entrega de los ya procesados de un lote cortado (por ejemplo, la pregunta del PDF): cuales tienen CAE y con
 * que verlos, para que nadie los vuelva a cargar. Un fallo asincrono de la salida, como el disco lleno, lo
 * dice `reportOutputFailure` al terminar.
 */
export function writePartialResultsFailure(results: readonly BillingExecutionResult[]): void {
  const subject =
    results.length === 1 ? 'del comprobante ya procesado' : `de los ${results.length} comprobantes ya procesados`;
  const lines = [
    `No se pudieron mostrar todos los datos ${subject}.`,
    ...describeEmittedVouchers(listEmittedVouchers(results)),
  ];

  writeTerminalError(() => noticePanel(lines.join('\n'), 'warning'));
  markEmissionsAnnounced();
}

/** En texto el comprobante ya se mostro: solo se agrega lo que paso con el PDF y los avisos nuevos. */
export function writePdfOutcomes(
  before: readonly BillingExecutionResult[],
  after: readonly BillingExecutionResult[],
  /** El lugar en el archivo de cada uno, como en `formatBillingOutputs`. */
  positions?: readonly BatchPosition[],
): void {
  const blocks = after.flatMap((result, index) => {
    const position = batchPositionOf(index, after.length, after.length > 1, positions);
    // Un array de uno no lleva rotulo en el PDF, como siempre; uno solo de un lote mas grande (cortado), si.
    const label =
      position && position.total > 1 ? formatBatchTitle(result.voucherKind.displayName, position) : undefined;
    const newWarnings = (result.warnings ?? []).slice(before[index]?.warnings?.length ?? 0);

    return [
      ...(result.pdf ? [formatPdfOutcomeAsText(result.pdf, label)] : []),
      ...newWarnings.map((warning) => noticePanel(label ? `${label}: ${warning}` : warning, 'warning')),
    ];
  });

  if (blocks.length > 0) {
    writeTerminalOutput(blocks.join('\n'));
  }
}
