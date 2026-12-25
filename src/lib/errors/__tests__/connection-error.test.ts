import { describe, expect, it } from 'vitest';

import { InputValidationError } from '../app-error';
import { isArcaDown, isUnreachableError } from '../connection-error';
import { ArcaDeadlineError } from '../deadline-error';

const FAULT = '<soap:Envelope xmlns:soap="x"><soap:Body><soap:Fault/></soap:Body></soap:Envelope>';
const answered = (status: number, body: unknown) => Object.assign(new Error('falló'), { body, response: { status } });

describe('isArcaDown', () => {
  it.each<[string, unknown]>([
    ['un error de red', new Error('socket hang up')],
    ['un plazo vencido', new ArcaDeadlineError('ARCA', 30_000)],
    ['el código de Node sin mensaje', Object.assign(new Error(''), { code: 'ECONNREFUSED' })],
    ['un 502 con una página', answered(502, '<html>Bad Gateway</html>')],
    ['un 503 sin cuerpo', answered(503, undefined)],
    ['una página con un 200', answered(200, '<html>En mantenimiento</html>')],
    ['un objeto que no es un Error', { body: '<html></html>', response: { status: 502 } }],
    [
      'un error de entrada por ARCA caída',
      new InputValidationError('Falta', undefined, undefined, new Error('fetch failed')),
    ],
  ])('%s: sí', (_name, error) => {
    expect(isArcaDown(error)).toBe(true);
  });

  it.each<[string, unknown]>([
    ['un SOAP Fault, que llega con un 500', answered(500, FAULT)],
    ['un 404', answered(404, '<html>No está</html>')],
    ['un error de entrada', new InputValidationError('Falta el monto')],
    ['un archivo', Object.assign(new Error('ENOENT: no such file'), { code: 'ENOENT' })],
    ['nada', undefined],
  ])('%s: no', (_name, error) => {
    expect(isArcaDown(error)).toBe(false);
  });

  it('un 502 sigue sin ser un error de conexión para el resto de ARCLI', () => {
    expect(isUnreachableError(answered(502, '<html></html>'))).toBe(false);
  });
});
