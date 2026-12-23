import { type output, type ZodError, ZodRealError, type ZodType } from 'zod';

import { describeInvalidInput, type InputIssue } from '../errors/input-issue';
import { upperFirst } from '../text/title-case';

import { describeExpected } from './json-input-issues';

/** Cómo llama cada entrada a sus datos al describir un problema de zod. Lo que no está, por su ruta. */
export interface IssueNames {
  /** El dato con su artículo, por ruta, para un valor que no cumple su regla. */
  readonly invalidSubjects?: Readonly<Record<string, string>>;
  /** La clave como se escribe, por la interna. */
  readonly keys?: Readonly<Record<string, string>>;
  /** El nombre en castellano, por ruta. */
  readonly labels?: Readonly<Record<string, string>>;
  /** El mensaje entero de un problema que no usa el general. */
  readonly messageOf?: (issue: ZodInputIssue) => string | undefined;
  /** Lo mismo que `keys`, adentro de cada clave interna. */
  readonly nestedKeys?: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

export type ZodInputIssue = ZodError['issues'][number] & { readonly received?: string };

/**
 * Valida una entrada y, si no pasa, lanza un `ZodError` en el que cada problema dice de que tipo era lo que llego
 * (`received`), o nada si faltaba: zod no lo dice, y sin eso un tipo equivocado se lee como un dato que falta. El
 * valor no queda en el error (puede ser un CBU o una ruta), y tampoco en su `message`, que es el JSON de los problemas.
 */
export function parseZodInput<T extends ZodType>(schema: T, value: unknown): output<T> {
  const result = schema.safeParse(value, { reportInput: true });

  if (result.success) {
    return result.data;
  }

  // `ZodRealError`, como `parse`: es un `Error`. zod lo crea sin stack y lo captura al lanzarlo.
  const error = new ZodRealError(
    result.error.issues.map(({ input, ...issue }) =>
      input === undefined ? issue : { ...issue, received: typeof input },
    ) as ZodError['issues'],
  );

  Error.captureStackTrace(error, parseZodInput);

  throw error;
}

export function zodIssuePath(path: PropertyKey[]): string {
  return path.map((segment) => String(segment)).join('.');
}

/** La clave como la escribe quien carga el JSON, tambien adentro de otra: `alicuotas.0.monto`. Solo para el texto. */
function formatPublicKey(path: PropertyKey[], names: IssueNames): string {
  const [head, ...rest] = path.map((segment) => String(segment));
  const nested = head === undefined ? undefined : names.nestedKeys?.[head];

  return [
    head === undefined ? undefined : (names.keys?.[head] ?? head),
    ...rest.map((segment) => nested?.[segment] ?? segment),
  ].join('.');
}

/** De que habla el mensaje: la etiqueta, la clave como se escribe, o "El valor" si el problema no trae ruta. */
function describeSubject(issue: ZodInputIssue, names: IssueNames): string {
  if (issue.path.length === 0) {
    return 'El valor';
  }

  const label = names.labels?.[zodIssuePath(issue.path)];

  return label ? upperFirst(label) : `\`${formatPublicKey(issue.path, names)}\``;
}

const SIZE_UNITS: Readonly<Record<string, readonly [one: string, many: string]>> = {
  array: ['elemento', 'elementos'],
  string: ['carácter', 'caracteres'],
};

type ZodSizeIssue = Extract<ZodInputIssue, { code: 'too_big' | 'too_small' }>;

/** El limite que no se cumple: el largo de un texto o de una lista, o el valor de un numero. */
function describeLimit(issue: ZodSizeIssue, limit: number): string {
  const unit = SIZE_UNITS[issue.origin];
  const minimum = issue.code === 'too_small';

  if (unit) {
    const bound = issue.exact ? '' : minimum ? 'al menos ' : 'hasta ';

    return `tiene que tener ${bound}${limit} ${limit === 1 ? unit[0] : unit[1]}.`;
  }

  if (issue.inclusive) {
    return `debe ser ${limit} o ${minimum ? 'más' : 'menos'}.`;
  }

  return `debe ser ${minimum ? 'mayor' : 'menor'} a ${limit}.`;
}

/** El valor que no cumple su regla, si el esquema da solo el motivo (`params.invalidValue`). */
export function invalidValueOf(issue: ZodInputIssue): number | string | undefined {
  const value: unknown = issue.code === 'custom' ? issue.params?.invalidValue : undefined;

  return typeof value === 'number' || typeof value === 'string' ? value : undefined;
}

function humanizeZodIssue(issue: ZodInputIssue, label: string, names: IssueNames): string {
  const own = names.messageOf?.(issue);

  if (own !== undefined) {
    return own;
  }

  if (issue.code === 'invalid_type') {
    return issue.received === undefined
      ? `Falta el dato: ${label}.`
      : `${describeSubject(issue, names)} tiene que ser ${describeExpected(issue.expected)}.`;
  }

  // Un esquema que da solo el motivo: el mismo que los flags y el asistente.
  const invalidValue = invalidValueOf(issue);

  if (issue.code === 'custom' && invalidValue !== undefined) {
    const subject =
      typeof issue.params?.subject === 'string'
        ? issue.params.subject
        : (names.invalidSubjects?.[zodIssuePath(issue.path)] ?? describeSubject(issue, names));

    return describeInvalidInput(subject, issue.message, invalidValue);
  }

  if (issue.code === 'too_small' && typeof issue.minimum === 'number') {
    return `${describeSubject(issue, names)} ${describeLimit(issue, issue.minimum)}`;
  }

  // El maximo de un numero trae su mensaje en el esquema (por ejemplo, con el error de ARCA).
  if (issue.code === 'too_big' && typeof issue.maximum === 'number' && issue.origin !== 'number') {
    return `${describeSubject(issue, names)} ${describeLimit(issue, issue.maximum)}`;
  }

  if (issue.code === 'invalid_value') {
    const allowedValues = issue.values.map((value) => String(value)).join(', ');
    const problem = issue.path.length === 0 ? 'no está entre los soportados' : 'tiene un valor no soportado';

    return `${describeSubject(issue, names)} ${problem}. Valores válidos: ${allowedValues}.`;
  }

  return issue.message;
}

function formatPublicIssuePath(path: PropertyKey[], names: IssueNames): string[] {
  const publicKey = names.keys?.[zodIssuePath(path)];

  return publicKey ? [publicKey] : path.map((segment) => String(segment));
}

/** Cada problema de un esquema, para mostrar, en el orden de zod. */
export function describeIssues(error: ZodError, names: IssueNames): InputIssue[] {
  return error.issues.map((issue) => {
    const label = names.labels?.[zodIssuePath(issue.path)] ?? (formatPublicKey(issue.path, names) || 'Valor');

    return { label, mensaje: humanizeZodIssue(issue, label, names), ruta: formatPublicIssuePath(issue.path, names) };
  });
}
