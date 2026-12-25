import { readFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { startHttpsServer } from '../../transport/__tests__/https-server.js';
import { ArcaError } from '../../transport/errors.js';
import { createService, type ServiceOptions } from '../create-service.js';

const WSDL = readFileSync(new URL('../wsfe/wsdl/testing.wsdl', import.meta.url), 'utf8');
/** Uno mínimo, como el que ARCA podría publicar mañana. */
const small = ({ address = '<soap:address location="https://arca.test/nuevo"/>', output = '', types = '' } = {}) => `
<w:definitions xmlns:w="http://schemas.xmlsoap.org/wsdl/" xmlns:soap="http://schemas.xmlsoap.org/wsdl/soap/"
  xmlns:x="http://www.w3.org/2001/XMLSchema" xmlns:t="http://nuevo/">
  <w:types><x:schema targetNamespace="http://nuevo/">
    <x:element name="informar"><x:complexType><x:sequence><x:element name="dato" type="x:string"/></x:sequence></x:complexType></x:element>
    ${types}
  </x:schema></w:types>
  <w:message name="pedido"><w:part name="p" element="t:informar"/></w:message>
  <w:portType name="P"><w:operation name="informar"><w:input message="t:pedido"/>${output}</w:operation></w:portType>
  <w:binding name="B" type="t:P"><soap:binding/><w:operation name="informar"><soap:operation soapAction="urn:i"/></w:operation></w:binding>
  <w:service name="S"><w:port name="N" binding="t:B">${address}</w:port></w:service>
</w:definitions>`;

let server: Awaited<ReturnType<typeof startHttpsServer>>;
let answer: (response: ServerResponse) => void;
let logins: string[];

const answering = (body: string) => {
  answer = (response) =>
    response.end(`<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body>${body}</s:Body></s:Envelope>`);
};
const create = (extra: Partial<ServiceOptions> = {}) =>
  createService({
    acceso: {
      entorno: 'testing',
      ticket: async (servicio) => {
        logins.push(servicio);

        return { sign: 'S', token: 'T', vence: '' };
      },
    },
    agente: server.agent,
    cuit: '20111111112',
    direccion: server.url,
    nombre: 'nuevo',
    wsdl: WSDL,
    ...extra,
  });

beforeAll(async () => {
  server = await startHttpsServer((response) => answer(response));
});
afterAll(() => server.close());
beforeEach(() => {
  server.received.length = 0;
  logins = [];
});

describe('un servicio que el SDK no trae', () => {
  it('se llama con su nombre y su WSDL: la credencial va donde la pide', async () => {
    answering(
      '<FECompUltimoAutorizadoResponse><FECompUltimoAutorizadoResult><CbteNro>7</CbteNro></FECompUltimoAutorizadoResult></FECompUltimoAutorizadoResponse>',
    );

    expect(await create().llamar('FECompUltimoAutorizado', { CbteTipo: 11, PtoVta: 4 })).toEqual({
      FECompUltimoAutorizadoResult: { CbteNro: 7 },
    });
    expect(logins).toEqual(['nuevo']);
    expect(server.received[0]?.body).toContain(
      '<n1:Auth><n1:Token>T</n1:Token><n1:Sign>S</n1:Sign><n1:Cuit>20111111112</n1:Cuit></n1:Auth><n1:PtoVta>4</n1:PtoVta>',
    );
  });

  it('dice qué operaciones tiene', () => {
    expect(create().operaciones).toContain('FEDummy');
  });

  it('entrega lo que venga si el WSDL no declara la respuesta', async () => {
    answering('<loQueSea><numero>7</numero></loQueSea>');
    expect(await create({ wsdl: small() }).llamar('informar', { dato: 'a' })).toEqual({ numero: '7' });
  });

  it('solo se cancela lo que se declaró como consulta', async () => {
    const opciones = { senal: AbortSignal.abort() };

    await expect(create().llamar('FEDummy', {}, opciones)).rejects.toMatchObject({ codigo: 'ENTRADA_INVALIDA' });
    await expect(create({ consultas: ['FEDummy'] }).llamar('FEDummy', {}, opciones)).rejects.toMatchObject({
      codigo: 'CONSULTA_CANCELADA',
    });
    expect(server.received).toHaveLength(0);
  });

  it('en solo lectura anda solo lo que se declaró como consulta', async () => {
    answering('<FEDummyResponse/>');

    const service = create({ consultas: ['FEDummy'], soloLectura: true });

    await expect(service.llamar('FEDummy')).resolves.toEqual({});
    await expect(service.llamar('FECompUltimoAutorizado', { CbteTipo: 11, PtoVta: 4 })).rejects.toMatchObject({
      codigo: 'SOLO_LECTURA',
      enviado: false,
    });
    expect(server.received).toHaveLength(1);
  });

  it.each(['FEBorrar', 'constructor'])('una operación que no existe: %s', async (name) => {
    await expect(create().llamar(name)).rejects.toMatchObject({
      codigo: 'ENTRADA_INVALIDA',
      enviado: false,
      message: `nuevo no tiene la operación ${name}.`,
    });
  });
});

describe('falla al crearlo, no al emitir', () => {
  const { direccion: _direccion, ...withoutAddress } = { direccion: '', nombre: 'nuevo', wsdl: '' };

  void _direccion;
  it.each([
    ['una página en vez del WSDL', '<html></html>', 'No se puede leer el WSDL de nuevo: No es un WSDL.'],
    ['la dirección en vez del contenido', 'https://arca.test/nuevo?wsdl', 'No se puede leer el WSDL de nuevo'],
    ['un WSDL sin dirección', small({ address: '' }), 'Falta la dirección de nuevo'],
    [
      'los tipos en otro archivo',
      small({ types: '<x:include schemaLocation="tipos.xsd"/>' }),
      'Trae tipos de otro archivo',
    ],
    [
      'las operaciones en otro archivo',
      '<w:definitions xmlns:w="http://schemas.xmlsoap.org/wsdl/"><w:import location="otro.wsdl"/></w:definitions>',
      'Trae una parte de otro archivo',
    ],
  ])('%s', (_case, wsdl, message) => {
    const attempt = () => createService({ ...withoutAddress, wsdl });

    expect(attempt).toThrow(ArcaError);
    expect(attempt).toThrow(message);
  });

  it('una consulta que no existe', () => {
    expect(() => create({ consultas: ['FEBorrar'] })).toThrow('nuevo no tiene la operación FEBorrar.');
  });
});
