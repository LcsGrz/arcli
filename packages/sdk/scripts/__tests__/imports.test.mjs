import { describe, expect, it } from 'vitest';

import { readWsdl } from '../../src/arca/services/wsdl.ts';
import { parseXml } from '../../src/arca/transport/xml-reader.ts';
import { withImports } from '../imports.mjs';

const URL_WSDL = 'https://arca.test/ws/servicio?wsdl';
const NAMESPACES =
  'xmlns:w="http://schemas.xmlsoap.org/wsdl/" xmlns:s="http://schemas.xmlsoap.org/wsdl/soap/" xmlns:x="http://www.w3.org/2001/XMLSchema" xmlns:t="urn:t"';
const schema = (content) =>
  `<?xml version="1.0"?>\n<x:schema xmlns:x="http://www.w3.org/2001/XMLSchema" xmlns:t="urn:t" targetNamespace="urn:t">${content}</x:schema>`;
const REQUEST =
  '<x:element name="pedir"><x:complexType><x:sequence><x:element name="dato" type="t:dato"/></x:sequence></x:complexType></x:element>';
const DATUM = '<x:complexType name="dato"><x:sequence><x:element name="a" type="x:int"/></x:sequence></x:complexType>';
const parts = (types) =>
  `<w:types>${types}</w:types><w:message name="pedir"><w:part name="p" element="t:pedir"/></w:message><w:portType name="P"><w:operation name="pedir"><w:input message="t:pedir"/></w:operation></w:portType>`;
const BINDING =
  '<w:binding name="B" type="t:P"><s:binding/><w:operation name="pedir"><s:operation soapAction=""/></w:operation></w:binding>';
const wsdl = (content, namespaces = NAMESPACES) => `<w:definitions ${namespaces}>${content}</w:definitions>`;
const from = (files) => async (url) => {
  if (!Object.hasOwn(files, url)) throw new Error(`No se esperaba ${url}`);

  return files[url];
};
const typesOf = (text) => readWsdl(parseXml(text)).types;
const EXPECTED = { dato: [expect.objectContaining({ name: 'a' })], pedir: [expect.objectContaining({ name: 'dato' })] };

describe('lo que ARCA deja en otros archivos queda adentro', () => {
  it('uno que no importa nada queda igual', async () => {
    const text = wsdl(parts(schema(REQUEST + DATUM).slice(22)) + BINDING);

    await expect(withImports(text, URL_WSDL, from({}))).resolves.toBe(text);
  });

  it('los tipos, aunque un archivo traiga otro y se nombren entre ellos', async () => {
    const text = wsdl(parts('<x:schema><x:import namespace="urn:t" schemaLocation="./a.xsd"/></x:schema>') + BINDING);
    const files = {
      'https://arca.test/ws/a.xsd': schema(`<x:include schemaLocation="tipos/b.xsd"/>${REQUEST}`),
      'https://arca.test/ws/tipos/b.xsd': schema(`<x:include schemaLocation="../a.xsd"/>${DATUM}`),
    };

    expect(typesOf(await withImports(text, URL_WSDL, from(files)))).toEqual(EXPECTED);
  });

  it('otro WSDL, con los prefijos que el de afuera no declara', async () => {
    const text = wsdl(
      `<w:import namespace="urn:t" location="https://arca.test/ws/servicio?wsdl=padre&amp;v=1">\n</w:import>${BINDING}`,
      NAMESPACES.replace(' xmlns:x="http://www.w3.org/2001/XMLSchema"', ''),
    );
    const files = { 'https://arca.test/ws/servicio?wsdl=padre&v=1': wsdl(parts(schema(REQUEST + DATUM).slice(22))) };

    expect(typesOf(await withImports(text, URL_WSDL, from(files)))).toEqual(EXPECTED);
  });

  it('no los junta si un prefijo quiere decir dos cosas', async () => {
    const text = wsdl(`<w:import location="padre.wsdl"/>${BINDING}`);
    const files = { 'https://arca.test/ws/padre.wsdl': wsdl('', NAMESPACES.replace('urn:t', 'urn:otro')) };

    await expect(withImports(text, URL_WSDL, from(files))).rejects.toThrow('usan distinto xmlns:t="urn:otro"');
  });
});
