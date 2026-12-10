import { joinWithAnd } from '../../lib/text/join-with-and';
import { formatIndexRuns } from '../../modules/billing/billing.batch';
import { formatBillingResultAsText } from '../../modules/billing/billing.presenter';
import type { BillingExecutionResult } from '../../modules/billing/billing.types.internal';
import type { BatchPosition } from '../../modules/billing/voucher-text';
import { describeSavedClientUse, hasSavedClientProblem } from '../../modules/clients/client-warnings.presenter';
import { formatPdfOutcomeAsText } from '../../modules/pdf/pdf.presenter';
import { attentionNoticesPanel, sheetPanel, testingBanner, type UiTextColor, writeTerminalOutput } from '../../ui';
import { describeEmittedVouchers, listEmittedVouchers } from '../emitted-vouchers';
import { reviewBatchResult } from '../interactive/batch-review';
import { type DeliveryInterruption, isCutting } from '../interruption';

/*
 * El resultado de un lote de texto (más de un comprobante): arriba un resumen, y cada comprobante con sus avisos y
 * problemas debajo de su recuadro. Si quien emite pasó por la vista previa del lote, se recorre uno por vez con la
 * misma vista; si no (sin terminal, `--emitir`, una señal), sale todo seguido. El `--json` no pasa por acá.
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
  /** Quedó en vista previa: en un lote en que solo algunos dicen `"emitir": true`. No cuenta como procesado. */
  readonly pending?: boolean;
  /** Rechazado, el PDF no se generó, o el receptor no quedó guardado o vinculado como cliente. */
  readonly problem: boolean;
  /**
   * Con avisos: los del comprobante, las observaciones de ARCA (salvo en un rechazado, que ya es un problema), lo del
   * cliente que no es un problema, o que no se guardó en esta computadora.
   */
  readonly warning: boolean;
}

interface BatchResultOptions {
  /** Si una señal corta mientras la vista está abierta: lo que todavía no se escribió (el error de un lote cortado). */
  readonly beforeCut?: () => void;
  /** En testing, el banner arriba del resumen; `false` si ya lo mostró la vista previa del lote. */
  readonly banner: boolean;
  readonly environment: 'produccion' | 'testing';
  /** Los lugares que se sacaron en la vista del lote, en orden. */
  readonly excluded: readonly number[];
  readonly interruption: DeliveryInterruption;
  /** El lugar en el archivo de cada resultado, alineado con `results`. */
  readonly positions: readonly BatchPosition[];
  readonly raw: boolean;
  /**
   * Quien emite pasó por la vista previa del lote en la terminal: el resultado se recorre con la misma vista. Si no,
   * sale todo seguido.
   */
  readonly view: boolean;
}

/**
 * Si el resultado va con resumen: un lote de más de un comprobante con alguno emitido. Un array de uno y un lote solo de
 * vistas previas salen como siempre.
 */
export function showsBatchResult(
  results: readonly BillingExecutionResult[],
  positions: readonly BatchPosition[] | undefined,
): boolean {
  return results.length > 0 && (positions?.[0]?.total ?? 0) > 1 && results.some((result) => !result.dryRun);
}

/** Lo emitido no quedó guardado en la base de comprobantes de esta computadora (el panel de stderr dice por qué). */
function isUnsavedLocally({ localRecord, response }: BillingExecutionResult): boolean {
  return Boolean(response.cae) && (localRecord?.kind === 'failed' || localRecord?.kind === 'skipped');
}

/**
 * Lo de los clientes guardados de un comprobante, para debajo de su recuadro. El que no se intentó guardar porque la
 * base de clientes dejó de poder usarse lo dice acá, y no en el aviso de toda la corrida.
 */
function clientNoticesOf(result: BillingExecutionResult): string[] {
  return [
    ...describeSavedClientUse(result, { skipped: false }),
    ...(result.savedClientSave?.result.kind === 'skipped'
      ? [
          'No se intentó guardar el receptor como cliente: la base de clientes dejó de poder usarse con un comprobante anterior del lote. Lo emitido no cambia.',
        ]
      : []),
  ];
}

function formatBatchResultItem(
  result: BillingExecutionResult,
  position: BatchPosition,
  options: Pick<BatchResultOptions, 'environment' | 'raw'>,
): BatchResultItem {
  const voucher = formatBillingResultAsText(result, {
    banner: false,
    batchPosition: position,
    environment: options.environment,
    raw: options.raw,
    warningsBelow: true,
  });

  if (result.dryRun) {
    return { index: position.index, panel: voucher, pending: true, problem: false, warning: false };
  }

  const clientNotices = clientNoticesOf(result);
  const clientProblem = hasSavedClientProblem(result);
  const rejected = result.response.status === 'rechazado';
  const pdfFailed = result.pdf !== undefined && 'error' in result.pdf;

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
    problem: rejected || pdfFailed || clientProblem,
    warning:
      (result.warnings?.length ?? 0) > 0 ||
      (!rejected && result.response.observaciones.length > 0) ||
      (clientNotices.length > 0 && !clientProblem) ||
      isUnsavedLocally(result),
  };
}

/** `#2, #3 y #5`, con rangos: `#1 a #49`. */
function indexList(indexes: readonly number[]): string {
  return joinWithAnd(formatIndexRuns(indexes));
}

/** `1 tuvo problemas: #2.` o `3 tuvieron problemas: #2, #3 y #5.`; sin ninguno, nada. */
function countLine(indexes: readonly number[], [one, many]: readonly [string, string], what: string): string[] {
  return indexes.length > 0
    ? [`${indexes.length} ${indexes.length === 1 ? one : many} ${what}: ${indexList(indexes)}.`]
    : [];
}

/**
 * El resumen de arriba: cuántos salieron bien, cuántos tuvieron problemas, cuántos tienen avisos, cuántos quedaron sin
 * emitir y cuántos se sacaron, con su lugar en el archivo, y después lo emitido con el comando para verificarlo, que
 * queda en pantalla al cerrar la vista. Las líneas en 0 no van.
 *
 * @internal Exportado para los tests.
 */
export function formatBatchResultSummary(
  items: readonly BatchResultItem[],
  options: {
    readonly emitted: readonly string[];
    readonly excluded: readonly number[];
  },
): string {
  const processed = items.filter(({ pending }) => !pending);
  const ok = processed.filter(({ problem }) => !problem).length;
  const problems = processed.filter(({ problem }) => problem).map(({ index }) => index);
  const warnings = processed.filter(({ warning }) => warning).map(({ index }) => index);
  const lines = [
    ...(ok > 0 ? [`${ok} de ${processed.length} salieron bien.`] : []),
    ...countLine(problems, ['tuvo', 'tuvieron'], 'problemas'),
    ...countLine(warnings, ['tiene', 'tienen'], 'avisos'),
    ...countLine(
      items.filter(({ pending }) => pending).map(({ index }) => index),
      ['quedó', 'quedaron'],
      'sin emitir',
    ),
    ...countLine(options.excluded, ['se sacó', 'se sacaron'], 'del lote'),
    ...(options.emitted.length > 0 ? ['', ...options.emitted] : []),
  ];
  const tone: UiTextColor = problems.length > 0 ? 'danger' : warnings.length > 0 ? 'warning' : 'success';

  return sheetPanel('Resultado del lote', lines, { tone });
}

/**
 * Escribe el resultado de un lote: el banner de testing (si la vista previa no lo mostró) y el resumen arriba; después,
 * la vista del resultado (que se borra al cerrarse: queda el resumen) o cada comprobante seguido. Con una señal (ya
 * llegó, o llega en el eco antes de abrir la vista) no se abre nada: sale todo seguido.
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
    ...(options.banner && options.environment === 'testing' ? [testingBanner()] : []),
    formatBatchResultSummary(items, {
      emitted: describeEmittedVouchers(listEmittedVouchers(results)),
      excluded: options.excluded,
    }),
  ];
  const panels = items.map(({ panel }) => panel);

  // Tras una señal (aunque no haya cortado nada) no se abre: quedaría esperando una tecla de quien quiso cortar.
  if (!options.view || isCutting() || options.interruption.signaled()) {
    writeTerminalOutput([...top, ...panels].join('\n\n'));

    return;
  }

  writeTerminalOutput(top.join('\n\n'));

  // Como la pregunta del PDF: mientras está abierta, Ctrl+C es de la vista y otra señal corta como siempre.
  const opened = await options.interruption.whileAsking(
    async () => {
      await reviewBatchResult({
        items: items.map(({ index, panel, problem, warning }) => ({ index, panel, problem, warning })),
      });

      return true;
    },
    { beforeCut: options.beforeCut },
  );

  if (opened === undefined) {
    writeTerminalOutput(panels.join('\n\n'));
  }
}
