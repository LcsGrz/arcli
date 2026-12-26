import { ERROR_CODES } from '../errors/error-codes';

/*
 * Lo que cuenta `--debug`: pasos con campos. Un campo nuevo se suma a `FIELDS`, con la lista de lo que puede valer o con
 * una forma en la que no entra un dato de nadie. Nunca un texto libre: ni mensajes de error, ni rutas, ni respuestas.
 */

const matching = (pattern: RegExp) => (value: string) => (pattern.test(value) ? value : undefined);

const oneOf =
  <const T extends string>(values: readonly T[]) =>
  (value: T) =>
    values.includes(value) ? value : undefined;

/** Con tope: un número largo puede ser un documento. */
const upTo = (max: number) => (value: number) =>
  Number.isSafeInteger(value) && value >= 0 && value <= max ? String(value) : undefined;

/** Lo que no pasa se saca de la lista; vacía, el campo no sale. */
const listOf =
  <T>(format: (value: T) => string | undefined) =>
  (values: readonly T[]) =>
    [...new Set(values.map(format).filter((value) => value !== undefined))].join(',');

const VERSION = matching(/^v?\d{1,3}\.\d{1,3}\.\d{1,3}(?:-[a-z]+(?:\.\d+)?)?$/);
const FLAG = matching(/^--?[a-zA-Z][a-zA-Z-]*$/);
const KEBAB = matching(/^[a-z]+(?:-[a-z]+)*$/);
const HTTP = upTo(599);
const MS = upTo(9_999_999);
const SCHEMA = upTo(99_999);

const FIELDS = {
  arcli: VERSION,
  node: VERSION,
  sistema: matching(/^[a-z0-9]+-[a-z0-9]+$/),
  comando: matching(/^[a-z]+(?:[- ][a-z]+)*$/),
  entorno: oneOf(['produccion', 'testing']),
  /** Solo los nombres. */
  flags: listOf(FLAG),
  servicio: matching(/^(?:ws[a-z0-9_]+|monotributo)$/),
  operacion: matching(/^[A-Za-z]\w{2,60}$/),
  origen: oneOf(['guardado', 'nuevo']),
  base: matching(/^(?:clientes|comprobantes|pendientes|recibidos)$/),
  accion: oneOf(['abierta', 'creada', 'migrada', 'no-abre', 'reintento', 'repuesta', 'tablas-repuestas']),
  desde: SCHEMA,
  hasta: SCHEMA,
  puerto: upTo(65_535),
  ms: MS,
  resultado: oneOf(['error', 'ok']),
  /** El `Resultado` de ARCA: aprobado, observado, parcial o rechazado. */
  respuesta: oneOf(['A', 'O', 'P', 'R']),
  /** De una lista cerrada de quien llama (`LocalDataErrorReason`, `EmailFailure`). */
  motivo: KEBAB,
  clase: matching(/^[A-Z][A-Za-z]{2,50}$/),
  codigo: oneOf(ERROR_CODES),
  /** De Node, OpenSSL, nodemailer o commander: `ECONNRESET`, `CERT_HAS_EXPIRED`, `commander.unknownOption`. */
  codigoExterno: matching(
    /^(?:(?:E[A-Z]|CERT_|DEPTH_ZERO_|SELF_SIGNED_|UNABLE_TO_)[A-Z0-9_]{1,50}|commander\.[A-Za-z]{2,50})$/,
  ),
  codigoSqlite: SCHEMA,
  /** Los códigos de error de ARCA: hasta 5 cifras, y un documento tiene más. */
  codigos: listOf(upTo(99_999)),
  /** Por qué WSAA no dio el ticket: `coe.alreadyAuthenticated`. */
  rechazo: matching(/^(?:cms|coe|wsaa|wsn|xml)(?:\.[A-Za-z]+){1,3}$/),
  http: HTTP,
  smtp: HTTP,
  funcion: matching(/^(?:async |new )?[\w$.<>#]{1,80}$/),
  lugar: matching(/^[\w@.+/:-]+:\d+:\d+$/),
} as const;

type FieldName = keyof typeof FIELDS;
/** Los controles sin el tipo de cada campo, que ya lo pide `DebugFields`. */
const CHECKS = new Map<string, { check(value: unknown): string | undefined }['check']>(Object.entries(FIELDS));
export type DebugFields = { readonly [Name in FieldName]?: Parameters<(typeof FIELDS)[Name]>[0] | undefined };

export type DebugStep =
  'causa' | 'comando' | 'datos' | 'email' | 'en' | 'error' | 'espera' | 'inicio' | 'pedido' | 'ticket';

export type DebugOutput = (line: string) => void;

export const DEBUG_PREFIX = '[debug]';

/** En todo el proceso, como los plazos y el login compartido: a los pedidos del SDK no se les puede pasar nada. */
let output: DebugOutput | undefined;
let started = 0;

/** Desde ahora los pasos van a `next`; sin nada, no se escribe ninguno. */
export function setDebugOutput(next: DebugOutput | undefined): void {
  output = next;
  started = performance.now();
}

export const isDebugging = (): boolean => output !== undefined;

/** Un campo que no pasa su control sale como `?`; uno que no está en la lista, no sale. */
function formatField(name: string, value: unknown): string | undefined {
  const format = CHECKS.get(name);

  if (!format || value === undefined) {
    return undefined;
  }

  const text = format(value);

  return text === '' ? undefined : `${name}=${text ?? '?'}`;
}

/** Anota un paso. Sin `--debug` no hace nada, y nunca lanza: una línea perdida no puede cortar una emisión. */
export function debugLog(step: DebugStep, fields: DebugFields | (() => DebugFields)): void {
  if (!output) {
    return;
  }

  try {
    const shown = Object.entries(typeof fields === 'function' ? fields() : fields)
      .map(([name, value]) => formatField(name, value))
      .filter((field) => field !== undefined);

    output([DEBUG_PREFIX, `+${Math.round(performance.now() - started)}ms`, step, ...shown].join(' '));
  } catch {
    // Se pierde la línea.
  }
}

/** Cuánto pasó desde `start` (de `performance.now`), para `ms`. */
export const elapsedMs = (start: number): number => Math.round(performance.now() - start);
