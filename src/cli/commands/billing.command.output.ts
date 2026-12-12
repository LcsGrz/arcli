import { formatBillingResultAsText } from '../../modules/billing/billing.presenter';
import { serializeBillingOutput } from '../../modules/billing/billing.serialize';
import type { BillingExecutionResult } from '../../modules/billing/billing.types.internal';
import type { BatchPosition } from '../../modules/billing/voucher-text';
import { formatPdfOutcomeAsText } from '../../modules/pdf/pdf.presenter';
import {
  attentionNoticesPanel,
  testingBanner,
  writeTerminalError,
  writeTerminalJson,
  writeTerminalOutput,
} from '../../ui';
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
    /** El pie de las vistas previas en lugar de "SIN EMITIR" (la vista del lote). */
    readonly previewFooter?: string;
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
        ...(options.previewFooter === undefined ? {} : { previewFooter: options.previewFooter }),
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
  // Dos lineas por grupo (lo emitido y con que verlo): cada grupo, una viñeta.
  const lines = describeEmittedVouchers(listEmittedVouchers(results));
  const notice = {
    items: lines.flatMap((line, index) => (index % 2 === 0 ? [[line, lines[index + 1] ?? ''].join(' ').trim()] : [])),
    text: `No se pudieron mostrar todos los datos ${subject}.`,
  };

  writeTerminalError(() => attentionNoticesPanel('Avisos', [notice]));
  markEmissionsAnnounced();
}

/**
 * En texto el comprobante ya se mostro: solo se agrega lo que paso con el PDF y, debajo, los avisos nuevos en una sola
 * caja. Es el de un comprobante solo o un array de uno: el de un lote de mas de uno va debajo de su recuadro, en el
 * resultado del lote.
 */
export function writePdfOutcomes(
  before: readonly BillingExecutionResult[],
  after: readonly BillingExecutionResult[],
): void {
  const pdfs = after.flatMap((result) => (result.pdf ? [formatPdfOutcomeAsText(result.pdf)] : []));
  const warnings = after.flatMap((result, index) =>
    (result.warnings ?? []).slice(before[index]?.warnings?.length ?? 0),
  );
  const blocks = [...pdfs, ...(warnings.length > 0 ? [attentionNoticesPanel('Avisos', warnings)] : [])];

  if (blocks.length > 0) {
    writeTerminalOutput(blocks.join('\n'));
  }
}
