import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import { certificateFor, startHttpsServer } from '../../arca/transport/__tests__/https-server.js';
import { crearArca, type OpcionesArca } from '../client.js';

const { cert, key } = certificateFor('arcli-prueba');
let server: Awaited<ReturnType<typeof startHttpsServer>>;
let emission: 'aprueba' | 'corta';

const envelope = (body: string) =>
  `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body>${body}</s:Body></s:Envelope>`;
const options = (): Omit<OpcionesArca, 'soloLectura'> => ({
  agente: server.agent,
  certificado: cert,
  clave: key,
  cuit: '20-33333333-4',
  direcciones: { wsfe: server.url },
  entorno: 'testing',
  tickets: {
    guardar: async () => Promise.resolve(),
    leer: async () => Promise.resolve({ sign: 'S', token: 'T', vence: new Date(Date.now() + 3_600_000).toISOString() }),
  },
});
const sale = { items: [{ precio: 100 }], letra: 'C', puntoVenta: 4 } as const;

beforeAll(async () => {
  server = await startHttpsServer((response, { body }) => {
    if (body.includes('FECompUltimoAutorizado')) {
      response.end(
        envelope(
          '<FECompUltimoAutorizadoResponse><FECompUltimoAutorizadoResult><CbteNro>7</CbteNro></FECompUltimoAutorizadoResult></FECompUltimoAutorizadoResponse>',
        ),
      );
    } else if (emission === 'corta') {
      response.destroy();
    } else {
      response.end(
        envelope(
          '<FECAESolicitarResponse><FECAESolicitarResult><FeDetResp><FECAEDetResponse><CbteDesde>8</CbteDesde><Resultado>A</Resultado><CAE>75123456789012</CAE><CAEFchVto>20261211</CAEFchVto></FECAEDetResponse></FeDetResp></FECAESolicitarResult></FECAESolicitarResponse>',
        ),
      );
    }
  });
});
afterAll(() => server.close());
beforeEach(() => {
  server.received.length = 0;
  emission = 'aprueba';
});

it('emite con el certificado, el CUIT y la venta, y nada más', async () => {
  expect(await crearArca(options()).facturas.emitir(sale)).toMatchObject({
    cae: '75123456789012',
    estado: 'aprobado',
    numero: 8,
  });
  expect(server.received.at(-1)?.body).toContain('<n1:CbteDesde>8</n1:CbteDesde>');
});

it('si la conexión se corta de verdad después de mandarlo, es dudoso y no hay un segundo intento', async () => {
  emission = 'corta';

  expect(await crearArca(options()).facturas.emitir(sale)).toMatchObject({
    error: { codigo: 'SIN_CONEXION', enviado: true },
    estado: 'dudoso',
    numero: 8,
  });
  expect(server.received).toHaveLength(2);
});

it('en solo lectura consulta, y no tiene con qué emitir', async () => {
  const { exportacion, facturas, servicios } = crearArca({ ...options(), soloLectura: true });

  expect(await facturas.ultimoNumero({ puntoVenta: 4, tipo: 11 })).toBe(7);
  expect(Object.keys(facturas).toSorted()).toEqual([
    'comparar',
    'consultar',
    'prepararAnulacion',
    'prepararPdf',
    'recorrer',
    'ultimoNumero',
  ]);
  expect(Object.keys(exportacion)).toContain('prepararAnulacion');
  expect(Object.keys(exportacion)).not.toContain('emitir');

  // Nada de esto corre: lo controla el typecheck.
  const check = () => [
    // @ts-expect-error No se puede emitir.
    facturas.emitir,
    // @ts-expect-error Tampoco con los nombres de ARCA.
    servicios.wsfe.FECAESolicitar,
  ];

  expect(check).toBeTypeOf('function');
});

it('otro CUIT usa el mismo ticket, y cada pedido lleva el suyo', async () => {
  let reads = 0;
  const base = options();
  const arca = crearArca({
    ...base,
    tickets: {
      guardar: async () => Promise.resolve(),
      leer: async () => {
        reads += 1;

        return Promise.resolve({
          sign: 'S',
          token: 'T',
          vence: new Date(Date.now() + 3_600_000).toISOString(),
        });
      },
    },
  });

  await arca.facturas.ultimoNumero({ puntoVenta: 4, tipo: 11 });
  await arca.paraCuit('30-50001091-2').facturas.ultimoNumero({ puntoVenta: 4, tipo: 11 });
  await arca.facturas.ultimoNumero({ puntoVenta: 4, tipo: 11 });

  expect(server.received.map(({ body }) => /Cuit>(\d+)</.exec(body)?.[1])).toEqual([
    '20333333334',
    '30500010912',
    '20333333334',
  ]);
  expect(reads).toBeLessThanOrEqual(3);
});

it('en solo lectura, el otro CUIT tampoco puede emitir', () => {
  const other = crearArca({ ...options(), soloLectura: true }).paraCuit('30500010912');

  expect(other.facturas).not.toHaveProperty('emitir');
  expect(other.caea).not.toHaveProperty('pedir');
});
