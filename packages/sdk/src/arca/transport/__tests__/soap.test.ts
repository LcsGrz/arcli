import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { createServer, type Socket } from 'node:net';
import tls from 'node:tls';
import { afterEach, describe, expect, it } from 'vitest';

import { ArcaError } from '../errors.js';
import { callSoap, type SoapQuery, type SoapRequest, type SoapWrite } from '../soap.js';

import { startHttpsServer } from './https-server.js';

const OK =
  '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><DummyResponse xmlns="urn:x"><AppServer>OK</AppServer></DummyResponse></soap:Body></soap:Envelope>';

const closers: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  for (const close of closers.splice(0)) {
    await close();
  }
});

async function arca(answer: Parameters<typeof startHttpsServer>[0]) {
  const server = await startHttpsServer(answer);

  closers.push(server.close);

  return server;
}

const query = (url: string, extra: Partial<SoapQuery> = {}): SoapQuery => ({
  action: 'urn:x/Dummy',
  body: { attributes: { xmlns: 'urn:x' }, name: 'Dummy' },
  endpoint: { soapVersion: '1.1', url },
  kind: 'query',
  ...extra,
});

const write = (url: string, extra: Partial<SoapWrite> = {}): SoapWrite => ({
  action: 'urn:x/Emitir',
  body: { name: 'Emitir' },
  endpoint: { soapVersion: '1.1', url },
  kind: 'write',
  ...extra,
});

async function failure(request: SoapRequest): Promise<ArcaError> {
  const error: unknown = await callSoap(request).catch((reason: unknown) => reason);

  expect(error).toBeInstanceOf(ArcaError);

  return error as ArcaError;
}

/** Un puerto que acepta la conexión y no contesta nada: ni el saludo de TLS. */
async function silentPort(onConnection: (socket: Socket) => void = () => undefined): Promise<string> {
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => undefined);
    onConnection(socket);
  });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  closers.push(() => {
    sockets.forEach((socket) => socket.destroy());
    server.close();
  });

  return `https://localhost:${(server.address() as AddressInfo).port}/`;
}

describe('callSoap', () => {
  it.each([
    ['1.1', 'http://schemas.xmlsoap.org/soap/envelope/', 'text/xml; charset=utf-8', '"urn:x/Dummy"'],
    [
      '1.2',
      'http://www.w3.org/2003/05/soap-envelope',
      'application/soap+xml; charset=utf-8; action="urn:x/Dummy"',
      undefined,
    ],
  ] as const)('manda SOAP %s y devuelve la respuesta', async (soapVersion, namespace, contentType, soapAction) => {
    const server = await arca((response) => response.end(OK));
    const answer = await callSoap(
      query(server.url, { agent: server.agent, endpoint: { soapVersion, url: server.url } }),
    );

    expect(answer.name).toBe('DummyResponse');
    expect(answer.children[0]).toMatchObject({ name: 'AppServer', text: 'OK' });
    expect(server.received).toHaveLength(1);
    expect(server.received[0]?.body).toBe(
      `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="${namespace}"><soap:Body><Dummy xmlns="urn:x"></Dummy></soap:Body></soap:Envelope>`,
    );
    expect(server.received[0]?.headers['content-type']).toBe(contentType);
    expect(server.received[0]?.headers['soapaction']).toBe(soapAction);
  });

  it('sin cuerpo, manda el sobre vacío', async () => {
    const server = await arca((response) => response.end(OK));
    const request = {
      action: 'urn:x/dummy',
      agent: server.agent,
      endpoint: { soapVersion: '1.1', url: server.url },
      kind: 'query',
    } as const;

    await callSoap(request);
    expect(server.received[0]?.body).toContain('<soap:Body></soap:Body>');
  });

  it('lee una respuesta en ISO-8859-1', async () => {
    const server = await arca((response) => {
      response.setHeader('Content-Type', 'text/xml; charset=ISO-8859-1');
      response.end(Buffer.from(OK.replace('OK', 'Ñandú'), 'latin1'));
    });

    expect((await callSoap(query(server.url, { agent: server.agent }))).children[0]?.text).toBe('Ñandú');
  });

  describe('una respuesta en partes (MTOM)', () => {
    const FILE = Buffer.from([0, 13, 10, 45, 45, 255]);
    const xml = OK.replace(
      '<AppServer>OK</AppServer>',
      '<content><xop:Include xmlns:xop="x" href="cid:uno%40afip"/></content>',
    );
    const parts = Buffer.concat([
      Buffer.from('--uuid:1\r\nContent-Type: application/octet-stream\r\nContent-ID: <uno@afip>\r\n\r\n'),
      FILE,
      Buffer.from(
        `\r\n--uuid:1\r\nContent-Type: application/xop+xml; charset=UTF-8\r\nContent-ID: <raiz>\r\n\r\n${xml}\r\n--uuid:1--`,
      ),
    ]);
    const answering = async (body: Buffer) =>
      arca((response) => {
        response.setHeader('Content-Type', 'multipart/related; boundary="uuid:1"; start="<raiz>"');
        response.end(body);
      });

    it('pone el adjunto en su campo, en base64', async () => {
      const server = await answering(parts);
      const answer = await callSoap(query(server.url, { agent: server.agent }));

      expect(answer.children[0]).toMatchObject({ children: [], name: 'content', text: FILE.toString('base64') });
    });

    it('cortada, es ilegible', async () => {
      const server = await answering(parts.subarray(0, -2));

      expect(await failure(query(server.url, { agent: server.agent }))).toMatchObject({ codigo: 'RESPUESTA_ILEGIBLE' });
    });
  });

  it('sin DHE solo en el pedido que lo pide, sin tocar lo del proceso', async () => {
    const before = tls.DEFAULT_CIPHERS;
    const server = await arca((response) => response.end(OK));
    const endpoint = { soapVersion: '1.1', url: server.url, withoutDhe: true } as const;

    await callSoap(query(server.url, { agent: server.agent, endpoint }));

    expect(server.received).toHaveLength(1);
    expect(tls.DEFAULT_CIPHERS).toBe(before);
  });

  it('con un servidor que solo ofrece DHE se nota la diferencia', async () => {
    const server = await startHttpsServer((response) => response.end(OK), {
      ciphers: 'DHE-RSA-AES256-GCM-SHA384',
      dhparam: 'auto',
      maxVersion: 'TLSv1.2',
    });

    closers.push(server.close);
    const ask = (withoutDhe: boolean) =>
      query(server.url, { agent: server.agent, endpoint: { soapVersion: '1.1', url: server.url, withoutDhe } });

    await callSoap(ask(false));
    expect(server.received[0]?.cipher).toBe('DHE-RSA-AES256-GCM-SHA384');
    expect(await failure(ask(true))).toMatchObject({ codigo: 'SIN_CONEXION', enviado: false });
  });
});

describe('cada falla tiene su código', () => {
  it('SIN_CONEXION, sin enviar: nadie escucha', async () => {
    const server = await startHttpsServer(() => undefined);

    await server.close();

    expect(await failure(write(server.url))).toMatchObject({ codigo: 'SIN_CONEXION', enviado: false });
  });

  it('SIN_CONEXION, sin enviar: el certificado no es de confianza', async () => {
    const server = await arca((response) => response.end(OK));

    expect(await failure(write(server.url))).toMatchObject({ codigo: 'SIN_CONEXION', enviado: false });
    expect(server.received).toHaveLength(0);
  });

  it('SIN_CONEXION, enviado: ARCA corta sin contestar', async () => {
    const server = await arca((response) => response.destroy());

    expect(await failure(write(server.url, { agent: server.agent }))).toMatchObject({
      codigo: 'SIN_CONEXION',
      enviado: true,
    });
    expect(server.received).toHaveLength(1);
  });

  it('SIN_CONEXION, enviado: ARCA corta a la mitad de la respuesta', async () => {
    const server = await arca((response) => {
      response.setHeader('Content-Length', OK.length);
      response.write(OK.slice(0, 50), () => response.destroy());
    });

    expect(await failure(write(server.url, { agent: server.agent }))).toMatchObject({
      codigo: 'SIN_CONEXION',
      enviado: true,
    });
  });

  it('PLAZO_VENCIDO, enviado: ARCA recibe y no contesta', async () => {
    const server = await arca(() => undefined);

    expect(await failure(write(server.url, { agent: server.agent, timeoutMs: 1000 }))).toMatchObject({
      codigo: 'PLAZO_VENCIDO',
      enviado: true,
    });
    expect(server.received).toHaveLength(1);
  });

  it('PLAZO_VENCIDO, sin enviar: nunca se completó la conexión segura', async () => {
    expect(await failure(write(await silentPort(), { timeoutMs: 300 }))).toMatchObject({
      codigo: 'PLAZO_VENCIDO',
      enviado: false,
    });
  });

  it('PLAZO_VENCIDO: una respuesta que gotea también vence', async () => {
    const server = await arca((response) => {
      const drip = setInterval(() => response.write(' '), 50);

      response.on('close', () => clearInterval(drip));
    });

    expect(await failure(query(server.url, { agent: server.agent, timeoutMs: 800 }))).toMatchObject({
      codigo: 'PLAZO_VENCIDO',
    });
  });

  it.each([
    [
      '1.1',
      '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><s:Fault><faultcode>ns1:coe.alreadyAuthenticated</faultcode><faultstring>Ya tiene un TA</faultstring></s:Fault></s:Body></s:Envelope>',
      { codigo: 'ns1:coe.alreadyAuthenticated', mensaje: 'Ya tiene un TA' },
    ],
    [
      '1.2',
      '<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><s:Fault><s:Code><s:Value>s:Sender</s:Value></s:Code><s:Reason><s:Text xml:lang="es">Falta un campo</s:Text></s:Reason></s:Fault></s:Body></s:Envelope>',
      { codigo: 's:Sender', mensaje: 'Falta un campo' },
    ],
  ])('ERROR_SOAP %s, con lo que dijo ARCA', async (_version, body, falla) => {
    const server = await arca((response) => {
      response.statusCode = 500;
      response.end(body);
    });

    expect(await failure(query(server.url, { agent: server.agent }))).toMatchObject({
      codigo: 'ERROR_SOAP',
      enviado: true,
      estadoHttp: 500,
      falla,
    });
  });

  it.each([
    ['una página de error', 503, '<html><body>Service Unavailable</body></html>'],
    ['una redirección', 302, ''],
    ['un XML cortado', 200, OK.slice(0, -20)],
    ['un sobre vacío', 200, '<Envelope><Body/></Envelope>'],
    ['una respuesta con HTTP 500', 500, OK],
    ['una entidad externa', 200, `<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]>${OK}`],
  ])('RESPUESTA_ILEGIBLE: %s', async (_case, status, body) => {
    const server = await arca((response) => {
      response.statusCode = status;
      response.end(body);
    });

    expect(await failure(query(server.url, { agent: server.agent }))).toMatchObject({
      codigo: 'RESPUESTA_ILEGIBLE',
      enviado: true,
      estadoHttp: status,
    });
  });

  it.each([
    ['una dirección sin https', { endpoint: { soapVersion: '1.1', url: 'http://localhost/' } }],
    ['un plazo que no es un número', { timeoutMs: Number.NaN }],
    ['un plazo que Node no admite', { timeoutMs: 2 ** 31 }],
    ['una acción que inyecta un encabezado', { action: 'x"\r\nCookie: 1' }],
  ] as const)('ENTRADA_INVALIDA: %s', async (_case, extra) => {
    expect(await failure(query('https://localhost:1/', extra))).toMatchObject({
      codigo: 'ENTRADA_INVALIDA',
      enviado: false,
    });
  });
});

describe('cancelar', () => {
  it('una consulta ya enviada se corta, y la conexión también', async () => {
    const controller = new AbortController();
    const reason = new Error('Ctrl+C');
    let closed: Promise<unknown> | undefined;
    const server = await arca((response) => {
      closed = once(response, 'close');
      controller.abort(reason);
    });

    expect(await failure(query(server.url, { agent: server.agent, signal: controller.signal }))).toMatchObject({
      cause: reason,
      codigo: 'CONSULTA_CANCELADA',
    });
    await closed;
  });

  it('si ya estaba cancelada, no se manda', async () => {
    const server = await arca((response) => response.end(OK));

    expect(await failure(query(server.url, { agent: server.agent, signal: AbortSignal.abort() }))).toMatchObject({
      codigo: 'CONSULTA_CANCELADA',
      enviado: false,
    });
    expect(server.received).toHaveLength(0);
  });

  it('una emisión no se puede cancelar: con una señal, ni sale', async () => {
    const server = await arca((response) => response.end(OK));
    // @ts-expect-error Desde TypeScript no compila; desde JavaScript, falla antes de mandar.
    const request: SoapWrite = { ...write(server.url, { agent: server.agent }), signal: new AbortController().signal };

    expect(await failure(request)).toMatchObject({ codigo: 'ENTRADA_INVALIDA', enviado: false });
    expect(server.received).toHaveLength(0);
  });
});

it('ninguna falla repite el pedido', async () => {
  for (const answer of [
    (response) => response.destroy(),
    (response) => {
      response.statusCode = 503;
      response.end();
    },
  ] satisfies Parameters<typeof startHttpsServer>[0][]) {
    const server = await arca(answer);

    await failure(write(server.url, { agent: server.agent }));
    await failure(query(server.url, { agent: server.agent }));
    expect(server.received).toHaveLength(2);
  }
});
