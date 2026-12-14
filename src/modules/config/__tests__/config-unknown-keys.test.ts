import { describe, expect, it } from 'vitest';

import { withUnknownKeys } from '../config-unknown-keys';

describe('withUnknownKeys', () => {
  it('devuelve las desconocidas de primer nivel y las de objetos conocidos, también debajo de default y optional', () => {
    const written = { cuit: '20123456786', emisor: {}, exportacion: { cert: {}, key: {} } };
    const source = {
      ...written,
      claveNueva: [1, 2],
      emisor: { nuevoCampo: 'x' },
      exportacion: { cert: { otroEntorno: 'a.crt' }, key: {} },
    };

    expect(withUnknownKeys(written, source)).toEqual({
      claveNueva: [1, 2],
      cuit: '20123456786',
      emisor: { nuevoCampo: 'x' },
      exportacion: { cert: { otroEntorno: 'a.crt' }, key: {} },
    });
  });

  it('lo escrito gana y una clave conocida que no está en lo escrito no vuelve', () => {
    const written = { monedaPorDefecto: 'PES' };
    const source = { monedaPorDefecto: 'usd', puntoVentaPorDefecto: 4 };

    expect(withUnknownKeys(written, source)).toEqual({ monedaPorDefecto: 'PES' });
  });

  it('no mira adentro de las listas: una clave nueva en una cuenta no se conserva', () => {
    const written = { cuentas: [{ cbu: '0110599520000012345678', nombre: 'cuenta-5678' }] };
    const source = { cuentas: [{ cbu: '0110599520000012345678', nombre: 'cuenta-5678', banco: 'Nación' }] };

    expect(withUnknownKeys(written, source)).toEqual(written);
  });

  it('no cambia lo que recibe', () => {
    const written = { emisor: {} };
    const source = { emisor: { nuevoCampo: { a: 1 } } };

    const result = withUnknownKeys(written, source);

    expect(written).toEqual({ emisor: {} });
    expect(result.emisor).not.toBe(source.emisor);
  });
});
