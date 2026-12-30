import { formatArcaDateAsArgentineDate } from '../../lib/dates/arca-date';
import { escapeMarkup } from '../../lib/text/escape-markup';
import { toSingleLine } from '../../lib/text/single-line';
import { formatVoucherWithArticle } from '../catalog/voucher-names';
import { namedVoucherKind } from '../catalog/voucher-types';
import type { ArcliEnvironment } from '../config/config.schemas';
import type { InvoicePdfData } from '../pdf/pdf.types';
import { renderVoucherTextTemplate, type VoucherTextValues } from '../voucher-text/voucher-text-template';
import { paymentDueDate, TESTING_NOTICE, TESTING_PREFIX, voucherTextValues } from '../voucher-text/voucher-text-values';

/** El asunto y el cuerpo de quien usa ARCLI, con las variables de `VOUCHER_TEXT_VARIABLES`. Sin uno, va el de ARCLI. */
export interface EmailTemplates {
  readonly body?: string;
  readonly subject?: string;
}

export interface EmailContent {
  readonly html: string;
  readonly subject: string;
  readonly text: string;
}

function defaultBody(data: InvoicePdfData, values: VoucherTextValues): string {
  const dueDate = paymentDueDate(data);

  return [
    `${values.emisor} emitió ${formatVoucherWithArticle(namedVoucherKind(data.cbteTipo))} con estos datos:`,
    '',
    `Número: ${values.numero}`,
    `Fecha: ${values.fecha}`,
    `CUIT del emisor: ${values.cuit}`,
    `Receptor: ${values.receptor}`,
    `Total: ${values.total}`,
    ...(dueDate ? [`Vencimiento del pago: ${dueDate}`] : []),
    `CAE: ${data.cae}`,
    `Vencimiento del CAE: ${formatArcaDateAsArgentineDate(data.caeFechaVencimiento)}`,
  ].join('\n');
}

/** El mismo texto en HTML: un párrafo por cada bloque separado por una línea en blanco. Se escapa todo. */
function textToHtml(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escapeMarkup(paragraph).replaceAll('\n', '<br>')}</p>`)
    .join('\n');
}

/**
 * El asunto y el cuerpo del email de un comprobante emitido, de cualquier familia, con los mismos datos que su PDF. En
 * testing los dos llevan `[PRUEBA]`, también los propios.
 */
export function buildEmailContent(
  data: InvoicePdfData,
  environment: ArcliEnvironment,
  templates: EmailTemplates = {},
): EmailContent {
  const values = voucherTextValues(data);
  const subject =
    templates.subject === undefined
      ? `${values.tipo} ${values.numero} de ${values.emisor} por ${values.total}`
      : renderVoucherTextTemplate(templates.subject, values);
  const body =
    templates.body === undefined
      ? defaultBody(data, values)
      : renderVoucherTextTemplate(templates.body.replace(/\r\n?/g, '\n'), values).trim();
  const isTesting = environment === 'testing';
  const text = isTesting ? `${TESTING_NOTICE}\n\n${body}` : body;

  return {
    html: textToHtml(text),
    subject: toSingleLine(isTesting ? `${TESTING_PREFIX} ${subject}` : subject),
    text,
  };
}
