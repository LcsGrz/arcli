import { ZodError } from 'zod';

import { InputIssuesError } from '../../lib/errors/app-error';
import { INPUT_ISSUES_MESSAGE, type InputIssue } from '../../lib/errors/input-issue';
import {
  describeIssues,
  invalidValueOf,
  type IssueNames,
  type ZodInputIssue,
  zodIssuePath,
} from '../../lib/json/zod-issues';

import { BILLING_JSON_KEY_BY_INTERNAL_KEY, BILLING_JSON_NESTED_KEY_BY_INTERNAL_KEY } from './billing.json-input';
import { INVALID_POINT_OF_SALE_MESSAGE } from './billing.schemas';

const ZOD_PATH_LABELS: Record<string, string> = {
  associatedPeriod: 'período asociado',
  associatedVoucher: 'comprobante asociado',
  bankAccount: 'cuenta',
  billingDate: 'fecha del comprobante',
  cancellation: 'anulación',
  cbu: 'CBU',
  cbuAlias: 'alias del CBU',
  concept: 'concepto',
  currencyCode: 'moneda',
  documentNumber: 'número de documento',
  documentType: 'tipo de documento',
  dueDay: 'día de vencimiento',
  exchangeRate: 'cotización',
  exemptAmount: 'importe exento',
  items: 'ítems',
  ivaRate: 'alícuota de IVA',
  ivaCondition: 'IVA receptor',
  paymentDueDate: 'vencimiento de pago',
  pdfDescription: 'descripción',
  pointOfSale: 'punto de venta',
  receiverAddress: 'domicilio del receptor',
  receiverName: 'nombre del receptor',
  saleCondition: 'condición de venta',
  sameCurrency: 'misma moneda',
  serviceEndDate: 'servicio hasta',
  serviceStartDate: 'servicio desde',
  totalAmount: 'monto',
  transferMode: 'modalidad de transferencia',
  untaxedAmount: 'importe no gravado',
};

/** El dato con su articulo, para un valor que no cumple su regla. Los demas, con la clave del JSON. */
const INVALID_VALUE_SUBJECTS: Readonly<Record<string, string>> = {
  currencyCode: 'La moneda',
  dueDay: 'El día de vencimiento',
  exchangeRate: 'La cotización',
  exemptAmount: 'El importe exento',
  totalAmount: 'El monto',
  untaxedAmount: 'El importe no gravado',
};

/** Los problemas que traen su mensaje entero, sin el armado general. */
function billingIssueMessage(issue: ZodInputIssue): string | undefined {
  const path = zodIssuePath(issue.path);

  // El mismo texto que las consultas y que un punto de venta mal guardado.
  if (path === 'pointOfSale' && invalidValueOf(issue) !== undefined) {
    return INVALID_POINT_OF_SALE_MESSAGE;
  }

  // La alicuota de un comprobante trae su mensaje, con los nombres que se aceptan (`billingIvaRateSchema`).
  return issue.code === 'invalid_value' && /^(?:ivaRate|ivaRateAmounts\.\d+\.rate)$/.test(path)
    ? issue.message
    : undefined;
}

/** Las claves del JSON salen del esquema de `--cargar`, las mismas que se documentan. */
const BILLING_ISSUE_NAMES: IssueNames = {
  invalidSubjects: INVALID_VALUE_SUBJECTS,
  keys: BILLING_JSON_KEY_BY_INTERNAL_KEY,
  labels: ZOD_PATH_LABELS,
  messageOf: billingIssueMessage,
  nestedKeys: BILLING_JSON_NESTED_KEY_BY_INTERNAL_KEY,
};

export function describeZodIssues(error: ZodError): InputIssue[] {
  return describeIssues(error, BILLING_ISSUE_NAMES);
}

/** Un error de un esquema, descripto para `serializeError`; cualquier otro queda igual. */
export function describeSchemaError(error: unknown): unknown {
  return error instanceof ZodError ? new InputIssuesError(INPUT_ISSUES_MESSAGE, describeZodIssues(error)) : error;
}

/** Resumen de una linea, para listar errores por item (por ejemplo, en un lote). */
export function summarizeZodError(error: ZodError): string {
  return describeZodIssues(error)
    .map((issue) => issue.mensaje)
    .join(' ');
}
