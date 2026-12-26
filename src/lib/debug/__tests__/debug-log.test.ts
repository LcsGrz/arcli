import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { InputValidationError } from '../../errors/app-error';
import { debugError, errorFields, placeInProgram } from '../debug-error';
import { debugLog, setDebugOutput } from '../debug-log';

let lines: string[] = [];
/** Las líneas sin el tiempo, que cambia. */
const shown = () => lines.map((line) => line.replace(/\+\d+ms/, '+0ms'));

beforeEach(() => {
  lines = [];
  setDebugOutput((line) => lines.push(line));
});
afterEach(() => setDebugOutput(undefined));

describe('debugLog', () => {
  it('escribe el tiempo, el paso y sus campos', () => {
    debugLog('pedido', { servicio: 'wsfe', operacion: 'FEDummy', ms: 12, resultado: 'ok', codigos: [602, 602, 10015] });

    expect(lines[0]).toMatch(/^\[debug\] \+\d+ms pedido /);
    expect(shown()).toEqual([
      '[debug] +0ms pedido servicio=wsfe operacion=FEDummy ms=12 resultado=ok codigos=602,10015',
    ]);
  });

  it.each([
    ['servicio', 'Juana Pérez'],
    ['operacion', 'ana@ficticia.test'],
    ['motivo', '20-12345678-6'],
    ['codigoExterno', 'Calle Falsa 123'],
    ['ms', 20_123_456_786],
    ['lugar', '/Users/juana/x.js:1:2 y más'],
  ])('un %s que no tiene su forma sale como ?', (name, value) => {
    debugLog('pedido', { [name]: value });

    expect(shown()).toEqual([`[debug] +0ms pedido ${name}=?`]);
  });

  it('un campo que no está en la lista no sale', () => {
    debugLog('pedido', { ...{ mensaje: 'Juana Pérez' }, ms: 1 });

    expect(shown()).toEqual(['[debug] +0ms pedido ms=1']);
  });

  it('sin --debug no escribe nada', () => {
    setDebugOutput(undefined);
    debugLog('pedido', { ms: 1 });
    debugError(new Error('x'));

    expect(lines).toEqual([]);
  });
});

describe('debugError', () => {
  it('da el error, sus causas y de dónde vino la última, sin los mensajes', () => {
    const cause = Object.assign(new Error('connect ECONNREFUSED Juana Pérez'), { code: 'ECONNREFUSED' });

    debugError(new InputValidationError('Juana Pérez no tiene CUIT', undefined, undefined, cause));

    expect(shown().slice(0, 2)).toEqual([
      '[debug] +0ms error clase=InputValidationError codigo=INPUT_VALIDATION_ERROR',
      '[debug] +0ms causa clase=Error codigoExterno=ECONNREFUSED',
    ]);
    expect(shown()[2]).toMatch(/^\[debug\] \+0ms en lugar=lib\/debug\/__tests__\/debug-log\.test\.ts:\d+:\d+$/);
    expect(lines.join()).not.toContain('Juana');
  });

  it('del stack solo salen ARCLI, sus librerías y Node, sin la carpeta de quien lo usa', () => {
    const error = new Error('falló\n    at juana (/x/node_modules/juana/perez.js:1:1)');

    error.stack = [
      `Error: ${error.message}`,
      '    at leer (/Users/juana/proyecto/node_modules/@arcasdk/core/lib/a.js:10:5)',
      '    at C.abrir [as open] (C:\\Users\\juana\\node_modules\\conf\\index.js:7:3)',
      '    at async run (node:internal/x:1:2)',
      '    at /Users/juana/secreto.js:3:4',
      '    at suyo (/Users/juana/src/cliente.js:3:4)',
    ].join('\n');
    debugError(error);

    expect(shown().slice(1)).toEqual([
      '[debug] +0ms en funcion=leer lugar=@arcasdk/core/lib/a.js:10:5',
      '[debug] +0ms en funcion=C.abrir lugar=conf/index.js:7:3',
      '[debug] +0ms en funcion=async run lugar=node:internal/x:1:2',
    ]);
  });

  it('un mismo error se anota una sola vez, también dentro del que dice que ya se mostró', () => {
    const error = new Error('x');
    const reported = Object.assign(new Error('ya se mostró', { cause: error }), { name: 'ReportedError' });

    debugError(error);
    debugError(error);
    debugError(reported);

    expect(lines.filter((line) => line.includes(' error '))).toHaveLength(1);
  });

  it('no lanza con un error que no se puede leer ni con una URL inválida en el stack', () => {
    const unreadable = new Proxy(new Error('x'), {
      get: () => {
        throw new Error('no se lee');
      },
    });
    const badUrl = new Error('x');

    badUrl.stack = 'Error: x\n    at a (file:///%ZZ/a.js:1:2)\n    at b (node:fs:3:4)';

    expect(() => debugError(unreadable)).not.toThrow();
    expect(errorFields(unreadable)).toEqual({});
    debugError(badUrl);
    expect(shown().at(-1)).toBe('[debug] +0ms en funcion=b lugar=node:fs:3:4');
  });

  it('una causa que se apunta a sí misma no lo cuelga ni se repite', () => {
    const error = new Error('x');

    error.cause = error;
    debugError(error);

    expect(lines.filter((line) => line.includes(' causa '))).toHaveLength(0);
  });
});

describe('placeInProgram', () => {
  // En el programa armado con Bun la carpeta sale así: el código está en `/$bunfs/root/arcli` o en `B:/~BUN/root/`.
  it.each(['/', 'B:/', undefined])('con la carpeta %s nunca da una ruta de afuera', (folder) => {
    for (const path of ['/Users/juana/x.js', 'B:\\juana\\x.js', 'file:///Users/juana/x.js']) {
      expect(placeInProgram(path, folder)).toBeUndefined();
    }

    expect(placeInProgram('/$bunfs/root/arcli', folder)).toBe('root/arcli');
    expect(placeInProgram('B:\\~BUN\\root\\arcli.exe', folder)).toBe('root/arcli.exe');
  });

  it('con la carpeta de ARCLI, la ruta desde ahí', () => {
    expect(placeInProgram('/opt/node_modules/arcli/dist/cli/index.js', '/opt/node_modules/arcli/dist/')).toBe(
      'cli/index.js',
    );
  });
});
