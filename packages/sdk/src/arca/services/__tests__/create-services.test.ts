import type { ServerResponse } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, expectTypeOf, it } from 'vitest';

import { startHttpsServer } from '../../transport/__tests__/https-server.js';
import { ArcaError } from '../../transport/errors.js';
import type { ArcaEvent } from '../../transport/events.js';
import { createServices, type ReadOnlyArcaServices, type ServicesOptions } from '../create-services.js';
import { type ArcaServices, DEFINITIONS } from '../index.js';

let server: Awaited<ReturnType<typeof startHttpsServer>>;
let answer: (response: ServerResponse) => void;
let logins: string[];

const envelope = (body: string) =>
  `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body>${body}</s:Body></s:Envelope>`;
const answering = (body: string) => {
  answer = (response) => response.end(envelope(body));
};
/** Lo que recibió ARCA adentro del `Body`. */
const received = () => /<soap:Body>(.*)<\/soap:Body>/s.exec(server.received[0]?.body ?? '')?.[1];

function services(extra: Partial<ServicesOptions> = {}): ArcaServices {
  const names = [
    'wEnysa',
    'wsfe',
    'wsfex',
    'wsapoc',
    'wsfecred',
    'veconsumerws',
    'ws_sr_constancia_inscripcion',
    'ws_sr_padron_a13',
  ];

  return createServices({
    acceso: {
      entorno: extra.entorno ?? 'testing',
      ticket: async (servicio) => {
        logins.push(servicio);

        return { sign: 'S', token: 'T&', vence: '' };
      },
    },
    agente: server.agent,
    cuit: '20-11111111-2',
    direcciones: Object.fromEntries(names.map((name) => [name, server.url])),
    entorno: 'testing',
    ...extra,
  });
}

async function failure(promise: Promise<unknown>): Promise<ArcaError> {
  const error: unknown = await promise.catch((reason: unknown) => reason);

  expect(error).toBeInstanceOf(ArcaError);

  return error as ArcaError;
}

beforeAll(async () => {
  server = await startHttpsServer((response) => answer(response));
});
afterAll(() => server.close());
beforeEach(() => {
  server.received.length = 0;
  logins = [];
});

describe('el pedido', () => {
  it('va en el orden del WSDL, con la credencial, aunque el objeto esté en otro', async () => {
    answering('<FECompUltimoAutorizadoResponse/>');
    await services().wsfe.FECompUltimoAutorizado({ CbteTipo: 11, PtoVta: 4 });

    expect(received()).toBe(
      '<n1:FECompUltimoAutorizado xmlns:n1="http://ar.gov.afip.dif.FEV1/"><n1:Auth><n1:Token>T&amp;</n1:Token><n1:Sign>S</n1:Sign><n1:Cuit>20111111112</n1:Cuit></n1:Auth><n1:PtoVta>4</n1:PtoVta><n1:CbteTipo>11</n1:CbteTipo></n1:FECompUltimoAutorizado>',
    );
    expect(server.received[0]?.headers['content-type']).toContain(
      'action="http://ar.gov.afip.dif.FEV1/FECompUltimoAutorizado"',
    );
    expect(logins).toEqual(['wsfe']);
  });

  it('con la credencial mezclada con los datos (wsfex)', async () => {
    answering('<FEXGetLast_CMPResponse/>');
    await services().wsfex.FEXGetLast_CMP({ Auth: { Cbte_Tipo: 19, Pto_venta: 5 } });

    expect(received()).toMatch(
      /<n1:Auth><n1:Token>.*<n1:Cuit>20111111112<\/n1:Cuit><n1:Pto_venta>5<.*<n1:Cbte_Tipo>19</,
    );
  });

  it('con la credencial suelta y los campos sin calificar (padrón)', async () => {
    answering('<getPersonaResponse/>');
    await services().ws_sr_padron_a13.getPersona({ idPersona: 20111111112 });

    expect(received()).toBe(
      '<n1:getPersona xmlns:n1="http://a13.soap.ws.server.puc.sr/"><token>T&amp;</token><sign>S</sign><cuitRepresentada>20111111112</cuitRepresentada><idPersona>20111111112</idPersona></n1:getPersona>',
    );
  });

  it('sin CUIT, si el servicio no lo pide, y con lo demás de la credencial (wEnysa)', async () => {
    answering('<ConsultaDatosVehiculoResponse/>');
    await services().wEnysa.ConsultaDatosVehiculo({ autenticacion: { tipoAgente: 'OTEN', usuRol: 'EXTE' } });

    expect(received()).toMatch(
      /<n1:autenticacion><n1:tipoAgente>OTEN<\/n1:tipoAgente><n1:usuRol>EXTE<\/n1:usuRol><n1:token>T&amp;<\/n1:token><n1:firma>S<\/n1:firma><\/n1:autenticacion>/,
    );
  });

  it('con el CUIT como texto (wsapoc)', async () => {
    answering('<GetAllResponse/>');
    await services().wsapoc.GetAll();
    expect(received()).toContain('<n1:CUITDelegado>20111111112</n1:CUITDelegado>');
  });

  it('null va como vacío solo donde el WSDL lo admite (veconsumerws)', async () => {
    answering('<consultarComunicacionesResponse/>');
    await services().veconsumerws.consultarComunicaciones({ filter: { fechaDesde: null } });
    expect(received()).toMatch(/<fechaDesde [^>]*xsi:nil="true"><\/fechaDesde>/);
    expect(await failure(services().wsfe.FECompUltimoAutorizado({ CbteTipo: null as never, PtoVta: 1 }))).toMatchObject(
      {
        codigo: 'ENTRADA_INVALIDA',
      },
    );
  });

  it('los importes van como se escriben', async () => {
    answering('<FECAESolicitarResponse/>');

    const detail = {
      CbteDesde: 1,
      CbteHasta: 1,
      Concepto: 1,
      DocNro: 0,
      DocTipo: 99,
      ImpIVA: 0,
      ImpNeto: 1500.5,
      ImpOpEx: 0,
      ImpTotConc: 0,
      ImpTotal: 1500.5,
      ImpTrib: 0,
    };

    await services().wsfe.FECAESolicitar({
      FeCAEReq: { FeCabReq: { CantReg: 1, CbteTipo: 11, PtoVta: 4 }, FeDetReq: { FECAEDetRequest: [detail] } },
    });
    expect(received()).toContain('<n1:ImpTotal>1500.5</n1:ImpTotal>');
  });
});

describe('un pedido mal armado no sale ni pide un login', () => {
  const valid = { CbteTipo: 11, PtoVta: 4 };

  it.each([
    ['falta un campo', { PtoVta: 4 }, 'FECompUltimoAutorizado.CbteTipo falta.'],
    ['sobra uno', { ...valid, PtoVenta: 4 }, 'FECompUltimoAutorizado.PtoVenta no existe en el servicio.'],
    [
      'un texto donde va un número',
      { ...valid, PtoVta: '4' },
      'FECompUltimoAutorizado.PtoVta tiene que ser un número entero.',
    ],
    [
      'un número con decimales',
      { ...valid, PtoVta: 4.5 },
      'FECompUltimoAutorizado.PtoVta tiene que ser un número entero.',
    ],
    ['NaN', { ...valid, PtoVta: Number.NaN }, 'FECompUltimoAutorizado.PtoVta tiene que ser un número entero.'],
    ['una lista', [], 'El pedido tiene que ser un objeto.'],
    ['nada', undefined, 'FECompUltimoAutorizado.PtoVta falta.'],
  ])('%s', async (_case, request, message) => {
    expect(await failure(services().wsfe.FECompUltimoAutorizado(request as never))).toMatchObject({
      codigo: 'ENTRADA_INVALIDA',
      enviado: false,
      message,
    });
    expect(server.received).toHaveLength(0);
    expect(logins).toEqual([]);
  });

  it.each([1e21, 1e-7, Number.POSITIVE_INFINITY])('un importe que no se escribe con números: %s', async (MonCotiz) => {
    const request = { FeCAEReq: { FeDetReq: { FECAEDetRequest: [{ MonCotiz }] } } };

    expect((await failure(services().wsfe.FECAESolicitar(request as never))).codigo).toBe('ENTRADA_INVALIDA');
  });

  it('una operación que está solo en testing, llamada en producción', async () => {
    const error = await failure(
      services({ entorno: 'produccion' }).ws_sr_constancia_inscripcion.getPersona_v3({ idPersona: 20111111112 }),
    );

    expect(error.message).toBe(
      'getPersona_v3 de ws_sr_constancia_inscripcion existe solo en testing, y estás en produccion.',
    );
    expect(server.received).toHaveLength(0);
  });

  it('sin acceso, sin CUIT o con uno mal', async () => {
    const { acceso: _acceso, ...without } = {
      acceso: 1,
      agente: server.agent,
      cuit: 20111111112,
      entorno: 'testing' as const,
    };

    void _acceso;
    expect((await failure(createServices(without).wsfe.FECompUltimoAutorizado(valid))).message).toContain(
      '`acceso` y `cuit`',
    );
    expect((await failure(services({ cuit: 123 }).wsfe.FECompUltimoAutorizado(valid))).message).toContain('11 números');
  });

  it('un acceso de otro entorno falla al crear los servicios', () => {
    expect(() =>
      createServices({
        acceso: { entorno: 'testing', ticket: () => Promise.reject(new Error()) },
        entorno: 'produccion',
      }),
    ).toThrow('El acceso es de testing y los servicios, de produccion.');
  });

  it('una emisión con señal, desde JavaScript', async () => {
    const emit = services().wsfe.FECAESolicitar as (request: object, options: object) => Promise<unknown>;

    expect((await failure(emit({}, { senal: new AbortController().signal }))).codigo).toBe('ENTRADA_INVALIDA');
  });
});

it('en producción, los servicios de facturación van sin DHE', async () => {
  const seen: unknown[] = [];
  const { wsfe, wsfecred } = createServices({
    entorno: 'produccion',
    enviar: async ({ endpoint }) => {
      seen.push([new URL(endpoint.url).hostname, endpoint.withoutDhe]);

      return Promise.reject(new Error('no sale'));
    },
  });

  await Promise.allSettled([wsfe.FEDummy(), wsfecred.dummy()]);
  expect(seen).toEqual([
    ['servicios1.afip.gov.ar', true],
    ['serviciosjava.afip.gob.ar', false],
  ]);
});

describe('la respuesta', () => {
  it('llega con sus tipos, las listas siempre, y lo que no se entiende no tapa el CAE', async () => {
    answering(`<FECAESolicitarResponse xmlns="http://ar.gov.afip.dif.FEV1/"><FECAESolicitarResult>
      <FeCabResp><Cuit>20111111112</Cuit><PtoVta>cuatro</PtoVta><Resultado>A</Resultado></FeCabResp>
      <FeDetResp><FECAEDetResponse><CbteDesde>7</CbteDesde><CAE>75123456789012</CAE><Nuevo><x>1</x></Nuevo></FECAEDetResponse></FeDetResp>
    </FECAESolicitarResult></FECAESolicitarResponse>`);

    const { FECAESolicitarResult: result } = await services().wsfe.FECAESolicitar({});

    expect(result?.FeCabResp).toEqual({ Cuit: 20111111112, Resultado: 'A' });
    expect(result?.FeDetResp?.FECAEDetResponse).toEqual([{ CAE: '75123456789012', CbteDesde: 7, Nuevo: { x: '1' } }]);
  });

  it('un campo nuevo que se repite llega entero', async () => {
    answering(
      '<FEDummyResponse><FEDummyResult><AppServer>OK</AppServer><Aviso>uno</Aviso><Aviso>dos</Aviso><Otro><x>1</x><x>2</x></Otro></FEDummyResult></FEDummyResponse>',
    );

    expect((await services().wsfe.FEDummy()).FEDummyResult).toEqual({
      AppServer: 'OK',
      Aviso: ['uno', 'dos'],
      Otro: { x: ['1', '2'] },
    });
  });

  it('una lista que no vino está vacía', async () => {
    answering(
      '<FEParamGetPtosVentaResponse><FEParamGetPtosVentaResult><ResultGet/></FEParamGetPtosVentaResult></FEParamGetPtosVentaResponse>',
    );

    const { FEParamGetPtosVentaResult: result } = await services().wsfe.FEParamGetPtosVenta();

    expect(result?.ResultGet?.PtoVenta).toEqual([]);
  });

  it('un entero que no entra en un number falta, en vez de cambiar', async () => {
    answering(
      '<FECompUltimoAutorizadoResponse><FECompUltimoAutorizadoResult><CbteNro>99999999999999999</CbteNro></FECompUltimoAutorizadoResult></FECompUltimoAutorizadoResponse>',
    );

    const { FECompUltimoAutorizadoResult: result } = await services().wsfe.FECompUltimoAutorizado({
      CbteTipo: 1,
      PtoVta: 1,
    });

    expect(result).toEqual({});
    expect(result?.CbteNro).toBeUndefined();
  });

  it('la de otra operación es ilegible', async () => {
    answering('<FEDummyResponse/>');
    expect(await failure(services().wsfe.FECompUltimoAutorizado({ CbteTipo: 1, PtoVta: 1 }))).toMatchObject({
      codigo: 'RESPUESTA_ILEGIBLE',
      enviado: true,
    });
  });
});

describe('los avisos', () => {
  const issue = {
    FeCAEReq: {
      FeCabReq: { CantReg: 1, CbteTipo: 11, PtoVta: 4 },
      FeDetReq: {
        FECAEDetRequest: [
          {
            CbteDesde: 1,
            CbteHasta: 1,
            Concepto: 1,
            DocNro: 30_712_345_678,
            DocTipo: 80,
            ImpIVA: 0,
            ImpNeto: 98_765.43,
            ImpOpEx: 0,
            ImpTotal: 98_765.43,
            ImpTotConc: 0,
            ImpTrib: 0,
          },
        ],
      },
    },
  };

  it('dicen qué se pidió, cuánto tardó y cómo terminó, sin un solo dato del pedido', async () => {
    const events: ArcaEvent[] = [];

    answering(
      '<FECAESolicitarResponse><FECAESolicitarResult><FeCabResp><Cuit>20111111112</Cuit></FeCabResp></FECAESolicitarResult></FECAESolicitarResponse>',
    );
    await services({ alPedir: (event) => events.push(event) }).wsfe.FECAESolicitar(issue);

    const base = {
      clase: 'escritura',
      entorno: 'testing',
      id: events[0]?.id,
      operacion: 'FECAESolicitar',
      servicio: 'wsfe',
    };

    // Con `toEqual`: un campo nuevo tiene que pasar por acá.
    expect(events).toEqual([
      { ...base, tipo: 'inicio' },
      { ...base, duracionMs: expect.any(Number) as number, enviado: true, resultado: 'ok', tipo: 'fin' },
    ]);
    expect(JSON.stringify(events)).not.toMatch(/30712345678|98765|20111111112|T&/);
  });

  it('un error también termina, con su código', async () => {
    const events: ArcaEvent[] = [];

    answer = (response) => response.end('<html></html>');
    await failure(services({ alPedir: (event) => events.push(event) }).wsfe.FEDummy());

    expect(events.map(({ tipo }) => tipo)).toEqual(['inicio', 'fin']);
    expect(events.at(-1)).toMatchObject({ clase: 'consulta', enviado: true, resultado: 'RESPUESTA_ILEGIBLE' });
  });

  it('la respuesta de otra operación no termina en `ok`', async () => {
    const events: ArcaEvent[] = [];

    answering('<OtraResponse/>');
    await failure(services({ alPedir: (event) => events.push(event) }).wsfe.FEDummy());

    expect(events.at(-1)).toMatchObject({ resultado: 'RESPUESTA_ILEGIBLE', tipo: 'fin' });
  });

  it.each([
    [
      'en el momento',
      () => {
        throw new Error('de quien escucha');
      },
    ],
    ['más tarde', async () => Promise.reject(new Error('de quien escucha'))],
  ])('si quien escucha falla %s, la emisión sigue igual', async (_case, alPedir) => {
    answering('<FECAESolicitarResponse/>');
    await expect(services({ alPedir }).wsfe.FECAESolicitar(issue)).resolves.toEqual({});
  });
});

describe('en solo lectura', () => {
  it('no sale nada que cambie algo en ARCA, ni se pide un login', async () => {
    const readOnly = services({ soloLectura: true });
    const writes = Object.values(DEFINITIONS).flatMap(({ name, operations }) =>
      Object.entries(operations)
        .filter(([, { kind }]) => kind === 'write')
        .map(([operation]) => ({ name, operation })),
    );

    expect(writes).not.toHaveLength(0);

    for (const { name, operation } of writes) {
      const service = readOnly[name as keyof ArcaServices] as unknown as Record<string, () => Promise<unknown>>;

      expect(await failure(service[operation]?.() ?? Promise.resolve()), `${name}.${operation}`).toMatchObject({
        codigo: 'SOLO_LECTURA',
        enviado: false,
      });
    }

    expect(server.received).toHaveLength(0);
    expect(logins).toEqual([]);
  });

  it('las consultas andan', async () => {
    answering('<FEDummyResponse/>');
    await expect(services({ soloLectura: true }).wsfe.FEDummy()).resolves.toEqual({});
  });

  it('lo que emite no está en los tipos', () => {
    const check = (arca: ReadOnlyArcaServices) => [
      arca.wsfe.FECompConsultar,
      arca.wsfecred.dummy,
      // @ts-expect-error Emite.
      arca.wsfe.FECAESolicitar,
      // @ts-expect-error Da la comunicación por leída.
      arca.veconsumerws.consumirComunicacion,
    ];

    expect(check).toBeTypeOf('function');
  });
});

it('los tipos: lo que no existe no compila', () => {
  const { ws_sr_padron_a13: padron, wsfe, wsfex } = {} as ArcaServices;
  // Nada de esto corre: lo controla el typecheck.
  const check = () => [
    // @ts-expect-error No hay una operación con ese nombre.
    wsfe.FECAEBorrar,
    // @ts-expect-error No hay un campo con ese nombre.
    wsfe.FECompUltimoAutorizado({ CbteTipo: 1, PtoVenta: 1 }),
    // @ts-expect-error Falta un campo.
    wsfe.FECompUltimoAutorizado({ PtoVta: 1 }),
    // @ts-expect-error El pedido es obligatorio.
    padron.getPersona(),
    // @ts-expect-error La credencial la pone el SDK.
    wsfe.FEParamGetTiposIva({ Auth: {} }),
    // @ts-expect-error Una emisión no se cancela.
    wsfex.FEXAuthorize({}, { senal: AbortSignal.abort() }),
    wsfex.FEXGetPARAM_MON({}, { senal: AbortSignal.abort() }),
  ];

  expect(check).toBeTypeOf('function');
  expectTypeOf<Awaited<ReturnType<typeof wsfe.FEDummy>>>().toHaveProperty('FEDummyResult');
});
