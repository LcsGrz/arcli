import { InputValidationError } from '../../lib/errors/app-error';

/** Lo que se puede poner entre llaves en un asunto o un cuerpo propios: `{total}`. */
const EMAIL_VARIABLES = ['tipo', 'numero', 'emisor', 'cuit', 'receptor', 'total', 'fecha', 'vencimiento'] as const;

type EmailVariable = (typeof EMAIL_VARIABLES)[number];
export type EmailVariableValues = Readonly<Record<EmailVariable, string>>;

const PLACEHOLDER = /\{([^{}]*)\}/g;

function isEmailVariable(name: string): name is EmailVariable {
  return (EMAIL_VARIABLES as readonly string[]).includes(name);
}

/** La primera variable que no existe. */
export function unknownEmailVariable(template: string): string | undefined {
  return [...template.matchAll(PLACEHOLDER)].map(([, name = '']) => name).find((name) => !isEmailVariable(name));
}

/** Tira si el texto usa una variable que no existe. No necesita el comprobante: sirve para controlar antes de emitir. */
export function assertEmailTemplate(template: string): void {
  const unknown = unknownEmailVariable(template);

  if (unknown !== undefined) {
    throw new InputValidationError(
      `La variable "{${unknown}}" no existe. Usá una de estas: ${EMAIL_VARIABLES.map((name) => `{${name}}`).join(', ')}.`,
    );
  }
}

/** El texto con cada variable cambiada por su valor, de una sola pasada: un valor que dice `{total}` queda así. */
export function renderEmailTemplate(template: string, values: EmailVariableValues): string {
  assertEmailTemplate(template);

  return template.replace(PLACEHOLDER, (_, name: EmailVariable) => values[name]);
}
