import { describe, expect, it } from 'vitest';

import { resolvePdfIssuer } from '../../pdf/pdf-issuer';
import { issuerExtras, savedIssuerOf } from '../voucher-record-issuer';

/*
 * Los datos del emisor que van en el PDF, guardados con cada comprobante emitido: los de la config de ese momento, para
 * rehacer el PDF aunque después cambie (una mudanza). Van en `extras`, con espacio de nombres propio, como datos: el
 * diseño del PDF los formatea.
 */

const EMISOR = {
  condicionIva: 'responsable-inscripto',
  domicilio: 'Calle 123, Ciudad',
  iibb: '901-123456-7',
  inicioActividades: '20200301',
  logo: '/carpeta/logo.png',
  razonSocial: 'Empresa de Prueba SA',
} as const;

describe('issuerExtras: el emisor de la config, para guardar', () => {
  it('guarda razón social, domicilio, IIBB, inicio de actividades (en ISO) y condición de IVA, sin el logo', () => {
    expect(issuerExtras(EMISOR)).toEqual({
      'arcli.emisor': {
        condicionIva: 'responsable-inscripto',
        domicilio: 'Calle 123, Ciudad',
        iibb: '901-123456-7',
        inicioActividades: '2020-03-01',
        razonSocial: 'Empresa de Prueba SA',
      },
    });
  });

  // Lo que no estaba configurado no se guarda: una clave que falta es "no estaba", no un valor vacío.
  it('solo lo que estaba configurado; sin ningún dato, nada', () => {
    expect(issuerExtras({ razonSocial: 'Empresa de Prueba SA' })).toEqual({
      'arcli.emisor': { razonSocial: 'Empresa de Prueba SA' },
    });
    expect(issuerExtras({})).toBeUndefined();
    expect(issuerExtras({ logo: '/carpeta/logo.png' })).toBeUndefined();
    expect(issuerExtras(undefined)).toBeUndefined();
  });
});

describe('savedIssuerOf: el emisor guardado, para rehacer el PDF', () => {
  it('vuelve con la forma de la config y sirve para resolvePdfIssuer como la config de ese momento', () => {
    const saved = savedIssuerOf({ extras: issuerExtras(EMISOR) });

    expect(saved).toEqual({
      condicionIva: 'responsable-inscripto',
      domicilio: 'Calle 123, Ciudad',
      iibb: '901-123456-7',
      inicioActividades: '20200301',
      razonSocial: 'Empresa de Prueba SA',
    });
    expect(resolvePdfIssuer({ cuit: '20111111112', emisor: saved ?? {} }, 'a')).toEqual(
      resolvePdfIssuer({ cuit: '20111111112', emisor: EMISOR }, 'a'),
    );
  });

  // Una base de la 2.8 no lo tiene, y `extras` lo puede tocar cualquiera (es JSON libre): lo que no se entiende no se
  // usa, y quien rehace el PDF sigue con la config.
  it('sin emisor guardado, o con uno que no se entiende, no hay', () => {
    expect(savedIssuerOf({})).toBeUndefined();
    expect(savedIssuerOf({ extras: { wsfex: { fechaPago: '2026-11-30' } } })).toBeUndefined();
    expect(savedIssuerOf({ extras: { 'arcli.emisor': 'Empresa' } })).toBeUndefined();
    expect(savedIssuerOf({ extras: { 'arcli.emisor': { inicioActividades: '1/03/2020' } } })).toBeUndefined();
    expect(savedIssuerOf({ extras: { 'arcli.emisor': { condicionIva: 'otra' } } })).toBeUndefined();
  });

  // Una versión nueva puede cambiar lo que acepta la config (una condición de IVA que ya no existe): lo que sigue
  // valiendo se usa igual, y lo que no, sale de la config de hoy.
  it('un campo que no pasa la validación de hoy no se lleva al resto', () => {
    expect(
      savedIssuerOf({
        extras: {
          'arcli.emisor': { condicionIva: 'valor-viejo', inicioActividades: '2020-03-01', razonSocial: 'Empresa SA' },
        },
      }),
    ).toEqual({ inicioActividades: '20200301', razonSocial: 'Empresa SA' });
  });
});
