import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { commandAnswer, errorAnswer } from '../mcp-answer';
import { withoutPrivateData } from '../shown-fields';

const read = ({ content }: ReturnType<typeof errorAnswer>) => JSON.parse(content[0]?.text ?? '') as unknown;
const call = { args: [], environment: 'testing', shown: z.object({ total: z.number() }) } as const;

describe('withoutPrivateData', () => {
  it.each([
    ['No se pudo leer /Users/ana/arcli/clave.key.', 'No se pudo leer (ruta oculta)'],
    ['En `C:\\Users\\Ana María\\cert.crt`: vencido', 'En `(ruta oculta)`: vencido'],
    ['Está en .../arcli/key.pem', 'Está en (ruta oculta)'],
    ['Está en ~/Library/arcli', 'Está en (ruta oculta)'],
    ['El CBU 0110599520000012345678 no es válido', 'El CBU (cuenta oculta) no es válido'],
  ])('%s', (text, expected) => {
    expect(withoutPrivateData(text)).toBe(expected);
  });

  it.each([
    'Guía: https://arcli.com.ar/empezar/certificado-testing/',
    'Venció el 01/11/2026. CAE 86000000000001, CUIT 30-70996581-2.',
    'Usá `arcli comprobantes --periodo 11/2026`.',
    'Entre $ 1.000,50 y $ 2.000',
  ])('no toca: %s', (text) => {
    expect(withoutPrivateData(text)).toBe(text);
  });
});

describe('errorAnswer', () => {
  it('codigo, error y sugerencia, sin los detalles', () => {
    const error = {
      codigo: 'ARCA_UNAVAILABLE',
      detalles: { archivo: '/Users/ana/key.pem' },
      error: 'ARCA no contesta.',
      sugerencia: 'Probá de nuevo.',
    };

    expect(errorAnswer(error, 'testing').isError).toBe(true);
    expect(read(errorAnswer(error, 'testing'))).toEqual({
      codigo: 'ARCA_UNAVAILABLE',
      entorno: 'testing',
      error: 'ARCA no contesta.',
      sugerencia: 'Probá de nuevo.',
    });
  });

  it('los campos con problemas, con el texto y sin nada más', () => {
    const detalles = [{ mensaje: 'Falta. Ver /Users/ana/x', ruta: ['montoTotal'], valor: 'secreto' }];

    expect(read(errorAnswer({ codigo: 'INPUT_VALIDATION_ERROR', detalles, error: 'Mal.', sugerencia: null }))).toEqual({
      campos: [{ mensaje: 'Falta. Ver (ruta oculta)', ruta: ['montoTotal'] }],
      codigo: 'INPUT_VALIDATION_ERROR',
      error: 'Mal.',
      sugerencia: null,
    });
  });

  it('un cliente que no está: sin los nombres de otros', () => {
    const error = { codigo: 'CLIENT_NOT_FOUND', error: 'No está "x".', sugerencia: 'Parecidos: Ana Pérez.' };

    expect(read(errorAnswer(error))).toMatchObject({ error: 'No está "x".', sugerencia: null });
  });

  it.each([undefined, 'texto', { codigo: 'UN_CODIGO_NUEVO', error: 'secreto', sugerencia: 'secreto' }])(
    'uno que no está en la lista no muestra su texto: %j',
    (error) => {
      expect(read(errorAnswer(error))).toMatchObject({
        error: expect.stringContaining('no pudo contestar'),
        sugerencia: null,
      });
    },
  );
});

describe('commandAnswer', () => {
  it('el resultado con su entorno, en una línea', () => {
    expect(commandAnswer(call, { code: 0, stderr: '', stdout: '\n{ "total": 1 }\n' })).toEqual({
      content: [{ text: '{"entorno":"testing","total":1}', type: 'text' }],
    });
  });

  it('el error, aunque antes venga un aviso en texto', () => {
    const stderr =
      'Aviso: algo {raro}\n\n{\n  "codigo": "VOUCHER_NOT_FOUND",\n  "error": "No está.",\n  "sugerencia": null\n}\n';

    expect(read(commandAnswer(call, { code: 1, stderr, stdout: '' }))).toMatchObject({ codigo: 'VOUCHER_NOT_FOUND' });
  });

  it.each(['', 'no es JSON', '{"total":"secreto"}'])('una salida con otra forma no sale: %j', (stdout) => {
    const result = commandAnswer(call, { code: 0, stderr: '', stdout });

    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).not.toContain('secreto');
  });
});
