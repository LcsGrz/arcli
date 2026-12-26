import type { ServerResponse } from 'node:http';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import { memoryTickets } from '../../../arca/access/ticket-store.js';
import { certificateFor, startHttpsServer } from '../../../arca/transport/__tests__/https-server.js';
import type { OpcionesArca } from '../../client.js';
import { diagnosticar } from '../diagnosis.js';

const mine = certificateFor('arcli-prueba');
let server: Awaited<ReturnType<typeof startHttpsServer>>;
let login: (response: ServerResponse) => void;
let status: string;

const envelope = (body: string) =>
  `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>${body}</s:Body></s:Envelope>`;
const fault = (code: string) => (response: ServerResponse) => {
  response.statusCode = 500;
  response.end(envelope(`<s:Fault><faultcode>ns1:${code}</faultcode><faultstring>x</faultstring></s:Fault>`));
};
const giveTicket = (response: ServerResponse, token = 'T') => {
  const ticket = `<r><header><expirationTime>${new Date(Date.now() + 3_600_000).toISOString()}</expirationTime></header><credentials><token>${token}</token><sign>S</sign></credentials></r>`;

  response.end(
    envelope(`<loginCmsResponse><loginCmsReturn>${ticket.replaceAll('<', '&lt;')}</loginCmsReturn></loginCmsResponse>`),
  );
};
const diagnose = async (changes: Partial<OpcionesArca> = {}) =>
  diagnosticar(
    {
      agente: server.agent,
      certificado: mine.cert,
      clave: mine.key,
      cuit: '20333333334',
      direcciones: { wsfe: server.url },
      entorno: 'testing',
      tickets: memoryTickets(),
      urlLogin: server.url,
      ...changes,
    },
    ['wsfe'],
  );

beforeAll(async () => {
  server = await startHttpsServer((response, { body }) => {
    if (body.includes('loginCms')) {
      login(response);
    } else {
      response.end(
        envelope(
          `<FEDummyResponse><FEDummyResult><AppServer>OK</AppServer><DbServer>${status}</DbServer><AuthServer>OK</AuthServer></FEDummyResult></FEDummyResponse>`,
        ),
      );
    }
  });
});
afterAll(() => server.close());
beforeEach(() => {
  server.received.length = 0;
  login = giveTicket;
  status = 'OK';
});

it('todo en orden', async () => {
  expect(await diagnose()).toEqual({
    certificado: { estado: 'vigente', vence: expect.stringMatching(/^\d{4}-/) as string },
    servicios: [{ autorizado: 'sí', funciona: true, servicio: 'wsfe' }],
  });
});

it('sin autorizar no es lo mismo que no poder entrar', async () => {
  login = fault('coe.notAuthorized');
  expect((await diagnose()).servicios).toMatchObject([{ autorizado: 'no', funciona: true }]);

  login = (response) => response.destroy();
  expect((await diagnose()).servicios).toMatchObject([
    { autorizado: 'sin revisar', error: { codigo: 'SIN_CONEXION' }, funciona: true },
  ]);
});

it('el ticket dice qué CUIT autorizaron al certificado', async () => {
  const token = Buffer.from(
    '<sso><operation><login><relations><relation key="20333333334" reltype="4"/></relations></login></operation></sso>',
  ).toString('base64');

  login = (response) => giveTicket(response, token);
  expect((await diagnose()).servicios).toMatchObject([{ autorizado: 'sí' }]);
  expect((await diagnose({ cuit: '30500010912' })).servicios).toMatchObject([
    { autorizado: 'no', error: { codigo: 'CUIT_NO_AUTORIZADO' } },
  ]);
});

it('ARCA con un problema, o caída', async () => {
  status = 'ERROR';
  expect((await diagnose()).servicios).toMatchObject([{ autorizado: 'sí', funciona: false }]);
  expect((await diagnose({ direcciones: { wsfe: 'https://localhost:1' } })).servicios).toMatchObject([
    { autorizado: 'sí', funciona: false },
  ]);
});

it.each([
  ['vencido', 'CERTIFICADO_VENCIDO', { certificado: certificateFor('viejo', new Date(Date.now() - 86_400_000)) }],
  ['clave de otro certificado', 'CLAVE_NO_COINCIDE', { certificado: certificateFor('otro'), clave: mine.key }],
  ['no se puede leer', 'CERTIFICADO_INVALIDO', { certificado: { cert: 'hola', key: mine.key } }],
  ['no se puede leer', 'ENTRADA_INVALIDA', { certificado: { cert: mine.cert, key: 'hola' } }],
])(
  'un certificado con estado "%s" (%s) no llega a pedir un login',
  async (estado, codigo, { certificado, ...rest }) => {
    const result = await diagnose({ certificado: certificado.cert, clave: certificado.key, ...rest });

    expect(result.certificado).toMatchObject({ error: { codigo }, estado });
    expect(result.servicios).toMatchObject([
      { autorizado: 'sin revisar', error: { codigo }, funciona: true, servicio: 'wsfe' },
    ]);
    expect(server.received.some(({ body }) => body.includes('loginCms'))).toBe(false);
  },
);
