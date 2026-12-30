import { InputValidationError } from '../../lib/errors/app-error';

/**
 * Los textos propios sobre un comprobante (el asunto y el cuerpo del email, el mensaje de WhatsApp) con sus variables.
 */

/** Lo que se puede poner entre llaves: `{total}`. */
const VOUCHER_TEXT_VARIABLES = [
  'tipo',
  'numero',
  'emisor',
  'cuit',
  'receptor',
  'total',
  'fecha',
  'vencimiento',
] as const;

type VoucherTextVariable = (typeof VOUCHER_TEXT_VARIABLES)[number];
export type VoucherTextValues = Readonly<Record<VoucherTextVariable, string>>;

const PLACEHOLDER = /\{([^{}]*)\}/g;

function isVoucherTextVariable(name: string): name is VoucherTextVariable {
  return (VOUCHER_TEXT_VARIABLES as readonly string[]).includes(name);
}

/** La primera variable que no existe. */
export function unknownVoucherTextVariable(template: string): string | undefined {
  return [...template.matchAll(PLACEHOLDER)].map(([, name = '']) => name).find((name) => !isVoucherTextVariable(name));
}

/** Tira si el texto usa una variable que no existe. No necesita el comprobante: sirve para controlar antes de emitir. */
function assertVoucherTextTemplate(template: string): void {
  const unknown = unknownVoucherTextVariable(template);

  if (unknown !== undefined) {
    throw new InputValidationError(
      `La variable "{${unknown}}" no existe. Usá una de estas: ${VOUCHER_TEXT_VARIABLES.map((name) => `{${name}}`).join(', ')}.`,
    );
  }
}

/** El texto con cada variable cambiada por su valor, de una sola pasada: un valor que dice `{total}` queda así. */
export function renderVoucherTextTemplate(template: string, values: VoucherTextValues): string {
  assertVoucherTextTemplate(template);

  return template.replace(PLACEHOLDER, (_, name: VoucherTextVariable) => values[name]);
}

/** Un texto propio sin espacios a los costados: no puede quedar vacío ni usar una variable que no existe. */
export function parseVoucherTextTemplate(written: string, subject: string): string {
  const template = written.trim();

  if (!template) {
    throw new InputValidationError(`${subject} no puede estar vacío.`);
  }

  assertVoucherTextTemplate(template);

  return template;
}
