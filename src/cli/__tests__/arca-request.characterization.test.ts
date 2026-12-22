import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createSoapArca } from '../../services/arca/__tests__/arca-soap.fixture';
import { readTag } from '../../testing/arca-soap';
import { createProgram } from '../program';

import { ARCA_REQUEST_CASES, CLIENT, FE, SPECIAL_ITEMS } from './arca-request.fixture';
import { answerAssociated, CLOCK_CONFIG, sdk, setClock, useClockFixture } from './clock.fixture';

/**
 * La solicitud exacta de cada comprobante (ARQ-4): lo que recibe el SDK y el XML que saldria a ARCA, con el SDK y
 * node-soap de verdad para la llamada que emite y el HTTP reemplazado. Cada caso es un archivo de
 * `__golden__/solicitudes/`: un cambio ahi es un cambio en lo que se le manda a ARCA. Se regeneran con
 * `bun run test src/cli/__tests__/arca-request.characterization.test.ts -u`.
 */

vi.mock('@arcasdk/core', async (original) =>
  (await import('./clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);

const profile = useClockFixture();

let xml: string[] = [];

const envelope = (body: string) =>
  `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>${body}</soap:Body></soap:Envelope>`;

const WSFE_ANSWER = envelope(
  [
    '<FECAESolicitarResponse xmlns="http://ar.gov.afip.dif.FEV1/"><FECAESolicitarResult>',
    '<FeCabResp><Cuit>20123456786</Cuit><PtoVta>3</PtoVta><Resultado>A</Resultado></FeCabResp>',
    '<FeDetResp><FECAEDetResponse><CbteDesde>42</CbteDesde><CbteHasta>42</CbteHasta><Resultado>A</Resultado>',
    '<Observaciones><Obs><Code>10217</Code><Msg>Aviso</Msg></Obs></Observaciones>',
    '<CAE>76463926585341</CAE><CAEFchVto>20261120</CAEFchVto></FECAEDetResponse></FeDetResp>',
    '<Events><Evt><Code>39</Code><Msg>Evento</Msg></Evt></Events>',
    '</FECAESolicitarResult></FECAESolicitarResponse>',
  ].join(''),
);

/** La E de la solicitud, autorizada: ARCA contesta con el mismo tipo, punto de venta y número. */
const wsfexAnswer = (sent: string) =>
  envelope(
    [
      '<FEXAuthorizeResponse xmlns="http://ar.gov.afip.dif.fexv1/"><FEXAuthorizeResult>',
      `<FEXResultAuth><Id>42</Id><Cuit>20123456786</Cuit><Cbte_tipo>${readTag(sent, 'Cbte_Tipo')}</Cbte_tipo><Punto_vta>3</Punto_vta>`,
      `<Cbte_nro>${readTag(sent, 'Cbte_nro')}</Cbte_nro><Cae>76463926585399</Cae><Fch_venc_Cae>20261120</Fch_venc_Cae>`,
      '<Fch_cbte>20261110</Fch_cbte><Resultado>A</Resultado><Reproceso>N</Reproceso><Motivos_Obs/></FEXResultAuth>',
      '<FEXErr><ErrCode>0</ErrCode><ErrMsg>OK</ErrMsg></FEXErr>',
      '<FEXEvents><EventCode>0</EventCode><EventMsg>Ok</EventMsg></FEXEvents>',
      '</FEXAuthorizeResult></FEXAuthorizeResponse>',
    ].join(''),
  );

beforeEach(async () => {
  const serve = (answer: (sent: string) => string) => (sent: string) => {
    xml.push(sent);

    return { body: answer(sent) };
  };
  const wsfe = await createSoapArca(
    'wsfe',
    serve(() => WSFE_ANSWER),
  );
  const wsfex = await createSoapArca('wsfex', serve(wsfexAnswer));

  xml = [];
  sdk.wsfe.createVoucher.mockImplementation((voucher: never) => wsfe.electronicBillingService.createVoucher(voucher));
  sdk.wsfex.authorize.mockImplementation((input: never) => wsfex.wsfexService.authorize(input));
  profile.writeConfig(profile.configWith(profile.healthy, CLOCK_CONFIG));
  // El mediodia de Argentina.
  setClock(new Date('2026-11-10T15:00:00Z'));
});

async function emit(args: readonly string[]): Promise<Record<string, unknown>> {
  await createProgram().parseAsync(['node', 'arcli', ...args, '--emitir', '--json', '--bruto']);

  return JSON.parse(profile.stdout) as Record<string, unknown>;
}

describe('la solicitud que recibe ARCA', () => {
  it.each(ARCA_REQUEST_CASES.map(([name, args, associated = {}]) => [name, args, associated] as const))(
    '%s',
    async (name, args, associated) => {
      answerAssociated(associated);

      const json = await emit(args);
      const calls = [...sdk.wsfe.createVoucher.mock.calls, ...sdk.wsfex.authorize.mock.calls];

      expect(calls).toHaveLength(1);
      expect(xml).toHaveLength(1);

      const [request] = calls[0] as [Record<string, unknown>];

      // Lo que se muestra en `solicitud` es lo que se mando, con las claves en el mismo orden.
      expect(JSON.stringify(json.solicitud)).toBe(JSON.stringify('Cmp' in request ? request.Cmp : request));

      const text = [
        `$ arcli ${args.join(' ')}`,
        '--- SDK ---',
        JSON.stringify(request, null, 2),
        '--- SOAP ---',
        xml[0]!.replaceAll('><', '>\n<'),
        '',
      ].join('\n');

      await expect(text).toMatchFileSnapshot(`__golden__/solicitudes/${name}.txt`);
    },
  );

  it('con --cargar, la E con precio 0, bonificación (99) y anticipo (97) manda lo mismo que con --item', async () => {
    const path = join(profile.configDirectory, 'e.json');

    writeFileSync(
      path,
      JSON.stringify({
        cliente: 'ACME LLC',
        domicilioCliente: '123 Main St',
        items: [
          { cantidad: 1, descripcion: 'Producto', precioUnitario: 1530, unidad: 'unidad' },
          { cantidad: 2, descripcion: 'Muestra sin cargo', precioUnitario: 0 },
          { cantidad: 1, descripcion: 'Descuento', precioUnitario: -10, unidad: 'bonificación' },
          { cantidad: 1, descripcion: 'Anticipo', precioUnitario: -20, unidad: 97 },
        ],
        paisDestino: 212,
      }),
    );
    await emit(['fe', '--cargar', path]);

    const [[fromFile]] = sdk.wsfex.authorize.mock.calls as unknown as [[{ Cmp: Record<string, unknown> }]];

    sdk.wsfex.authorize.mockClear();
    await createProgram().parseAsync(['node', 'arcli', 'fe', ...CLIENT, ...SPECIAL_ITEMS, '--emitir', '--json']);

    const [[fromFlags]] = sdk.wsfex.authorize.mock.calls as unknown as [[{ Cmp: Record<string, unknown> }]];

    expect(fromFile.Cmp.Items).toEqual(fromFlags.Cmp.Items);
    expect(fromFile.Cmp).toMatchObject({ Imp_total: 1500 });
  });

  it('un lote: cada solicitud con su número y sus datos', async () => {
    const path = join(profile.configDirectory, 'lote.json');
    const item = { concepto: 'servicios', ivaReceptor: 'consumidor-final', tipoDocumento: 'consumidor-final' };

    writeFileSync(path, JSON.stringify([1000, 2000].map((montoTotal) => ({ ...item, montoTotal }))));
    sdk.wsfe.getLastVoucher.mockResolvedValueOnce({ cbteNro: 41 }).mockResolvedValueOnce({ cbteNro: 42 });
    await emit(['fc', '--cargar', path]);

    expect(sdk.wsfe.createVoucher.mock.calls.map(([request]) => request as unknown)).toMatchObject([
      { CbteDesde: 42, CbteHasta: 42, ImpTotal: 1000 },
      { CbteDesde: 43, CbteHasta: 43, ImpTotal: 2000 },
    ]);
  });
});

describe('la respuesta de ARCA, del XML al JSON', () => {
  it('fc con una observación y un evento', async () => {
    expect(await emit(['fc', '-m', '1000', '--cs', '--cfinal'])).toMatchObject({
      cae: '76463926585341',
      caeVencimiento: '20261120',
      errores: [],
      estado: 'observado',
      eventos: [{ codigo: 39, mensaje: 'Evento' }],
      observaciones: ['Aviso'],
      resultado: 'A',
    });
  });

  it('fe', async () => {
    expect(await emit(FE)).toMatchObject({
      cae: '76463926585399',
      caeVencimiento: '20261120',
      errores: [],
      estado: 'aprobado',
      eventos: [],
      resultado: 'A',
    });
  });
});
