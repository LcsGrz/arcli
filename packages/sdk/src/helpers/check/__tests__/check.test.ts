import { describe, expect, it, vi } from 'vitest';

import type { ArcaServices } from '../../../arca/services/index.js';
import { ArcaError } from '../../../arca/transport/errors.js';
import { constatar } from '../check.js';
import { armarQr, type ComprobanteQr, leerQr } from '../qr.js';

const unidentified: ComprobanteQr = {
  autorizacion: { codigo: '75123456789012', tipo: 'CAE' },
  cotizacion: 1,
  cuit: '20333333334',
  fecha: '2026-12-01',
  moneda: 'PES',
  numero: 7,
  puntoVenta: 4,
  tipo: 1,
  total: 12_100.5,
};
const voucher: ComprobanteQr = { ...unidentified, receptor: { numero: '30500010912', tipo: 80 } };
/** Lo que arma hoy `@arcli/pdf` para ese comprobante. */
const JSON_OF_PDF =
  '{"ver":1,"fecha":"2026-12-01","cuit":20333333334,"ptoVta":4,"tipoCmp":1,"nroCmp":7,"importe":12100.5,"moneda":"PES","ctz":1,"tipoDocRec":80,"nroDocRec":30500010912,"tipoCodAut":"E","codAut":75123456789012}';
const link = (json: string, base = 'https://www.arca.gob.ar/fe/qr/') =>
  `${base}?p=${Buffer.from(json).toString('base64')}`;
const changing = (changes: object) => link(JSON.stringify({ ...(JSON.parse(JSON_OF_PDF) as object), ...changes }));

describe('el QR', () => {
  it('es igual, byte por byte, al que arma @arcli/pdf', () => {
    expect(armarQr(voucher)).toBe(link(JSON_OF_PDF, 'https://www.afip.gob.ar/fe/qr/'));
  });

  it.each([
    ['con receptor', voucher],
    ['sin identificar al receptor', unidentified],
    [
      'en dólares y con CAEA',
      {
        ...voucher,
        autorizacion: { codigo: '36123456789012', tipo: 'CAEA' as const },
        cotizacion: 1450.5,
        moneda: 'DOL',
      },
    ],
  ])('se lee lo que se armó: %s', (_case, data) => {
    expect(leerQr(armarQr(data))).toEqual(data);
  });

  it('lee la dirección nueva, espacios alrededor, el = escapado y números como texto', () => {
    expect(leerQr(` ${link(JSON_OF_PDF).replaceAll('=', (match, at: number) => (at > 35 ? '%3D' : match))}\n`)).toEqual(
      voucher,
    );
    expect(leerQr(changing({ cuit: '20333333334', importe: '12100.50', nroCmp: '7' }))).toEqual(voucher);
  });

  it.each([
    ['otro sitio', 'https://www.arca.gob.ar.estafa.com/fe/qr/?p=e30='],
    ['sin https', 'http://www.arca.gob.ar/fe/qr/?p=e30='],
    ['cualquier texto', 'hola'],
    ['sin datos', 'https://www.arca.gob.ar/fe/qr/'],
    ['algo que no es JSON', link('hola')],
    ['una lista', link('[]')],
    ['otra versión', changing({ ver: 2 })],
    ['un CUIT con el dígito mal', changing({ cuit: 20333333335 })],
    ['una fecha que no existe', changing({ fecha: '2026-02-30' })],
    ['un importe negativo', changing({ importe: -1 })],
    ['un CAE corto', changing({ codAut: 123 })],
    ['sin número', changing({ nroCmp: null })],
    ['medio receptor', changing({ nroDocRec: null })],
  ])('no lee %s', (_case, text) => {
    expect(() => leerQr(text)).toThrow(ArcaError);
  });

  it('no arma uno que no se podría leer', () => {
    expect(() => armarQr({ ...voucher, cuit: '123' })).toThrow('El dato cuit del QR falta o no es válido.');
  });
});

describe('constatar', () => {
  type Answer = NonNullable<
    Awaited<ReturnType<ArcaServices['wscdc']['ComprobanteConstatar']>>['ComprobanteConstatarResult']
  >;
  const arca = (answer: Answer | undefined) => {
    const ComprobanteConstatar = vi.fn<ArcaServices['wscdc']['ComprobanteConstatar']>(async () =>
      Promise.resolve(answer ? { ComprobanteConstatarResult: answer } : {}),
    );

    return { ComprobanteConstatar, services: { wscdc: { ComprobanteConstatar } as unknown as ArcaServices['wscdc'] } };
  };

  it('desde el enlace del QR, con los datos como los pide ARCA', async () => {
    const { ComprobanteConstatar, services } = arca({ Resultado: 'A' });

    expect(await constatar(services, armarQr(voucher))).toEqual({
      comprobante: voucher,
      estado: 'autorizado',
      motivos: [],
    });
    expect(ComprobanteConstatar.mock.calls[0]?.[0]).toEqual({
      CmpReq: {
        CbteFch: '20261201',
        CbteModo: 'CAE',
        CbteNro: 7,
        CbteTipo: 1,
        CodAutorizacion: '75123456789012',
        CuitEmisor: 20_333_333_334,
        DocNroReceptor: '30500010912',
        DocTipoReceptor: '80',
        ImpTotal: 12_100.5,
        PtoVta: 4,
      },
    });
  });

  it('dice qué no coincide', async () => {
    const { services } = arca({
      Observaciones: { Obs: [{ Code: 110, Msg: 'El importe no coincide' }] },
      Resultado: 'R',
    });

    expect(await constatar(services, voucher)).toMatchObject({
      estado: 'no coincide',
      motivos: [{ codigo: 110, mensaje: 'El importe no coincide' }],
    });
  });

  it.each<[string, Answer | undefined]>([
    ['falta el receptor', { Observaciones: { Obs: [{ Code: 113, Msg: 'x' }] }, Resultado: 'R' }],
    ['hay un error', { Errors: { Err: [{ Code: 600, Msg: 'x' }] }, Resultado: 'R' }],
    ['rechaza sin decir por qué', { Resultado: 'R' }],
    ['no dice el resultado', {}],
    ['viene vacía', undefined],
  ])('si %s, queda sin revisar', async (_case, answer) => {
    expect((await constatar(arca(answer).services, voucher)).estado).toBe('sin revisar');
  });
});
