import { type BatchRows, placeLabel } from '../../lib/text/batch-place';
import { upperFirst } from '../../lib/text/title-case';
import {
  type ReviewedVoucher,
  reviewHasErrors,
  serializeVoucherReview,
  type VoucherReview,
} from '../../modules/billing/voucher-review';
import { emissionBanner } from '../../modules/emission/emission-banner';
import {
  batchOutcomeMark,
  checklistPanel,
  toneText,
  type UiTextColor,
  writeTerminalJson,
  writeTerminalOutput,
} from '../../ui';

import { countLine, withBlankLines } from './billing.command.batch-result';

/** Con errores, el exit code de un lote inválido (`BATCH_VALIDATION_ERROR`): el informe ya está en stdout. */
const REVIEW_ERRORS_EXIT_CODE = 1;

/** `#2` o, de una planilla, `Fila 5`. */
const itemLabel = (index: number, rows: BatchRows) => upperFirst(placeLabel(index, rows));

/** Corrido bajo el índice: una línea larga sigue alineada al texto. */
const indent = (text: string) => `    ${text}`;

/**
 * `#2 ✕ INPUT_VALIDATION_ERROR` y, debajo, el mensaje y su sugerencia; con avisos, `#2 ● Avisos` y cada uno. El ícono,
 * el del resultado del lote en ese estado.
 */
function describeItem(item: ReviewedVoucher, labelWidth: number, rows: BatchRows): string[] {
  const label = itemLabel(item.index, rows).padEnd(labelWidth);

  if (item.state === 'valido') {
    return [];
  }

  if (item.state === 'con-errores') {
    return item.errors.flatMap((error) => [
      `${label}  ${batchOutcomeMark('problem')}  ${toneText(error.code, 'danger')}`,
      indent(error.message),
      ...(error.suggestion ? [indent(`${toneText('Sugerencia:', 'warning')} ${error.suggestion}`)] : []),
    ]);
  }

  return [
    `${label}  ${batchOutcomeMark('warning')}  ${toneText(item.warnings.length === 1 ? 'Aviso' : 'Avisos', 'warning')}`,
    ...item.warnings.map(indent),
  ];
}

/**
 * La revisión en texto: arriba el resumen (válidos, con avisos, con errores, con su lugar en el archivo), después lo
 * de cada comprobante que no es válido y al pie el veredicto. Los válidos no se listan: ya los cuenta el resumen. Los
 * avisos generales (el certificado por vencer) ya salieron aparte. También la muestra `arcli storybook comprobantes`.
 */
export function formatVoucherReviewAsText(
  review: VoucherReview,
  options: { readonly batch: boolean; readonly environment: 'produccion' | 'testing' },
): string {
  const { rows, summary } = review;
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
    ...review.items.filter(({ state }) => state !== 'valido').map(({ index }) => itemLabel(index, rows).length),
  );
  const lines = withBlankLines([
    [
      ...(valid > 0
        ? [`${batchOutcomeMark('ok')} ${valid} de ${total} ${valid === 1 ? 'es válido' : 'son válidos'}.`]
        : []),
      ...countLine('warning', summary['con-avisos'], ['tiene', 'tienen'], 'avisos', rows, 'warning'),
      ...countLine('problem', summary['con-errores'], ['tiene', 'tienen'], 'errores', rows, 'danger'),
    ],
    review.items.flatMap((item) => describeItem(item, labelWidth, rows)),
  ]);

  const panel = checklistPanel(options.batch ? 'Revisión del lote' : 'Revisión del comprobante', lines, {
    footer,
    tone,
  });

  // El banner arriba, como en la vista previa: lo que se revisó vale para ese entorno y ese CUIT.
  return [...emissionBanner(options.environment), panel].join('\n\n');
}

/** Escribe la revisión (en `--json`, un solo objeto en stdout, también con errores) y, si hay errores, sale con 1. */
export function writeVoucherReview(
  review: VoucherReview,
  options: { readonly batch: boolean; readonly environment: 'produccion' | 'testing'; readonly outputJson: boolean },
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
