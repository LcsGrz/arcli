function lineAndColumn(content: string, position: number): string {
  const before = content.slice(0, position).split('\n');

  return `en la línea ${before.length}, columna ${(before.at(-1)?.length ?? 0) + 1}`;
}

/**
 * La posicion que da V8, si la da (JavaScriptCore no la da: ver `findJsonErrorPosition`). Va al final del texto y sola: un mensaje que cita el archivo (`Unexpected token 'h',
 * "hola" is not valid JSON`) termina de otra forma, asi que lo citado no se puede leer como posicion.
 */
function readPosition(message: string, content: string): number | undefined {
  const match = / JSON at position (\d+)(?: \(line \d+ column \d+\))?$/.exec(message);
  const position = match ? Number(match[1]) : undefined;

  return position !== undefined && position <= content.length ? position : undefined;
}

/** Los mensajes de JavaScriptCore (bun), que no dicen dónde está el error. */
const JAVASCRIPTCORE = /^JSON Parse error: /;

/**
 * Dónde deja de ser JSON un texto, para cuando el motor no lo dice (JavaScriptCore, en bun): la posición del primer
 * carácter que no puede ir ahí, o el largo del texto si se corta antes. Recorre la gramática de JSON sin armar nada.
 *
 * @internal Exportado para los tests, que la comparan con la posición de V8.
 */
export function findJsonErrorPosition(content: string): number | undefined {
  let index = 0;
  const at = (): string => content.charAt(index);
  const fail = (): never => {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- no sale de acá: corta el recorrido, sin armar el stack
    throw new JsonStop(index);
  };
  const skipSpaces = (): void => {
    while (index < content.length && ' \t\n\r'.includes(at())) index += 1;
  };
  const literal = (text: string): void => {
    for (const character of text) {
      if (at() !== character) fail();
      index += 1;
    }
  };
  const digits = (): void => {
    const start = index;

    while (/[0-9]/.test(at())) index += 1;
    if (index === start) fail();
  };
  const number = (): void => {
    if (at() === '-') index += 1;
    if (at() === '0') index += 1;
    else digits();
    if (at() === '.') {
      index += 1;
      digits();
    }
    if (at() === 'e' || at() === 'E') {
      index += 1;
      if (at() === '+' || at() === '-') index += 1;
      digits();
    }
  };
  const string = (): void => {
    index += 1;

    for (;;) {
      const character = at();

      if (character === '' || character < ' ') fail();
      if (character === '"') {
        index += 1;

        return;
      }
      if (character === '\\') {
        index += 1;

        if (at() === 'u') {
          index += 1;
          for (let digit = 0; digit < 4; digit += 1) {
            if (!/[0-9a-fA-F]/.test(at())) fail();
            index += 1;
          }
          continue;
        }
        if (at() === '' || !'"\\/bfnrt'.includes(at())) fail();
      }
      index += 1;
    }
  };
  const value = (): void => {
    skipSpaces();
    const character = at();

    if (character === '{' || character === '[') {
      const close = character === '{' ? '}' : ']';

      index += 1;
      skipSpaces();
      if (at() === close) {
        index += 1;

        return;
      }

      for (;;) {
        if (close === '}') {
          skipSpaces();
          if (at() !== '"') fail();
          string();
          skipSpaces();
          literal(':');
        }
        value();
        skipSpaces();
        if (at() !== ',') break;
        index += 1;
      }

      literal(close);
    } else if (character === '"') string();
    else if (character === '-' || /[0-9]/.test(character)) number();
    else if (character === 't') literal('true');
    else if (character === 'f') literal('false');
    else if (character === 'n') literal('null');
    else fail();
  };

  try {
    value();
    skipSpaces();
    if (index < content.length) fail();

    return undefined;
  } catch (error) {
    if (error instanceof JsonStop) return error.position;
    // Un anidamiento tan hondo que se acaba la pila (JavaScriptCore lo lee igual): sin posición, como en V8.
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}

/** Corta el recorrido de `findJsonErrorPosition` en el primer error. */
class JsonStop {
  public constructor(public readonly position: number) {}
}

/**
 * Por que un texto no es JSON, en castellano y sin nada de su contenido: el mensaje de V8 cita un trozo, que puede ser
 * de un archivo sensible pasado por error.
 */
export function describeJsonError(error: unknown, content: string): string {
  // `trim` tambien saca la marca de orden de bytes (BOM).
  if (content.trim() === '') {
    return 'el archivo está vacío';
  }

  const message = error instanceof Error ? error.message : '';
  const position =
    readPosition(message, content) ?? (JAVASCRIPTCORE.test(message) ? findJsonErrorPosition(content) : undefined);
  const end = content.trimEnd().length;

  if (message === 'Unexpected end of JSON input' || (position !== undefined && position >= end)) {
    return `el JSON se corta ${lineAndColumn(content, end)}: falta el final`;
  }

  return `el JSON está mal escrito${position === undefined ? '' : ` ${lineAndColumn(content, position)}`}`;
}
