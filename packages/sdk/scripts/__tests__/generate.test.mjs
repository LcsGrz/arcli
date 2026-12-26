import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { format, resolveConfig } from 'prettier';
import { describe, expect, it } from 'vitest';

import { DEFINITIONS } from '../../src/arca/services/index.ts';
import { findCredential, readWsdl, toDefinition } from '../../src/arca/services/wsdl.ts';
import { parseXml } from '../../src/arca/transport/xml-reader.ts';
import { generate } from '../generate.mjs';
import { SERVICES } from '../services.mjs';

const sdk = { findCredential, parseXml, readWsdl, toDefinition };
const directory = fileURLToPath(new URL('../../src/arca/services', import.meta.url));
const read = (path) => readFileSync(join(directory, path), 'utf8');
/** Los WSDL guardados, con un reemplazo en uno. */
const changing = (target, from, to) => (path) => {
  const text = read(path);

  if (path !== target) return text;
  if (!text.includes(from)) throw new Error(`${target} no tiene ${from}`);

  return text.replaceAll(from, to);
};

describe('los servicios generados', () => {
  it('son los que salen de los WSDL guardados', async () => {
    const options = await resolveConfig(join(directory, 'index.ts'));

    for (const [path, text] of Object.entries(generate({ ...sdk, read }))) {
      expect(await format(text, { ...options, parser: 'typescript' }), path).toBe(read(path));
    }
  });

  it('tienen todas las operaciones: 593, y cuatro que están solo en testing', () => {
    const operations = Object.values(DEFINITIONS).flatMap((service) => Object.entries(service.operations));
    const only = operations.filter(([, { onlyIn }]) => onlyIn);

    expect(Object.keys(DEFINITIONS)).toHaveLength(45);
    expect(operations.length - only.length).toBe(593);
    expect(only.map(([name, { onlyIn }]) => `${name} ${onlyIn}`)).toEqual([
      'DocumentosVigentes testing',
      'ListaDatoComplementario testing',
      'getPersona_v3 testing',
      'getPersonaList_v3 testing',
    ]);
  });

  it('lo que escribe en ARCA es esto y nada más', () => {
    const writes = Object.values(DEFINITIONS).flatMap((service) =>
      Object.entries(service.operations)
        .filter(([, { kind }]) => kind === 'write')
        .map(([name]) => `${service.name}.${name}`),
    );

    expect(writes.toSorted()).toEqual(
      Object.entries(SERVICES)
        .flatMap(([service, { writes: names = [] }]) => names.map((name) => `${service}.${name}`))
        .toSorted(),
    );
    expect(writes).toHaveLength(187);
  });

  it('todos los nombres de los campos se pueden mandar', () => {
    const names = Object.values(DEFINITIONS).flatMap(({ name, types }) =>
      Object.entries(types).flatMap(([type, fields]) => fields.map((field) => `${name}.${type}.${field.name}`)),
    );

    expect(names.length).toBeGreaterThan(1000);
    expect(names.filter((name) => !/^[\w.-]+$/.test(name))).toEqual([]);
  });

  it('cada operación que no es de estado ni el login lleva la credencial', () => {
    const open = Object.values(DEFINITIONS).flatMap((service) =>
      Object.entries(service.operations)
        .filter(([, { credential }]) => !credential)
        .map(([name]) => name),
    );

    expect(open).toHaveLength(46);
    expect(open.filter((name) => !/dummy$/i.test(name))).toEqual(['GetVersion', 'loginCms']);
  });
});

describe('frena si ARCA cambia algo que hay que mirar', () => {
  it('una operación nueva que no se sabe si escribe', () => {
    const both = (path) =>
      path.startsWith('wscdc/') ? read(path).replaceAll('ComprobantesTipoConsultar', 'ComprobanteBorrar') : read(path);

    expect(() => generate({ ...sdk, read: both })).toThrow(/ComprobanteBorrar de wscdc consulta o escribe/);
  });

  it('una operación nueva con nombre parecido al de una consulta', () => {
    const both = (path) =>
      path.startsWith('wsfe/') ? read(path).replaceAll('FECompTotXRequest', 'FECompAnular') : read(path);

    expect(() => generate({ ...sdk, read: both })).toThrow(/FECompAnular de wsfe consulta o escribe/);
  });

  it('un tipo distinto en cada entorno', () => {
    expect(() =>
      generate({
        ...sdk,
        read: changing('wscdc/wsdl/testing.wsdl', 'name="ImpTotal" type="s:double"', 'name="ImpTotal" type="s:string"'),
      }),
    ).toThrow(/distinto en testing y en producción/);
  });

  it('una operación que ARCA sacó, aunque solo consulte', () => {
    const both = (path) =>
      path.startsWith('wscec/') ? read(path).replaceAll('obtenerConsultas', 'consultarTodo') : read(path);

    expect(() => generate({ ...sdk, read: both })).toThrow(/wscec ya no tiene obtenerConsultas/);
  });

  it('una credencial que no reconoce', () => {
    const both = (path) =>
      path.startsWith('wsapoc/') ? read(path).replaceAll('name="CUITDelegado"', 'name="Quien"') : read(path);

    expect(() => generate({ ...sdk, read: both })).toThrow(/No encuentro la credencial/);
  });
});
