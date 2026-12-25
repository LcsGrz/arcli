import { describe, expect, it } from 'vitest';

import { ArcaError } from '../errors.js';
import { parseXml, XmlSyntaxError } from '../xml-reader.js';
import { writeXml } from '../xml-writer.js';

describe('writeXml', () => {
  it('respeta el orden de los campos y escapa lo que rompería el pedido', () => {
    const xml = writeXml({
      attributes: { xmlns: 'http://ar.gov.afip/?a=1&b="2"' },
      children: [
        { name: 'PtoVta', text: '4' },
        { name: 'Obs', text: 'Tornería <Ñandú> & Cía' },
      ],
      name: 'Pedido',
    });

    expect(xml).toBe(
      '<Pedido xmlns="http://ar.gov.afip/?a=1&amp;b=&quot;2&quot;"><PtoVta>4</PtoVta><Obs>Tornería &lt;Ñandú&gt; &amp; Cía</Obs></Pedido>',
    );
  });

  it.each(['a & b < c > d "e" \'f\'', 'línea 1\r\nlínea 2\tfin', ']]>', '😀 ñ', '&amp;'])(
    'lo que escribe se lee igual: %j',
    (text) => {
      const { attributes, text: read } = parseXml(writeXml({ attributes: { dato: text }, name: 'a', text }));

      expect(read).toBe(text);
      expect(attributes.get('dato')).toBe(text);
    },
  );

  it.each([
    ['un carácter de control', { name: 'Obs', text: 'a\u0000b' }],
    ['medio emoji', { name: 'Obs', text: '\ud83d' }],
    ['un nombre que inyecta otra etiqueta', { name: 'a><b', text: '' }],
    ['un atributo que inyecta otro', { attributes: { 'a="1" b': '2' }, name: 'a' }],
  ])('rechaza %s antes de mandar nada', (_case, node) => {
    expect(() => writeXml(node)).toThrow(
      expect.objectContaining({ codigo: 'ENTRADA_INVALIDA', enviado: false }) as ArcaError,
    );
  });
});

describe('parseXml', () => {
  it('lee elementos, atributos, texto, CDATA y comentarios, sin los prefijos', () => {
    const root = parseXml(`\uFEFF<?xml version="1.0" encoding="utf-8"?>
      <!-- va -->
      <s:Body xmlns:s='urn:x'><ns2:dato xsi:nil="true"/><dato>Ñ &amp; &#241; &#xF1;</dato><x><![CDATA[<a>&amp;</a>]]> fin</x></s:Body>
    `);

    expect(root.name).toBe('Body');
    expect(root.children.map(({ name, text }) => [name, text])).toEqual([
      ['dato', ''],
      ['dato', 'Ñ & ñ ñ'],
      ['x', '<a>&amp;</a> fin'],
    ]);
    expect(root.children[0]?.attributes.get('xsi:nil')).toBe('true');
  });

  it('un carácter de control en una observación no tapa el resto de la respuesta', () => {
    const { children } = parseXml('<a><Obs>raro\u0001 &#x1F;</Obs><CAE>123</CAE></a>');

    expect(children[1]?.text).toBe('123');
  });

  it.each([
    ['entidad externa', '<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>'],
    ['entidad que se expande', '<!DOCTYPE a [<!ENTITY x "yy"><!ENTITY y "&x;&x;">]><a>&y;</a>'],
    ['entidad sin declarar', '<a>&x;</a>'],
    ['entidad heredada de Object', '<a>&toString;</a>'],
    ['& suelto', '<a>a & b</a>'],
    ['código imposible', '<a>&#0;</a>'],
    ['medio par', '<a>&#xD800;</a>'],
    ['código enorme', '<a>&#x110000;</a>'],
    ['cruzado', '<a><b></a></b>'],
    ['dos principales', '<a/><b/>'],
    ['texto afuera', '<a/>hola'],
    ['CDATA afuera', '<a/><![CDATA[x]]>'],
    ['atributo repetido', '<a b="1" b="2"/>'],
    ['atributo sin comillas', '<a b=1/>'],
    ['solo cierre', '</a>'],
    ['vacío', ''],
    ['texto', 'Service Unavailable'],
    ['demasiado anidado', '<a>'.repeat(5000) + '</a>'.repeat(5000)],
  ])('rechaza %s', (_case, xml) => {
    expect(() => parseXml(xml)).toThrow(XmlSyntaxError);
  });

  it('cortado en cualquier punto, se rechaza', () => {
    const xml = '<?xml version="1.0"?><a b="1"><!-- c --><d>x &amp; y</d><![CDATA[z]]><e/></a>';

    parseXml(xml);

    for (let length = 0; length < xml.length; length += 1) {
      expect(() => parseXml(xml.slice(0, length)), `cortado en ${length}`).toThrow(XmlSyntaxError);
    }
  });

  it.each([
    ['etiquetas sin cerrar', '<a '.repeat(300_000)],
    ['espacios en una etiqueta', `<a${' '.repeat(1_000_000)}`],
    ['& sueltos', `<a>${'&'.repeat(1_000_000)}</a>`],
    ['comentarios sin cerrar', `<a>${'<!--'.repeat(300_000)}`],
  ])('no se cuelga con %s', (_case, xml) => {
    const start = performance.now();

    expect(() => parseXml(xml)).toThrow(XmlSyntaxError);
    // Lineal tarda milisegundos; cuadrático, minutos.
    expect(performance.now() - start).toBeLessThan(5000);
  });
});
