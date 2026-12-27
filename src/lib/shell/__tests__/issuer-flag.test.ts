import { afterEach, describe, expect, it } from 'vitest';

import { setRunIssuer } from '../../identity/run-issuer';
import { issuerFlagReplacer, withIssuerFlag, withIssuerFlags } from '../issuer-flag';

const CUIT = '30709965812';
const severalIssuers = () => setRunIssuer(() => ({ cuit: CUIT, hasOthers: true }));

afterEach(() => setRunIssuer(() => undefined));

const SAME = [
  'arcli emisores usar estudio',
  'arcli programadas activar',
  'arcli programadas desactivar',
  'arcli temas usar dracula',
  'arcli completado instalar',
  'arcli fc --ayuda',
  'arcli ayuda',
  'arcli',
  'arcli --version',
  'arcli --cuit',
  'npm install -g arcli',
];

describe('withIssuerFlag', () => {
  it.each([
    ['arcli fc 1.000,50 --cfinal', `arcli fc --emisor ${CUIT} 1.000,50 --cfinal`],
    // `rc` también está adentro de `arcli`.
    ['arcli rc 1', `arcli rc --emisor ${CUIT} 1`],
    ['arcli pendientes', `arcli pendientes --emisor ${CUIT}`],
    ['arcli config ruta', `arcli config --emisor ${CUIT} ruta`],
    // En `constatar`, `--emisor` es quien emitió el comprobante.
    ['arcli constatar fa 3-1 --emisor 20333333334', `arcli --emisor ${CUIT} constatar fa 3-1 --emisor 20333333334`],
    // Entre comillas es un dato, no un flag.
    ['arcli fc 1 -d "sin --emisor x"', `arcli fc --emisor ${CUIT} 1 -d "sin --emisor x"`],
    ["arcli fc 1 -d 'ver --ayuda'", `arcli fc --emisor ${CUIT} 1 -d 'ver --ayuda'`],
  ])('con varios CUIT, %s', (command, expected) => {
    severalIssuers();

    expect(withIssuerFlag(command)).toBe(expected);
    if (!command.startsWith('arcli constatar')) expect(withIssuerFlag(expected)).toBe(expected);
  });

  it.each(SAME)('%s queda igual', (command) => {
    severalIssuers();

    expect(withIssuerFlag(command)).toBe(command);
  });

  it.each(['arcli fc 1', 'arcli constatar fa 3-1', ...SAME])('con un solo CUIT, %s queda igual', (command) => {
    expect(withIssuerFlag(command)).toBe(command);
    expect(withIssuerFlags(`Corré \`${command}\`.`)).toBe(`Corré \`${command}\`.`);
    expect(issuerFlagReplacer('comando', command)).toBe(command);
  });
});

it('en un texto, solo lo que está entre backticks', () => {
  severalIssuers();

  expect(withIssuerFlags('El arcli fc de antes: `arcli pendientes` o `--emitir`.')).toBe(
    `El arcli fc de antes: \`arcli pendientes --emisor ${CUIT}\` o \`--emitir\`.`,
  );
});

it('en un JSON, `comando` y los comandos que nombra un texto; los demás datos no', () => {
  severalIssuers();

  const json = {
    comando: 'arcli pdf generar 1',
    descripcion: 'arcli fc 1',
    sugerencia: 'Usá `arcli estado`.',
    total: 5,
  };

  expect(JSON.parse(JSON.stringify(json, issuerFlagReplacer))).toEqual({
    comando: `arcli pdf --emisor ${CUIT} generar 1`,
    descripcion: 'arcli fc 1',
    sugerencia: `Usá \`arcli estado --emisor ${CUIT}\`.`,
    total: 5,
  });
});
