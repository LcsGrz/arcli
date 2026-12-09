import { describe, expect, it } from 'vitest';

import { serializeError } from '../../../lib/errors/serialize-error';
import { assertClientCanBeSaved, clientChangesFromInput, clientDataFromInput } from '../client-input';

import { CLIENT_CUIT, CLIENT_DNI } from './client-store.fixtures';

/**
 * Lo escrito en `arcli clientes agregar` y `editar` (CLIENTES-1 PR 2), lo que dejó sin fijar Stryker en la 2.7: el
 * mensaje entero de cada error (con su campo y su sugerencia), los espacios de más y el país por código o por nombre.
 * Datos ficticios.
 */

async function failureOf(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    return serializeError(error);
  }

  throw new Error('no falló');
}

const countries = async () => [
  { code: 200, name: ' ARGENTINA ' },
  { code: 212, name: 'ESTADOS UNIDOS' },
];

describe('los errores de agregar, enteros', () => {
  it.each([
    ['contacto', 'El contacto no puede estar vacío.'],
    ['domicilio', 'El domicilio no puede estar vacío.'],
    ['idImpositivo', 'El ID impositivo no puede estar vacío.'],
    ['nombreFantasia', 'El nombre de fantasía no puede estar vacío.'],
  ])('%s en blanco', async (campo, error) => {
    expect(await failureOf(() => clientDataFromInput({ [campo]: ' ', paisDestino: '212' }))).toMatchObject({
      detalles: { campo },
      error,
    });
  });

  it.each([
    [
      'dos documentos',
      { cuit: CLIENT_CUIT, dni: CLIENT_DNI },
      { detalles: { campo: 'documento' }, sugerencia: 'Dejá uno: `--cuit`, `--cuil` o `--dni`.' },
    ],
    [
      'un alias inválido',
      { alias: '12345' },
      { detalles: { campo: 'alias' }, sugerencia: 'Usá un nombre corto para reconocerlo, como `acme`.' },
    ],
    [
      'un email inválido, nombrado sin espacios',
      { emails: [' no-es-un-email '] },
      {
        detalles: { campo: 'emails' },
        error: 'El email "no-es-un-email" no es válido.',
        sugerencia: 'Escribilo como `nombre@dominio.com`.',
      },
    ],
    [
      'una condición de IVA que no existe, nombrada sin espacios',
      { condicionIva: ' inscripto ' },
      {
        detalles: { campo: 'condicionIva' },
        error: 'La condición de IVA "inscripto" no existe.',
        sugerencia: expect.stringMatching(
          /^Usá uno de: cliente-del-exterior, consumidor-final, .+, sujeto-no-categorizado\.$/,
        ),
      },
    ],
    [
      'un CUIT del país con más de 11 dígitos, nombrado sin espacios',
      { cuitPais: ' 550000021261 ', paisDestino: '212' },
      {
        detalles: { campo: 'cuitPais' },
        error: '`--cuit-pais` 550000021261 no es válido: tiene que tener 11 dígitos.',
      },
    ],
    [
      'un CUIT del país con una letra al final',
      { cuitPais: '55000002126X', paisDestino: '212' },
      { detalles: { campo: 'cuitPais' } },
    ],
    [
      'el país 0',
      { paisDestino: '0' },
      { detalles: { campo: 'paisDestino' }, error: '`--pais-destino` 0 no es un país.' },
    ],
    [
      'un ID impositivo sin país',
      { idImpositivo: 'US-000-TEST' },
      {
        detalles: { campo: 'paisDestino' },
        error: 'Un cliente del exterior con CUIT del país o ID impositivo necesita el país.',
        sugerencia: 'Sumá `--pais-destino` con el código de ARCA del país.',
      },
    ],
    [
      'un país por nombre sin la tabla de ARCA',
      { paisDestino: 'Brasil' },
      {
        detalles: { campo: 'paisDestino' },
        sugerencia:
          'Por ejemplo, 212 para Estados Unidos. Están todos en el asistente: `arcli` > "Emitir factura" > "Factura de exportación E".',
      },
    ],
  ])('%s', async (_name, input, expected) => {
    expect(await failureOf(() => clientDataFromInput(input))).toMatchObject({
      codigo: 'INPUT_VALIDATION_ERROR',
      ...expected,
    });
  });

  it('sin razón social ni documento: el campo nombre y cómo completarlo', async () => {
    expect(await failureOf(async () => assertClientCanBeSaved({}))).toMatchObject({
      detalles: { campo: 'nombre' },
      sugerencia: 'Usá `--nombre`, o su documento con `--cuit`, `--cuil` o `--dni`.',
    });
  });
});

describe('lo escrito con espacios de más', () => {
  it('la condición de IVA, el CUIT del país y el país por código', async () => {
    expect(
      await clientDataFromInput({
        condicionIva: ' Responsable-Inscripto ',
        cuitPais: ' 55-00000212-6 ',
        paisDestino: ' 212 ',
      }),
    ).toEqual({ condicionIva: 1, cuitPais: '55000002126', pais: 212 });
  });
});

describe('el país: por código o por nombre', () => {
  it.each(['212x', 'x212'])('%s no es un código: es un nombre, que necesita la tabla', async (paisDestino) => {
    expect(await failureOf(() => clientDataFromInput({ paisDestino }))).toMatchObject({
      detalles: { campo: 'paisDestino' },
      error: `\`--pais-destino\` "${paisDestino}" tiene que ser el código de ARCA del país.`,
    });
  });

  it('con Argentina en la tabla, otro país por nombre se resuelve', async () => {
    expect(await clientDataFromInput({ paisDestino: 'Estados Unidos' }, countries)).toEqual({ pais: 212 });
  });

  it('Argentina por nombre, aunque la tabla la traiga con espacios: no es del exterior', async () => {
    expect(await failureOf(() => clientDataFromInput({ paisDestino: 'argentina' }, countries))).toMatchObject({
      error: 'Argentina no es un país del exterior: un cliente de acá va con su CUIT, CUIL o DNI.',
    });
  });
});

describe('editar: cambiar y vaciar el mismo dato nombra los dos flags', () => {
  it.each([
    ['nombreFantasia', { nombreFantasia: 'Otro' }, '`--sin-nombre-fantasia` y `--nombre-fantasia` juntos no'],
    ['emails', { emails: ['otro@example.com'] }, '`--sin-email` y `--email` juntos no'],
  ] as const)('%s', async (field, input, message) => {
    expect(await failureOf(() => clientChangesFromInput({ ...input, clear: [field] }))).toMatchObject({
      detalles: { campo: field },
      error: expect.stringContaining(message),
    });
  });
});
