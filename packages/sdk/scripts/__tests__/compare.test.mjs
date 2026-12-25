import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { readWsdl } from '../../src/arca/services/wsdl.ts';
import { parseXml } from '../../src/arca/transport/xml-reader.ts';
import { check } from '../compare.mjs';

const read = (path) => readFileSync(new URL(`../../src/arca/services/${path}`, import.meta.url), 'utf8');
const saved = read('wsfe/wsdl/produccion.wsdl');
const compare = (published, extra = {}) => check({ parseXml, published, readWsdl, saved, ...extra });
const changing = (from, to) => {
  if (!saved.includes(from)) throw new Error(`El WSDL no tiene ${from}`);

  return saved.replace(from, to);
};
const FIELD = '<s:element minOccurs="1" maxOccurs="1" name="CantReg" type="s:int" />';

describe('un cambio de ARCA', () => {
  it('ninguno si publica lo mismo, o solo cambió un texto', () => {
    expect(compare(saved)).toEqual({ cambios: [] });
    expect(compare(saved.replace(/(<wsdl:documentation[^>]*>)[^<]*/, '$1Otro texto'))).toEqual({ cambios: [] });
  });

  it.each([
    ['un campo nuevo', `${FIELD}<s:element minOccurs="0" name="Nuevo" type="s:string" />`, 'Campo nuevo:', 'Nuevo'],
    ['uno que se va', '', 'Ya no está el campo', 'CantReg'],
    ['otro tipo', FIELD.replace('s:int', 's:string'), 'Cambió el campo', 'era integer'],
    ['uno que pasa a ser opcional', FIELD.replace('minOccurs="1"', 'minOccurs="0"'), 'Cambió el campo', 'opcional'],
  ])('%s', (_case, to, message, detail) => {
    const { cambios } = compare(changing(FIELD, to));

    // Lo heredan la cabecera del pedido y la de la respuesta.
    expect(cambios).toHaveLength(2);

    for (const change of cambios) {
      expect(change).toContain(message);
      expect(change).toContain(detail);
    }
  });

  it('una operación nueva, una que se va y una con otra acción', () => {
    const renamed = saved.replaceAll('<wsdl:operation name="FEDummy">', '<wsdl:operation name="FEDummy2">');

    expect(compare(renamed).cambios).toEqual(['Ya no está la operación FEDummy.', 'Operación nueva: FEDummy2.']);
    expect(compare(saved.replaceAll('FEV1/FEDummy"', 'FEV1/FEOtro"')).cambios).toEqual([
      'Cambió el pedido o la respuesta de FEDummy.',
    ]);
  });

  it('uno que el SDK no sabe leer también se avisa', () => {
    expect(compare(changing(FIELD, '<s:any />')).cambios).toEqual([
      expect.stringContaining('el SDK no lo sabe leer: No conozco any'),
    ]);
  });
});

describe('lo que no es un cambio', () => {
  it.each([
    ['una página de error', '<html><body>Servicio no disponible</body></html>'],
    ['algo que no es XML', 'Bad gateway'],
    ['nada', ''],
    ['un WSDL cortado', saved.slice(0, saved.length / 2)],
  ])('%s', (_case, published) => {
    const result = compare(published);

    expect(result.sinRespuesta).toBeTypeOf('string');
    expect(result.cambios).toBeUndefined();
  });
});

describe('un WSDL que ARCA publica sin los tipos', () => {
  const broken = read('wsmtxca/wsdl/testing.wsdl');

  it('se controla por sus operaciones', () => {
    expect(compare(broken, { broken: true, saved: broken })).toEqual({ cambios: [] });
    expect(
      compare(broken.replaceAll('"solicitarCAEA"', '"solicitarOtro"'), { broken: true, saved: broken }).cambios,
    ).toEqual(['Ya no está la operación solicitarCAEA.', 'Operación nueva: solicitarOtro.']);
  });

  it('avisa si los trae', () => {
    const { cambios } = compare(read('wsmtxca/wsdl/produccion.wsdl'), { broken: true, saved: broken });

    expect(cambios).toEqual([expect.stringContaining('ahora trae los tipos')]);
  });
});
