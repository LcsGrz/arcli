import { ArcaError } from '../transport/errors.js';
import type { XmlElement } from '../transport/xml-reader.js';
import type { XmlNode } from '../transport/xml-writer.js';

import type { FieldDefinition, ServiceDefinition } from './operation.js';

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const fieldsOf = (service: ServiceDefinition, type: string): readonly FieldDefinition[] => service.types[type] ?? [];

function invalid(path: string, problem: string): ArcaError {
  return new ArcaError('ENTRADA_INVALIDA', `${path} ${problem}.`, { enviado: false });
}

/** El valor no se repite en el error: puede ser un dato de un cliente. */
function encodeValue(value: unknown, type: FieldDefinition['type'], path: string): string {
  switch (type) {
    case 'boolean':
      if (typeof value !== 'boolean') throw invalid(path, 'tiene que ser true o false');

      return String(value);
    case 'integer':
      if (!Number.isSafeInteger(value)) throw invalid(path, 'tiene que ser un número entero');

      return String(value);
    case 'decimal': {
      const text = typeof value === 'number' ? String(value) : '';

      // Fuera de esto, JavaScript lo escribe con exponente o como `NaN`.
      if (!/^-?\d+(\.\d+)?$/.test(text)) throw invalid(path, 'tiene que ser un número');

      return text;
    }
    case 'string':
    case undefined:
      if (typeof value !== 'string') throw invalid(path, 'tiene que ser un texto');

      return value;
  }
}

/** Los prefijos del pedido: uno por espacio de nombres, en el elemento de afuera. */
class Prefixes {
  private readonly byNamespace = new Map<string, string>();

  public qualify(namespace: string, name: string): string {
    if (namespace === '') {
      return name;
    }

    const prefix = this.byNamespace.get(namespace) ?? `n${this.byNamespace.size + 1}`;

    this.byNamespace.set(namespace, prefix);

    return `${prefix}:${name}`;
  }

  public attributes(): Record<string, string> {
    return Object.fromEntries([...this.byNamespace].map(([namespace, prefix]) => [`xmlns:${prefix}`, namespace]));
  }
}

const NIL = { 'xmlns:xsi': 'http://www.w3.org/2001/XMLSchema-instance', 'xsi:nil': 'true' };

function encodeFields(
  service: ServiceDefinition,
  type: string,
  value: unknown,
  path: string,
  prefixes: Prefixes,
): readonly XmlNode[] {
  if (!isRecord(value)) {
    throw invalid(path, 'tiene que ser un objeto');
  }

  const fields = fieldsOf(service, type);
  const unknown = Object.keys(value).find((key) => !fields.some(({ name }) => name === key));

  // Un opcional mal escrito no llegaría a ARCA y nadie se enteraría.
  if (unknown !== undefined) {
    throw invalid(`${path}.${unknown}`, 'no existe en el servicio');
  }

  // En el orden del WSDL, no en el del objeto.
  return fields.flatMap((field) => {
    const { list, name, namespace = service.fieldNamespace, nillable, optional, reference } = field;
    const here = `${path}.${name}`;
    const own = Object.hasOwn(value, name) ? value[name] : undefined;

    if (own === undefined) {
      if (!optional) throw invalid(here, 'falta');

      return [];
    }

    if (list && !Array.isArray(own)) {
      throw invalid(here, 'tiene que ser una lista');
    }

    const items: readonly unknown[] = list && Array.isArray(own) ? own : [own];

    return items.map((item, index): XmlNode => {
      const itemPath = list ? `${here}[${index}]` : here;
      const element = prefixes.qualify(namespace, name);

      if (item === null && nillable) {
        return { attributes: NIL, name: element };
      }

      return reference === undefined
        ? { name: element, text: encodeValue(item, field.type, itemPath) }
        : { children: encodeFields(service, reference, item, itemPath, prefixes), name: element };
    });
  });
}

/** El elemento del pedido. Lo que no cumple el WSDL se rechaza antes de mandar nada. */
export function encodeRequest(
  service: ServiceDefinition,
  { element, namespace, type }: { readonly element: string; readonly namespace: string; readonly type: string },
  value: unknown,
): XmlNode {
  const prefixes = new Prefixes();
  const name = prefixes.qualify(namespace, element);
  const children = encodeFields(service, type, value, element, prefixes);

  return { attributes: prefixes.attributes(), children, name };
}

function decodeValue({ text }: XmlElement, type: FieldDefinition['type']): boolean | number | string | undefined {
  switch (type) {
    case 'boolean': {
      const value = text.trim();

      return value === 'true' || value === '1' ? true : value === 'false' || value === '0' ? false : undefined;
    }
    case 'decimal':
    case 'integer': {
      const value = text.trim() === '' ? Number.NaN : Number(text);

      // Un entero que no entra en un `number` cambiaría de valor: mejor que falte.
      return Number.isFinite(value) && (type === 'decimal' || Number.isSafeInteger(value)) ? value : undefined;
    }
    case 'string':
    case undefined:
      return text;
  }
}

/** Lo que no está en el WSDL también se entrega, como texto u objeto: ARCA agrega campos sin avisar. */
function decodeUnknown(element: XmlElement): unknown {
  return element.children.length === 0 ? element.text : decodeUnknownFields(element.children);
}

/** Uno que se repite es una lista. */
const decodeUnknownFields = (elements: readonly XmlElement[]): Record<string, unknown> =>
  Object.fromEntries(
    [...Map.groupBy(elements, ({ name }) => name)].map(([name, group]) => {
      const values = group.map(decodeUnknown);

      return [name, values.length > 1 ? values : values[0]];
    }),
  );

const isNil = ({ attributes }: XmlElement): boolean =>
  [...attributes].some(([name, value]) => name.endsWith(':nil') && (value === 'true' || value === '1'));

/**
 * La respuesta como objeto. No falla por un campo: uno que falta o que no se entiende queda sin valor, y se lee todo lo
 * demás. En una emisión, el CAE puede venir al lado.
 */
export function decodeAnswer(service: ServiceDefinition, type: string, element: XmlElement): Record<string, unknown> {
  const fields = fieldsOf(service, type);
  const decode = (field: FieldDefinition, child: XmlElement): unknown => {
    if (isNil(child)) return undefined;

    return field.reference === undefined
      ? decodeValue(child, field.type)
      : decodeAnswer(service, field.reference, child);
  };
  const known = fields.flatMap((field): [string, unknown][] => {
    const values = element.children
      .filter(({ name }) => name === field.name)
      .map((child) => decode(field, child))
      .filter((value) => value !== undefined);

    if (field.list) return [[field.name, values]];

    return values.length > 0 ? [[field.name, values[0]]] : [];
  });
  const extra = element.children.filter(({ name }) => !fields.some((field) => field.name === name));

  return { ...decodeUnknownFields(extra), ...Object.fromEntries(known) };
}
