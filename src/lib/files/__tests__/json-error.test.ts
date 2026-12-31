import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { describeJsonError, findJsonErrorPosition } from '../json-error';

/** Los textos de V8 cambian con la version de Node: de ellos solo se toma la posicion. */
describe('describeJsonError', () => {
  it.each([
    ['Node 18', 'Unexpected token s in JSON at position 9', '{\n  "a": sk-secreto\n}', 'en la línea 2, columna 8'],
    [
      'Node 22',
      "Expected property name or '}' in JSON at position 4 (line 2 column 3)",
      '{\n  sk-secreto\n}',
      'en la línea 2, columna 3',
    ],
    [
      'Node 22, clave PEM',
      'No number after minus sign in JSON at position 1 (line 1 column 2)',
      '-----BEGIN PRIVATE KEY-----\nsk-secreto\n-----END PRIVATE KEY-----',
      'en la línea 1, columna 2',
    ],
    [
      'Node 24, sin "in JSON"',
      'Unexpected non-whitespace character after JSON at position 3 (line 1 column 4)',
      '{} x',
      'en la línea 1, columna 4',
    ],
  ])('%s: línea y columna de la posición', (_name, message, content, where) => {
    expect(describeJsonError(new SyntaxError(message), content)).toBe(`el JSON está mal escrito ${where}`);
  });

  it.each([
    ['Node 22', `Unexpected token 'h', "hola" is not valid JSON`],
    ['un texto que no conocemos', 'Algo salió mal con hola'],
    // El trozo del archivo no puede hacerse pasar por la posicion.
    ['la posición en el contenido', `Unexpected token 'h', "hola in JSON at position 1" is not valid JSON`],
    ['una posición que no está en el archivo', 'Bad in JSON at position 900'],
  ])('%s: sin línea ni columna y sin el contenido', (_name, message) => {
    expect(describeJsonError(new SyntaxError(message), 'hola in JSON at position 1')).toBe('el JSON está mal escrito');
  });

  it.each(['', '  \n', '﻿'])('vacío (%#)', (content) => {
    expect(describeJsonError(new SyntaxError('Unexpected end of JSON input'), content)).toBe('el archivo está vacío');
  });

  it.each([
    'Unexpected end of JSON input',
    'Unterminated string in JSON at position 12',
    'Unterminated string in JSON at position 12 (line 2 column 11)',
    "Expected ',' or '}' after property value in JSON at position 12 (line 2 column 11)",
  ])('cortado al final: %s', (message) => {
    expect(describeJsonError(new SyntaxError(message), '{\n"a": "hola')).toBe(
      'el JSON se corta en la línea 2, columna 11: falta el final',
    );
  });

  it('con el Node que corre, nunca muestra el contenido', () => {
    for (const content of [
      'hola',
      '{"a": hola}',
      '[hola',
      '{"a":1,}',
      '-----BEGIN hola',
      '"hola',
      '{} hola',
      'hola\n',
    ]) {
      try {
        JSON.parse(content);
        throw new Error('debería fallar');
      } catch (error) {
        expect(error).toBeInstanceOf(SyntaxError);
        expect(describeJsonError(error, content)).not.toContain('hola');
      }
    }
  });
});

/** JavaScriptCore (bun) no dice dónde está el error: la posición sale de `findJsonErrorPosition`, igual que en V8. */
describe('describeJsonError con los mensajes de JavaScriptCore', () => {
  it.each([
    [
      'clave PEM',
      'JSON Parse error: Invalid number',
      '-----BEGIN PRIVATE KEY-----\nsk',
      'el JSON está mal escrito en la línea 1, columna 2',
    ],
    [
      'coma de más',
      'JSON Parse error: Property name must be a string literal',
      '{\n  "monto": 1,\n}',
      'el JSON está mal escrito en la línea 3, columna 1',
    ],
    [
      'cortado',
      "JSON Parse error: Expected '}'",
      '{"monto": 1',
      'el JSON se corta en la línea 1, columna 12: falta el final',
    ],
    [
      'cortado en un texto',
      'JSON Parse error: Unterminated string',
      '{"monto": "secreto',
      'el JSON se corta en la línea 1, columna 19: falta el final',
    ],
  ])('%s: lo mismo que con V8', (_name, message, content, expected) => {
    expect(describeJsonError(new SyntaxError(message), content)).toBe(expected);
  });
});

describe('findJsonErrorPosition', () => {
  it.each([
    ['un escape \\u válido', '"\\u00e1"', undefined],
    ['tabulador y retorno como espacios', '\t{}\r\n', undefined],
    ['una coma de más', '[1,]', 3],
    ['un anidamiento que acaba la pila', '['.repeat(1_000_000), undefined],
  ])('%s', (_, text, position) => {
    expect(findJsonErrorPosition(text)).toBe(position);
  });

  const v8Position = (message: string) => {
    const match = / JSON at position (\d+)/.exec(message);

    return match ? Number(match[1]) : undefined;
  };

  // Un JSON con un carácter de menos, de más o cortado. Con V8 (Node), la posición tiene que ser la suya; con
  // JavaScriptCore no hay con qué comparar, y alcanza con que haya una para cada texto roto y ninguna para uno sano.
  it('da la misma posición que V8, y ninguna para un JSON válido', async () => {
    await fc.assert(
      fc.property(
        fc.json(),
        fc.nat(),
        fc.constantFrom('borrar', 'agregar', 'cortar'),
        fc.constantFrom(...'{}[]:,"\\-0123.eE tfnux\n'),
        (json, at, change, character) => {
          const cut = json.length === 0 ? 0 : at % json.length;
          const text =
            change === 'borrar'
              ? json.slice(0, cut) + json.slice(cut + 1)
              : change === 'agregar'
                ? json.slice(0, cut) + character + json.slice(cut)
                : json.slice(0, cut);
          let message: string | undefined;

          try {
            JSON.parse(text);
          } catch (error) {
            message = (error as Error).message;
          }

          const position = findJsonErrorPosition(text);

          if (message === undefined) {
            expect(position).toBeUndefined();

            return;
          }

          expect(position).toBeTypeOf('number');

          const expected = v8Position(message);
          const end = text.trimEnd().length;

          if (expected !== undefined && !(expected >= end && (position ?? 0) >= end)) {
            expect(position).toBe(expected);
          }
        },
      ),
      { numRuns: 2000 },
    );
  });
});
