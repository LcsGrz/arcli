import { joinWithAnd } from '../../lib/text/join-with-and';
import { formatIndexRuns } from '../../modules/billing/billing.batch';
import { formatBillingResultAsText } from '../../modules/billing/billing.presenter';
import type { BillingExecutionResult } from '../../modules/billing/billing.types.internal';
import type { BatchPosition } from '../../modules/billing/voucher-text';
import { describeSavedClientUse, hasSavedClientProblem } from '../../modules/clients/client-warnings.presenter';
import { formatPdfOutcomeAsText } from '../../modules/pdf/pdf.presenter';
import { attentionNoticesPanel, sheetPanel, testingBanner, type UiTextColor, writeTerminalOutput } from '../../ui';
import { reviewBatchResult } from '../interactive/batch-review';

/*
 * El resultado de un lote de texto (más de un comprobante): arriba un resumen, y cada comprobante con sus avisos y
 * problemas debajo de su recuadro. En la terminal se recorre uno por vez, con la vista del lote; sin terminal, sale
 * todo seguido. El `--json` no pasa por acá.
 */

/**
 * Un comprobante del resultado: su recuadro con lo de debajo, y cómo cuenta en el resumen.
 *
 * @internal Exportado para los tests.
 */
export interface BatchResultItem {
  /** Su lugar en el archivo, desde 1. */
  readonly index: number;
  readonly panel: string;
  /** Rechazado, el PDF no se generó, o el receptor no quedó guardado o vinculado como cliente. */
  readonly problem: boolean;
  /** Con avisos: los del comprobante, las observaciones de ARCA o lo del cliente que no es un problema. */
  readonly warning: boolean;
}

export interface BatchResultOptions {
  readonly environment: 'produccion' | 'testing';
  /** Los lugares que se sacaron en la vista del lote, en orden. */
  readonly excluded: readonly number[];
  /** Con una terminal: el resultado se recorre en la vista del lote. */
  readonly interactive: boolean;
  /** El lugar en el archivo de cada resultado, alineado con `results`. */
  readonly positions: readonly BatchPosition[];
  readonly raw: boolean;
}

/**
 * Si el resultado va con resumen: un lote de más de un comprobante, emitido. Un array de uno y una vista previa salen
 * como siempre.
 */
export function showsBatchResult(
  results: readonly BillingExecutionResult[],
  positions: readonly BatchPosition[] | undefined,
): boolean {
  return results.length > 0 && (positions?.[0]?.total ?? 0) > 1 && results.every((result) => !result.dryRun);
}

function formatBatchResultItem(
  result: BillingExecutionResult,
  position: BatchPosition,
  options: Pick<BatchResultOptions, 'environment' | 'raw'>,
): BatchResultItem {
  const clientNotices = describeSavedClientUse(result, { skipped: false });
  const clientProblem = hasSavedClientProblem(result);
  const pdfFailed = result.pdf !== undefined && 'error' in result.pdf;
  const voucher = formatBillingResultAsText(result, {
    banner: false,
    batchPosition: position,
    environment: options.environment,
    raw: options.raw,
    warningsBelow: true,
  });

  return {
    index: position.index,
    panel: [
      voucher,
      ...(result.pdf ? [formatPdfOutcomeAsText(result.pdf)] : []),
      ...(clientNotices.length > 0
        ? [
            attentionNoticesPanel(
              'Datos locales',
              clientNotices.map((text) => ({ text })),
            ),
          ]
        : []),
    ].join('\n\n'),
    problem: result.response.status === 'rechazado' || pdfFailed || clientProblem,
    warning:
      (result.warnings?.length ?? 0) > 0 ||
      result.response.observaciones.length > 0 ||
      (clientNotices.length > 0 && !clientProblem),
  };
}

/** `#2, #3 y #5`, con rangos: `#1 a #49`. */
function indexList(indexes: readonly number[]): string {
  return joinWithAnd(formatIndexRuns(indexes));
}

/**
 * El resumen de arriba: cuántos salieron bien, cuántos tuvieron problemas, cuántos tienen avisos y cuántos se sacaron,
 * con su lugar en el archivo. Las líneas en 0 no van.
 *
 * @internal Exportado para los tests.
 */
export function formatBatchResultSummary(items: readonly BatchResultItem[], excluded: readonly number[]): string {
  const ok = items.filter(({ problem }) => !problem).length;
  const problems = items.filter(({ problem }) => problem).map(({ index }) => index);
  const warnings = items.filter(({ warning }) => warning).map(({ index }) => index);
  const lines = [
    ...(ok > 0 ? [`${ok} de ${items.length} salieron bien.`] : []),
    ...(problems.length > 0
      ? [`${problems.length} ${problems.length === 1 ? 'tuvo' : 'tuvieron'} problemas: ${indexList(problems)}.`]
      : []),
    ...(warnings.length > 0
      ? [`${warnings.length} ${warnings.length === 1 ? 'tiene' : 'tienen'} avisos: ${indexList(warnings)}.`]
      : []),
    ...(excluded.length > 0
      ? [`${excluded.length} ${excluded.length === 1 ? 'se sacó' : 'se sacaron'} del lote: ${indexList(excluded)}.`]
      : []),
  ];
  const tone: UiTextColor = problems.length > 0 ? 'danger' : warnings.length > 0 ? 'warning' : 'success';

  return sheetPanel('Resultado del lote', lines, { tone });
}

/**
 * Escribe el resultado de un lote: el banner de testing una sola vez y el resumen arriba; después, en la terminal, la
 * vista del resultado (que se borra al cerrarse: queda el resumen) y, sin terminal, cada comprobante seguido.
 */
export async function writeBatchResult(
  results: readonly BillingExecutionResult[],
  options: BatchResultOptions,
): Promise<void> {
  const items = results.flatMap((result, position) => {
    const batchPosition = options.positions[position];

    return batchPosition ? [formatBatchResultItem(result, batchPosition, options)] : [];
  });
  const top = [
    ...(options.environment === 'testing' ? [testingBanner()] : []),
    formatBatchResultSummary(items, options.excluded),
  ];

  if (!options.interactive) {
    writeTerminalOutput([...top, ...items.map(({ panel }) => panel)].join('\n\n'));

    return;
  }

  writeTerminalOutput(top.join('\n\n'));
  await reviewBatchResult({ items: items.map(({ index, panel, problem }) => ({ index, panel, problem })) });
}
