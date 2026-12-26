import { fileURLToPath } from 'node:url';

import { AppError } from '../errors/app-error';
import { fieldsOf } from '../objects/fields-of';

import { type DebugFields, debugLog, isDebugging } from './debug-log';

const MAX_CAUSES = 5;
const MAX_FRAMES = 12;

const forwardSlashes = (path: string): string => path.replaceAll('\\', '/');

/** La ruta de una URL `file:`, o nada si no se puede leer. */
function pathOf(url: string, base?: string): string | undefined {
  try {
    return forwardSlashes(fileURLToPath(new URL(url, base)));
  } catch {
    return undefined;
  }
}

/** La carpeta de ARCLI: `dist/`, o `src/` al desarrollar. En el programa armado con Bun da la raíz, y no sirve. */
const PROGRAM_FOLDER = pathOf('../../', import.meta.url);

/** Los errores cuyo motivo es de una lista cerrada. */
const WITH_REASON: Readonly<Record<string, 'failure' | 'reason'>> = {
  EmailError: 'failure',
  LocalDataError: 'reason',
};

const textOf = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);
const numberOf = (value: unknown): number | undefined => (typeof value === 'number' ? value : undefined);

/** El `faultcode` de una respuesta SOAP (`ns1:coe.notAuthorized`), solo si es de WSAA. */
function wsaaRejection({ root }: ReturnType<typeof fieldsOf>): string | undefined {
  const fault = fieldsOf(fieldsOf(fieldsOf(fieldsOf(root).Envelope).Body).Fault);
  const code = textOf(fault.faultcode) ?? textOf(fieldsOf(fault.faultcode).$value);

  return /^(?:\w+:)?((?:cms|coe|wsaa|wsn|xml)\.[A-Za-z.]+)$/.exec(code ?? '')?.[1];
}

/** Los códigos de ARCA que un `AppError` lleva en `detalles.errores`. */
function arcaCodes({ details }: AppError): number[] | undefined {
  const errores = details?.errores;

  return Array.isArray(errores)
    ? errores.map((error) => numberOf(fieldsOf(error).codigo)).filter((code) => code !== undefined)
    : undefined;
}

/**
 * Lo que se puede contar de un error: qué clase es y sus códigos. Nunca el mensaje, que puede traer el comprobante, la
 * respuesta de ARCA o una ruta; el de quien usa ARCLI sale donde siempre.
 */
export function errorFields(error: unknown): DebugFields {
  try {
    return readError(error);
  } catch {
    return {};
  }
}

function readError(error: unknown): DebugFields {
  const fields = fieldsOf(error);
  const name = textOf(fields.name) ?? '';
  const reason = Object.hasOwn(WITH_REASON, name) ? WITH_REASON[name] : undefined;
  const isApp = error instanceof AppError;

  return {
    clase: name || undefined,
    codigo: isApp ? error.code : undefined,
    motivo: reason && textOf(fields[reason]),
    codigoExterno: isApp ? undefined : textOf(fields.code),
    codigoSqlite: numberOf(fields.errcode),
    codigos: isApp ? arcaCodes(error) : undefined,
    rechazo: wsaaRejection(fields),
    http: numberOf(fieldsOf(fields.response).status),
  };
}

/** El error y sus causas, cada uno una vez. El que solo dice que ya se mostró no cuenta. */
function errorChain(error: unknown): unknown[] {
  const chain = new Set<unknown>();

  for (let current = error; current && !chain.has(current) && chain.size <= MAX_CAUSES;) {
    chain.add(current);
    current = fieldsOf(current).cause;
  }

  return [...chain].filter((link) => fieldsOf(link).name !== 'ReportedError');
}

/**
 * La ruta de una línea del stack desde el programa, sin las carpetas de quien lo usa; de otro lado, nada.
 *
 * @internal Exportado para los tests.
 */
export function placeInProgram(path: string, programFolder = PROGRAM_FOLDER): string | undefined {
  if (/^node:[\w/]+$/.test(path)) {
    return path;
  }

  const normal = path.startsWith('file:') ? pathOf(path) : forwardSlashes(path);

  if (normal === undefined) {
    return undefined;
  }

  // El programa armado con Bun, que tiene todo en un archivo: `/$bunfs/root/arcli` o `B:/~BUN/root/arcli.exe`.
  const compiled = /^(?:[A-Za-z]:)?\/(?:~BUN|\$bunfs)\/(.+)$/.exec(normal)?.[1];

  if (compiled) {
    return compiled;
  }

  // Con la raíz como carpeta del programa pasaría cualquier ruta.
  const isRoot = !programFolder || /^(?:[A-Za-z]:)?\/*$/.test(programFolder);

  return !isRoot && normal.startsWith(programFolder)
    ? normal.slice(programFolder.length)
    : /^.*\/node_modules\/(.+)$/.exec(normal)?.[1];
}

/** Las líneas del stack. El mensaje va arriba de ellas y se saca antes: puede tener cualquier cosa, también saltos. */
function stackFrames(error: unknown): DebugFields[] {
  // Un comando mal escrito no nació en ARCLI: su stack es todo de commander.
  if (!(error instanceof Error) || !error.stack || error.name === 'CommanderError') {
    return [];
  }

  const { message, stack } = error;
  const messageAt = message ? stack.indexOf(message) : -1;
  const lines = stack.slice(messageAt < 0 ? 0 : messageAt + message.length).split('\n');

  return lines.flatMap((line) => {
    const match = /^\s+at (?:(.+?) (?:\[as [^\]]+\] )?\()?([^()]+?):(\d+):(\d+)\)?$/.exec(line);
    const place = placeInProgram(match?.[2] ?? '');

    // Bun le dice `<anonymous>` a una función sin nombre; Node no dice nada.
    const name = match?.[1] === '<anonymous>' ? undefined : match?.[1];

    return match && place ? [{ funcion: name, lugar: `${place}:${match[3]}:${match[4]}` }] : [];
  });
}

/** Los errores ya anotados: uno se puede mostrar en un lado y volver a salir en otro, o cortar varios PDF. */
const logged = new WeakSet<object>();

/**
 * Anota, una sola vez, un error que cortó lo que se estaba haciendo: el código, sus causas y dónde nació la última. Como
 * `debugLog`, nunca lanza: el error que importa es el que se está mostrando.
 */
export function debugError(error: unknown): void {
  if (!isDebugging()) {
    return;
  }

  try {
    const chain = errorChain(error);
    const [first] = chain;

    if (typeof first === 'object' && first !== null) {
      if (logged.has(first)) {
        return;
      }

      logged.add(first);
    }

    chain.forEach((link, index) => debugLog(index === 0 ? 'error' : 'causa', errorFields(link)));
    chain
      .map(stackFrames)
      .findLast((frames) => frames.length > 0)
      ?.slice(0, MAX_FRAMES)
      .forEach((frame) => debugLog('en', frame));
  } catch {
    // Un error que no se puede leer.
  }
}
