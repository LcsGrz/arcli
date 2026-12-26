import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import forge from 'node-forge';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { certificateFor, type startHttpsServer as StartServer } from '../../transport/__tests__/https-server.js';
import { startHttpsServer } from '../../transport/__tests__/https-server.js';
import { ArcaError } from '../../transport/errors.js';
import type { ArcaEvent } from '../../transport/events.js';
import { parseXml } from '../../transport/xml-reader.js';
import { type AccessOptions, ArcaAccess } from '../access.js';
import { fileTickets, memoryTickets, type TicketStore } from '../ticket-store.js';

const HOUR = 3_600_000;
const mine = certificateFor('arcli-prueba');
const other = certificateFor('otro');

type Wsaa = (response: ServerResponse, request: string) => void;
let wsaa: Wsaa;
let server: Awaited<ReturnType<typeof StartServer>>;
let folder: string;

const envelope = (body: string) =>
  `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body>${body}</soapenv:Body></soapenv:Envelope>`;
const escaped = (xml: string) => xml.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

function giveTicket(response: ServerResponse, token = 'TOKEN+/=', lastsMs = 12 * HOUR): void {
  const ticket = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><loginTicketResponse version="1.0"><header><source>CN=wsaahomo</source><expirationTime>${new Date(Date.now() + lastsMs).toISOString()}</expirationTime></header><credentials><token>${token}</token><sign>SIGN</sign></credentials></loginTicketResponse>`;

  response.end(envelope(`<loginCmsResponse><loginCmsReturn>${escaped(ticket)}</loginCmsReturn></loginCmsResponse>`));
}

function giveFault(response: ServerResponse, code: string): void {
  response.statusCode = 500;
  response.end(
    envelope(
      `<soapenv:Fault><faultcode xmlns:ns1="x">ns1:${code}</faultcode><faultstring>de ARCA</faultstring></soapenv:Fault>`,
    ),
  );
}

/** El pedido que firmó el SDK, sacado del CMS por node-forge. */
function signedRequest(body: string): Record<string, string> {
  const cms = parseXml(body).children[0]?.children[0]?.children[0]?.text ?? '';
  const message = forge.pkcs7.messageFromAsn1(forge.asn1.fromDer(forge.util.decode64(cms))) as unknown as {
    rawCapture: { content: { value: { value: string }[] } };
  };
  const [header, service] = parseXml(message.rawCapture.content.value[0]?.value ?? '').children;

  return {
    ...Object.fromEntries((header?.children ?? []).map(({ name, text }) => [name, text])),
    service: service?.text ?? '',
  };
}

const access = (extra: Partial<AccessOptions> = {}) =>
  new ArcaAccess({
    agente: server.agent,
    certificado: mine.cert,
    clave: mine.key,
    entorno: 'testing',
    tickets: memoryTickets(),
    urlLogin: server.url,
    ...extra,
  });

async function failure(promise: Promise<unknown>): Promise<ArcaError> {
  const error: unknown = await promise.catch((reason: unknown) => reason);

  expect(error).toBeInstanceOf(ArcaError);

  return error as ArcaError;
}

beforeAll(async () => {
  server = await startHttpsServer((response, { body }) => wsaa(response, body));
});
afterAll(() => server.close());
beforeEach(() => {
  server.received.length = 0;
  wsaa = (response) => giveTicket(response);
  folder = mkdtempSync(join(tmpdir(), 'arcli-sdk-tickets-'));
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(folder, { force: true, recursive: true });
});

describe('el pedido', () => {
  it('va firmado, con el servicio y una ventana alrededor de ahora', async () => {
    const ticket = await access().ticket('wsfe');
    const request = signedRequest(server.received[0]?.body ?? '');

    expect(ticket).toMatchObject({ sign: 'SIGN', token: 'TOKEN+/=' });
    expect(request).toMatchObject({ service: 'wsfe', uniqueId: expect.stringMatching(/^\d{10}$/) as string });
    expect(Date.parse(request['generationTime'] ?? '')).toBeLessThan(Date.now());
    expect(Date.parse(request['expirationTime'] ?? '')).toBeGreaterThan(Date.now());
  });

  it('OpenSSL verifica la firma', async ({ skip }) => {
    skip(spawnSync('openssl', ['version']).status !== 0, 'Sin openssl en esta máquina.');
    await access().ticket('wsfe');

    const cms = parseXml(server.received[0]?.body ?? '').children[0]?.children[0]?.children[0]?.text ?? '';
    const certificate = join(folder, 'prueba.crt');

    writeFileSync(certificate, mine.cert);

    const { status, stderr, stdout } = spawnSync(
      'openssl',
      ['cms', '-verify', '-inform', 'DER', '-CAfile', certificate, '-purpose', 'any'],
      { input: Buffer.from(cms, 'base64') },
    );

    expect(stderr.toString()).toMatch(/successful/i);
    expect(status).toBe(0);
    expect(stdout.toString()).toContain('<service>wsfe</service>');
  });

  it('si ARCA rechaza la hora, usa la de ARCA y prueba una vez más', async () => {
    const late = Date.now() + 5 * HOUR;

    wsaa = (response, body) => {
      response.setHeader('Date', new Date(late).toUTCString());

      if (Date.parse(signedRequest(body)['expirationTime'] ?? '') < late) {
        giveFault(response, 'xml.expirationTime.expired');
      } else {
        giveTicket(response);
      }
    };

    await access().ticket('wsfe');
    expect(server.received).toHaveLength(2);
  });

  it('si la rechaza dos veces, no insiste', async () => {
    wsaa = (response) => giveFault(response, 'xml.generationTime.invalid');

    expect(await failure(access().ticket('wsfe'))).toMatchObject({ codigo: 'ERROR_SOAP' });
    expect(server.received).toHaveLength(2);
  });
});

describe('un solo ticket', () => {
  it('diez pedidos juntos hacen un login, y los que siguen ninguno', async () => {
    const login = access();
    const tickets = await Promise.all(Array.from({ length: 10 }, () => login.ticket('wsfe')));

    await login.ticket('wsfe');
    expect(new Set(tickets.map(({ token }) => token)).size).toBe(1);
    expect(server.received).toHaveLength(1);
  });

  it('dos clientes del mismo certificado comparten el que está en curso', async () => {
    await Promise.all([access().ticket('wsfe'), access().ticket('wsfe')]);
    expect(server.received).toHaveLength(1);
  });

  it('sin decir dónde guardarlos, dos clientes seguidos usan el mismo; con otro certificado, no', async () => {
    const options = { agente: server.agent, entorno: 'testing', urlLogin: `${server.url}/compartido` } as const;
    const enter = async ({ cert, key }: typeof mine) =>
      new ArcaAccess({ ...options, certificado: cert, clave: key }).ticket('wsfe');

    await enter(mine);
    await enter(mine);
    expect(server.received).toHaveLength(1);
    await enter(other);
    expect(server.received).toHaveLength(2);
  });

  it('cada servicio tiene el suyo', async () => {
    const login = access();

    await Promise.all([login.ticket('wsfe'), login.ticket('wsfex')]);
    expect(server.received).toHaveLength(2);
  });

  it('otro programa con la misma carpeta usa el guardado', async () => {
    await access({ tickets: fileTickets({ carpeta: folder }) }).ticket('wsfe');
    await access({ tickets: fileTickets({ carpeta: folder }) }).ticket('wsfe');
    expect(server.received).toHaveLength(1);
  });

  it('si otro programa lo sacó antes y lo guarda un rato después, usa ese', async () => {
    const tickets = memoryTickets();
    const fromOther = { sign: 'S', token: 'DEL OTRO', vence: new Date(Date.now() + HOUR).toISOString() };
    let key = '';
    const watched: TicketStore = {
      ...tickets,
      leer: async (clave) => {
        key = clave;

        return tickets.leer(clave);
      },
    };

    wsaa = (response) => {
      giveFault(response, 'coe.alreadyAuthenticated');
      setTimeout(() => void tickets.guardar(key, fromOther), 400);
    };

    expect(await access({ tickets: watched }).ticket('wsfe')).toEqual(fromOther);
  });

  it('si nadie lo tiene guardado, dice qué hacer', async () => {
    wsaa = (response) => giveFault(response, 'coe.alreadyAuthenticated');

    expect(await failure(access().ticket('wsfe'))).toMatchObject({ codigo: 'TICKET_EN_USO', enviado: false });
  });

  it('al que le queda poco lo renueva; si ARCA no da otro, usa lo que le queda', async () => {
    const login = access();

    wsaa = (response) => giveTicket(response, 'CORTO', 60_000);
    await login.ticket('wsfe');
    wsaa = (response) => giveFault(response, 'coe.alreadyAuthenticated');

    expect(await login.ticket('wsfe')).toMatchObject({ token: 'CORTO' });
    expect(server.received).toHaveLength(2);
  });

  it('si no se puede guardar, avisa y lo sigue usando', async () => {
    const warn = vi.spyOn(process, 'emitWarning').mockImplementation(() => undefined);
    const login = access({
      tickets: { guardar: () => Promise.reject(new Error('disco lleno')), leer: async () => undefined },
    });

    await login.ticket('wsfe');
    await login.ticket('wsfe');
    expect(server.received).toHaveLength(1);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it('dejar de esperar no corta el login: el ticket queda guardado', async () => {
    const controller = new AbortController();
    const login = access();

    wsaa = (response) => {
      controller.abort();
      setTimeout(() => giveTicket(response), 50);
    };

    expect(await failure(login.ticket('wsfe', { senal: controller.signal }))).toMatchObject({
      codigo: 'CONSULTA_CANCELADA',
    });
    await login.ticket('wsfe');
    expect(server.received).toHaveLength(1);
  });

  it('después de un error, el siguiente pedido prueba de nuevo', async () => {
    const login = access();

    wsaa = (response) => response.destroy();
    expect(await failure(login.ticket('wsfe'))).toMatchObject({ codigo: 'SIN_CONEXION', enviado: false });
    wsaa = (response) => giveTicket(response);
    await login.ticket('wsfe');
  });
});

describe('los errores', () => {
  it.each([
    ['cms.cert.expired', 'CERTIFICADO_VENCIDO'],
    ['cms.cert.untrusted', 'CERTIFICADO_INVALIDO'],
    ['coe.notAuthorized', 'SERVICIO_NO_AUTORIZADO'],
    ['wsn.unavailable', 'ERROR_SOAP'],
  ])('%s de WSAA es %s', async (code, codigo) => {
    wsaa = (response) => giveFault(response, code);

    expect(await failure(access().ticket('wsfe'))).toMatchObject({
      codigo,
      enviado: false,
      falla: { codigo: `ns1:${code}`, mensaje: 'de ARCA' },
    });
  });

  it('un certificado vencido ni se manda', async () => {
    const expired = certificateFor('viejo', new Date(Date.now() - 60_000));

    expect(await failure(access({ certificado: expired.cert, clave: expired.key }).ticket('wsfe'))).toMatchObject({
      codigo: 'CERTIFICADO_VENCIDO',
    });
    expect(server.received).toHaveLength(0);
  });

  it.each([
    ['CLAVE_NO_COINCIDE', { clave: other.key }],
    ['CERTIFICADO_INVALIDO', { certificado: 'no es un certificado' }],
    ['ENTRADA_INVALIDA', { clave: 'SECRETO que no es una clave' }],
  ])('%s al crearlo, sin mostrar lo que se pasó', (codigo, extra) => {
    let error: unknown;

    try {
      access(extra);
    } catch (reason) {
      error = reason;
    }

    expect(error).toMatchObject({ codigo, enviado: false });
    expect(`${String(error)} ${JSON.stringify(error)} ${String((error as Error).cause)}`).not.toMatch(
      /SECRETO|PRIVATE|no es un/,
    );
  });

  it('ninguno muestra el ticket ni el pedido firmado', async () => {
    wsaa = (response) =>
      response.end(envelope('<loginCmsResponse><loginCmsReturn>&lt;a&gt;TOKEN</loginCmsReturn></loginCmsResponse>'));

    const error = await failure(access().ticket('wsfe'));

    expect(error.codigo).toBe('RESPUESTA_ILEGIBLE');
    expect(`${error.stack} ${JSON.stringify(error)} ${String(error.cause)}`).not.toMatch(/TOKEN|MII/);
  });
});

describe('fileTickets', () => {
  const ticket = { sign: 'S', token: 'T', vence: '2026-12-25T12:00:00.000Z' };

  it('guarda solo para el dueño y no deja temporales', async () => {
    const store = fileTickets({ carpeta: join(folder, 'nueva') });

    await store.guardar('a', ticket);
    expect(await store.leer('a')).toEqual(ticket);
    expect(readdirSync(join(folder, 'nueva'))).toEqual(['a.json']);

    if (process.platform !== 'win32') {
      expect(statSync(join(folder, 'nueva', 'a.json')).mode & 0o777).toBe(0o600);
    }
  });

  it('un corte mientras guarda deja el anterior entero', async () => {
    const store = fileTickets({ carpeta: folder });

    await store.guardar('a', ticket);
    // Lo que queda si el programa muere antes del rename.
    writeFileSync(join(folder, 'a.json.0011.tmp'), '{"sign":"NUE');

    expect(await store.leer('a')).toEqual(ticket);
  });

  it.each(['', '{"sign":"S"', '[]', 'null', '{"sign":1}'])('roto (%j) es como no tenerlo', async (content) => {
    writeFileSync(join(folder, 'a.json'), content);
    expect(await fileTickets({ carpeta: folder }).leer('a')).toBeUndefined();
  });

  it('uno que está y no se puede abrir no es como no tenerlo', async () => {
    mkdirSync(join(folder, 'a.json'));
    await expect(fileTickets({ carpeta: folder }).leer('a')).rejects.toMatchObject({ code: 'EISDIR' });
  });

  it('cifrado: no se lee sin la clave, ni si lo tocaron', async () => {
    const claveDeCifrado = randomBytes(32);
    const store = fileTickets({ carpeta: folder, claveDeCifrado });
    const path = join(folder, 'a.cifrado');

    await store.guardar('a', { ...ticket, token: 'TOKEN-LARGO' });
    expect(await store.leer('a')).toMatchObject({ token: 'TOKEN-LARGO' });

    const bytes = readFileSync(path);

    expect(bytes.toString('latin1')).not.toContain('TOKEN-LARGO');
    expect(await fileTickets({ carpeta: folder, claveDeCifrado: randomBytes(32) }).leer('a')).toBeUndefined();
    writeFileSync(path, Buffer.concat([bytes.subarray(0, -1), Buffer.from([(bytes.at(-1) ?? 0) ^ 1])]));
    expect(await store.leer('a')).toBeUndefined();
    expect(() => fileTickets({ carpeta: folder, claveDeCifrado: randomBytes(16) })).toThrow(ArcaError);
  });
});

describe('los avisos', () => {
  it('uno al empezar y otro al terminar cada login, sin nada de la credencial', async () => {
    const events: ArcaEvent[] = [];
    const watched = access({ alPedir: (event) => events.push(event) });

    await Promise.all([watched.ticket('wsfe'), watched.ticket('wsfe')]);
    await watched.ticket('wsfe');

    expect(events).toEqual([
      expect.objectContaining({ clase: 'login', servicio: 'wsfe', tipo: 'inicio' }),
      expect.objectContaining({ enviado: true, resultado: 'ok', tipo: 'fin' }),
    ]);

    const text = JSON.stringify(events);

    for (const secret of ['TOKEN', 'SIGN', 'BEGIN', 'arcli-prueba']) {
      expect(text).not.toContain(secret);
    }
  });

  it('un rechazo dice su código', async () => {
    const events: ArcaEvent[] = [];

    wsaa = (response) => giveFault(response, 'coe.notAuthorized');
    await failure(access({ alPedir: (event) => events.push(event) }).ticket('wsfe'));

    expect(events.at(-1)).toMatchObject({ resultado: 'SERVICIO_NO_AUTORIZADO', tipo: 'fin' });
  });
});

it('si no se pueden leer los tickets guardados, lo dice y no pide otro', async () => {
  const cause = new Error('la base no contesta');
  const error = await failure(
    access({ tickets: { guardar: async () => Promise.resolve(), leer: async () => Promise.reject(cause) } }).ticket(
      'wsfe',
    ),
  );

  expect(error).toMatchObject({ cause, codigo: 'TICKETS_SIN_LEER', enviado: false });
  expect(server.received).toHaveLength(0);
});

it('un ticket guardado se lee una sola vez', async () => {
  let reads = 0;
  const client = access({
    tickets: {
      guardar: async () => Promise.resolve(),
      leer: async () => {
        reads += 1;

        return Promise.resolve({ sign: 'S', token: 'T', vence: new Date(Date.now() + HOUR).toISOString() });
      },
    },
  });

  await client.ticket('wsfe');
  await client.ticket('wsfe');
  expect(reads).toBe(1);
});
