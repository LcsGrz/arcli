import {
  type ReviewedVoucher,
  reviewHasErrors,
  serializeVoucherReview,
  type VoucherReview,
} from '../../modules/billing/voucher-review';
import { checklistPanel, toneText, uiSymbol, type UiTextColor, writeTerminalJson, writeTerminalOutput } from '../../ui';

import { countLine, withBlankLines } from './billing.command.batch-result';

/** Con errores, el exit code de un lote inválido (`BATCH_VALIDATION_ERROR`): el informe ya está en stdout. */
const REVIEW_ERRORS_EXIT_CODE = 1;

/** Corrido bajo el índice: una línea larga sigue alineada al texto. */
const indent = (text: string) => `    ${text}`;

/**
 * `#2 ✕ INPUT_VALIDATION_ERROR` y, debajo, el mensaje y su sugerencia; con avisos, `#2 ● Avisos` y cada uno. El ícono,
 * el del resultado del lote en ese estado.
 */
function describeItem(item: ReviewedVoucher, labelWidth: number): string[] {
  const label = `#${item.index}`.padEnd(labelWidth);

  if (item.state === 'valido') {
    return [];
  }

  if (item.state === 'con-errores') {
    return item.errors.flatMap((error) => [
      `${label}  ${toneText(uiSymbol('batchProblem'), 'danger')}  ${toneText(error.code, 'danger')}`,
      indent(error.message),
      ...(error.suggestion ? [indent(`${toneText('Sugerencia:', 'warning')} ${error.suggestion}`)] : []),
    ]);
  }

  return [
    `${label}  ${toneText(uiSymbol('batchKept'), 'warning')}  ${toneText(item.warnings.length === 1 ? 'Aviso' : 'Avisos', 'warning')}`,
    ...item.warnings.map(indent),
  ];
}

/**
 * La revisión en texto: arriba el resumen (válidos, con avisos, con errores, con su lugar en el archivo), después lo
 * de cada comprobante que no es válido y al pie el veredicto. Los válidos no se listan: ya los cuenta el resumen.
 */
function formatVoucherReviewAsText(review: VoucherReview, options: { readonly batch: boolean }): string {
  const { summary } = review;
  const total = review.items.length;
  const valid = summary.valido.length;
  const hasErrors = reviewHasErrors(review);
  const tone: UiTextColor = hasErrors ? 'danger' : summary['con-avisos'].length > 0 ? 'warning' : 'success';
  const footer = hasErrors
    ? 'Corregí los errores antes de emitir'
    : summary['con-avisos'].length > 0
      ? 'Revisá los avisos antes de emitir'
      : 'Todo listo para emitir';
  // Los íconos en una columna, también con `#10`.
  const labelWidth = Math.max(
    0,
    ...review.items.filter(({ state }) => state !== 'valido').map(({ index }) => `#${index}`.length),
  );
  const lines = withBlankLines([
    [
      ...(valid > 0 ? [`${valid} de ${total} ${valid === 1 ? 'es válido' : 'son válidos'}.`] : []),
      ...countLine(summary['con-avisos'], ['tiene', 'tienen'], 'avisos', 'warning'),
      ...countLine(summary['con-errores'], ['tiene', 'tienen'], 'errores', 'danger'),
    ],
    review.items.flatMap((item) => describeItem(item, labelWidth)),
  ]);

  return checklistPanel(options.batch ? 'Revisión del lote' : 'Revisión del comprobante', lines, { footer, tone });
}

/** Escribe la revisión (en `--json`, un solo objeto en stdout, también con errores) y, si hay errores, sale con 1. */
export function writeVoucherReview(
  review: VoucherReview,
  options: { readonly batch: boolean; readonly outputJson: boolean },
): void {
  if (options.outputJson) {
    writeTerminalJson(serializeVoucherReview(review));
  } else {
    writeTerminalOutput(formatVoucherReviewAsText(review, options));
  }

  if (reviewHasErrors(review)) {
    process.exitCode = REVIEW_ERRORS_EXIT_CODE;
  }
}
