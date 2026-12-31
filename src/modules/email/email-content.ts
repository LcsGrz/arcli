import { formatArcaDateAsArgentineDate } from '../../lib/dates/arca-date';
import { formatCuit } from '../../lib/identity/format-cuit';
import { escapeMarkup } from '../../lib/text/escape-markup';
import { toSingleLine } from '../../lib/text/single-line';
import { formatDateLabel, formatMoneyLabel, formatTaxIdLabel } from '../catalog/labels';
import { formatVoucherWithArticle } from '../catalog/voucher-names';
import { namedVoucherKind } from '../catalog/voucher-types';
import type { ArcliEnvironment } from '../config/config.schemas';
import type { InvoicePdfData } from '../pdf/pdf.types';
import { EMPTY_PDF_TEXT } from '../pdf/pdf-data.mapper';
import { formatVoucherNumber } from '../vouchers/voucher-number';

import { type EmailVariableValues, renderEmailTemplate } from './email-template';

/** El asunto y el cuerpo de quien usa ARCLI, con las variables de `EMAIL_VARIABLES`. Sin uno, va el de ARCLI. */
export interface EmailTemplates {
  readonly body?: string;
  readonly subject?: string;
}

export interface EmailContent {
  readonly html: string;
  readonly subject: string;
  readonly text: string;
}

const TESTING_PREFIX = '[PRUEBA]';
const TESTING_NOTICE = `${TESTING_PREFIX} Comprobante de testing, sin validez fiscal.`;

/** Sin nombre, el documento con que se facturó: `CUIT 20-11111111-2`. */
function receiverLabel({ documentoNro, documentoTipo, razonSocial }: InvoicePdfData['receptor']): string {
  return razonSocial === EMPTY_PDF_TEXT ? `${documentoTipo} ${formatTaxIdLabel(documentoNro)}` : razonSocial;
}

/** El vencimiento del pago; en la E es la fecha de pago. */
function paymentDueDate({ fechaPago, fechaVtoPago }: InvoicePdfData): string | undefined {
  return formatDateLabel(fechaVtoPago ?? fechaPago);
}

/** En una sola línea cada uno: un salto en un dato no arma otro encabezado ni otra fila. */
function emailValues(data: InvoicePdfData): EmailVariableValues {
  const cuit = formatCuit(data.emisor.cuit);

  return {
    cuit,
    emisor: toSingleLine(data.emisor.razonSocial) || cuit,
    fecha: formatArcaDateAsArgentineDate(data.cbteFecha),
    numero: formatVoucherNumber(data.puntoVenta, data.cbteDesde),
    receptor: toSingleLine(receiverLabel(data.receptor)),
    tipo: namedVoucherKind(data.cbteTipo).displayName,
    total: formatMoneyLabel(data.importeTotal, data.moneda),
    vencimiento: paymentDueDate(data) ?? 'sin vencimiento',
  };
}

function defaultBody(data: InvoicePdfData, values: EmailVariableValues): string {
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
  const values = emailValues(data);
  const subject =
    templates.subject === undefined
      ? `${values.tipo} ${values.numero} de ${values.emisor} por ${values.total}`
      : renderEmailTemplate(templates.subject, values);
  const body =
    templates.body === undefined
      ? defaultBody(data, values)
      : renderEmailTemplate(templates.body.replace(/\r\n?/g, '\n'), values).trim();
  const isTesting = environment === 'testing';
  const text = isTesting ? `${TESTING_NOTICE}\n\n${body}` : body;

  return {
    html: textToHtml(text),
    subject: toSingleLine(isTesting ? `${TESTING_PREFIX} ${subject}` : subject),
    text,
  };
}
