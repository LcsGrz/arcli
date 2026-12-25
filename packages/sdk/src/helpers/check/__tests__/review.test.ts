import { describe, expect, it } from 'vitest';

import { ArcaError } from '../../../arca/transport/errors.js';
import { type RespuestasSimuladas, simularArca } from '../../../testing/index.js';
import { armarQr } from '../qr.js';
import { revisarFactura } from '../review.js';

const voucher = {
  autorizacion: { codigo: '75123456789012', tipo: 'CAE' },
  cuit: '20333333334',
  fecha: '2026-12-01',
  numero: 7,
  puntoVenta: 4,
  tipo: 11,
  total: 100,
} as const;
const good = {
  ws_sr_constancia_inscripcion: {
    getPersona_v2: () => ({ personaReturn: { datosGenerales: { estadoClave: 'ACTIVO', razonSocial: 'PRUEBA SA' } } }),
  },
  wsapoc: { GetPublicacionAPOC: () => ({ GetPublicacionAPOCResult: { codigo: '0', descripcion: 'OK' } }) },
  wscdc: { ComprobanteConstatar: () => ({ ComprobanteConstatarResult: { Resultado: 'A' } }) },
} satisfies RespuestasSimuladas;

const review = async (respuestas: RespuestasSimuladas = {}) =>
  revisarFactura(simularArca({ respuestas: { ...good, ...respuestas } }).arca.servicios, voucher);

describe('revisarFactura', () => {
  it('junta lo de los tres servicios, y cada parte dice de cuál salió', async () => {
    expect(await review()).toEqual({
      apocrifo: { figura: false, publicaciones: [], revisado: true, servicio: 'wsapoc' },
      autorizacion: { coincide: true, motivos: [], revisado: true, servicio: 'wscdc' },
      comprobante: voucher,
      emisor: {
        persona: { actividades: [], avisos: [], cuit: '20333333334', estado: 'ACTIVO', nombre: 'PRUEBA SA' },
        revisado: true,
        servicio: 'ws_sr_constancia_inscripcion',
      },
    });
  });

  it('acepta el enlace del QR', async () => {
    const { arca } = simularArca({ respuestas: good });

    expect(
      (await revisarFactura(arca.servicios, armarQr({ ...voucher, cotizacion: 1, moneda: 'PES' }))).comprobante.total,
    ).toBe(100);
  });

  it('un importe cambiado dice qué no coincide', async () => {
    const Obs = [{ Code: 110, Msg: 'El importe total no se corresponde.' }];

    expect(
      (
        await review({
          wscdc: {
            ComprobanteConstatar: () => ({ ComprobanteConstatarResult: { Observaciones: { Obs }, Resultado: 'R' } }),
          },
        })
      ).autorizacion,
    ).toMatchObject({ coincide: false, motivos: [{ codigo: 110 }], revisado: true });
  });

  it('un emisor apócrifo', async () => {
    const PublicacionAPOC = [
      { Cuit: 20333333334, Descripcion: 'APOC', FechaCondicion: '01/02/2020', FechaPublicacion: '03/04/2021' },
    ];

    expect(
      (
        await review({
          wsapoc: {
            GetPublicacionAPOC: () => ({ GetPublicacionAPOCResult: { codigo: '0', resultados: { PublicacionAPOC } } }),
          },
        })
      ).apocrifo,
    ).toMatchObject({
      figura: true,
      publicaciones: [{ descripcion: 'APOC', detectado: '01/02/2020', publicado: '03/04/2021' }],
    });
  });

  it('un emisor que no está en el padrón es un dato, no una falla', async () => {
    const { emisor } = await review({
      ws_sr_constancia_inscripcion: {
        getPersona_v2: () => {
          throw new ArcaError('ERROR_SOAP', 'x', {
            enviado: true,
            falla: { codigo: 'soap:Server', mensaje: 'No existe persona con ese Id' },
          });
        },
      },
    });

    expect(emisor).toEqual({ revisado: true, servicio: 'ws_sr_constancia_inscripcion' });
  });

  it('lo que falla queda sin revisar, y lo demás sale igual', async () => {
    const fail = (): never => {
      throw new ArcaError('SERVICIO_NO_AUTORIZADO', 'Falta autorizarlo.', { enviado: false });
    };
    const result = await review({
      ws_sr_constancia_inscripcion: { getPersona_v2: fail },
      wsapoc: { GetPublicacionAPOC: fail },
    });

    expect(result).toMatchObject({
      apocrifo: { error: { codigo: 'SERVICIO_NO_AUTORIZADO' }, revisado: false, servicio: 'wsapoc' },
      autorizacion: { coincide: true },
      emisor: { error: { codigo: 'SERVICIO_NO_AUTORIZADO' }, revisado: false },
    });
    expect(result.apocrifo).not.toHaveProperty('figura');
  });

  it.each([
    ['un código de error', { codigo: '200', descripcion: 'Token vencido' }],
    ['una respuesta vacía', {}],
  ])('wsapoc con %s no quiere decir que no figure', async (_name, GetPublicacionAPOCResult) => {
    expect(
      (await review({ wsapoc: { GetPublicacionAPOC: () => ({ GetPublicacionAPOCResult }) } })).apocrifo,
    ).toMatchObject({ error: { codigo: 'ERROR_ARCA' }, revisado: false });
  });

  it('si wscdc no aceptó la consulta, el comprobante no se da por malo', async () => {
    expect(
      (
        await review({
          wscdc: {
            ComprobanteConstatar: () => ({
              ComprobanteConstatarResult: { Errors: { Err: [{ Code: 500, Msg: 'x' }] } },
            }),
          },
        })
      ).autorizacion,
    ).toMatchObject({ error: { message: expect.stringContaining('500 x') }, revisado: false });
  });
});
