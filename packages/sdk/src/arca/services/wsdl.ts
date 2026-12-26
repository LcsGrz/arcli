import type { ArcaEnvironment } from '../access/access.js';
import type { XmlElement } from '../transport/xml-reader.js';

import type { FieldDefinition, OperationDefinition, ServiceDefinition } from './operation.js';

const XSD = 'http://www.w3.org/2001/XMLSchema';
const SOAP_VERSIONS = new Map<string | undefined, '1.1' | '1.2'>([
  ['http://schemas.xmlsoap.org/wsdl/soap/', '1.1'],
  ['http://schemas.xmlsoap.org/wsdl/soap12/', '1.2'],
]);
type Primitive = NonNullable<FieldDefinition['type']>;

const PRIMITIVES = new Map<string, Primitive>([
  ['boolean', 'boolean'],
  ['decimal', 'decimal'],
  ['double', 'decimal'],
  ['float', 'decimal'],
  ...['byte', 'int', 'integer', 'long', 'negativeInteger', 'nonNegativeInteger', 'nonPositiveInteger'].map(
    (name): [string, Primitive] => [name, 'integer'],
  ),
  ...['positiveInteger', 'short', 'unsignedByte', 'unsignedInt', 'unsignedLong', 'unsignedShort'].map(
    (name): [string, Primitive] => [name, 'integer'],
  ),
  ...['anyURI', 'base64Binary', 'date', 'dateTime', 'normalizedString', 'string', 'time', 'token'].map(
    (name): [string, Primitive] => [name, 'string'],
  ),
]);

/** Un campo tal como está en el WSDL: además de lo que usa un pedido, lo que hace falta para escribir su tipo. */
interface WsdlField extends FieldDefinition {
  readonly namespace: string;
  /** Los valores de una lista cerrada. */
  readonly values?: readonly string[];
}

interface WsdlMessage {
  readonly element: string;
  readonly namespace: string;
  readonly type: string;
}

interface WsdlOperation {
  readonly action: string;
  readonly documentation?: string;
  readonly input?: WsdlMessage;
  readonly onlyIn?: ArcaEnvironment;
  readonly output?: WsdlMessage;
}

export interface Wsdl {
  /** La dirección del servicio, si la dice. */
  readonly address?: string;
  readonly operations: Readonly<Record<string, WsdlOperation>>;
  readonly soapVersion: '1.1' | '1.2';
  readonly types: Readonly<Record<string, readonly WsdlField[]>>;
}

type Scope = Readonly<Record<string, string>>;

interface Context {
  readonly namespace: string;
  readonly qualified: boolean;
  readonly scope: Scope;
}

interface Declaration {
  readonly context: Context;
  readonly node: XmlElement;
}

class WsdlError extends Error {
  public override readonly name = 'WsdlError';
}

const named = (element: XmlElement, name: string): readonly XmlElement[] =>
  element.children.filter((child) => child.name === name);
/** Sin los espacios de los bordes: `wscec` publica un campo como `"codigoConsulta "`, y para XML son el mismo nombre. */
const nameOf = (element: XmlElement): string => element.attributes.get('name')?.trim() ?? '';
const localName = (qualified: string): string => qualified.slice(qualified.indexOf(':') + 1);

function scopeOf(element: XmlElement, outer: Scope): Scope {
  const own = [...element.attributes].flatMap(([key, value]): [string, string][] =>
    key === 'xmlns' ? [['', value]] : key.startsWith('xmlns:') ? [[key.slice(6), value]] : [],
  );

  return { ...outer, ...Object.fromEntries(own) };
}

interface QualifiedName {
  readonly key: string;
  readonly name: string;
  readonly namespace: string;
}

/** `tns:AlicIva` → `{http://…}AlicIva`. */
function resolve(qualified: string | undefined, scope: Scope): QualifiedName {
  if (!qualified) {
    throw new WsdlError('Falta el nombre de un tipo o de un elemento.');
  }

  const prefix = qualified.includes(':') ? qualified.slice(0, qualified.indexOf(':')) : '';
  const name = localName(qualified);
  const namespace = scope[prefix];

  if (namespace === undefined) {
    throw new WsdlError(`El prefijo de ${qualified} no está declarado.`);
  }

  return { key: `{${namespace}}${name}`, name, namespace };
}

/** Los tipos y elementos declarados, y los tipos que se van usando, por su nombre. */
class Schemas {
  public readonly types: Record<string, WsdlField[]> = {};
  private readonly complex = new Map<string, Declaration>();
  private readonly elements = new Map<string, Declaration>();
  /** De qué declaración es cada nombre de `types`: dos distintas no pueden compartirlo. */
  private readonly owners = new Map<string, XmlElement>();
  private readonly simple = new Map<string, Declaration>();

  public constructor(root: XmlElement, rootScope: Scope) {
    for (const types of named(root, 'types')) {
      for (const schema of named(types, 'schema')) {
        this.addSchema(schema, scopeOf(schema, scopeOf(types, rootScope)));
      }
    }
  }

  private addSchema(schema: XmlElement, scope: Scope): void {
    const context = {
      namespace: schema.attributes.get('targetNamespace') ?? '',
      qualified: schema.attributes.get('elementFormDefault') === 'qualified',
      scope,
    };

    for (const node of schema.children) {
      const key = `{${context.namespace}}${nameOf(node)}`;

      switch (node.name) {
        case 'complexType':
          this.complex.set(key, { context, node });
          break;
        case 'element':
          this.elements.set(key, { context, node });
          break;
        case 'simpleType':
          this.simple.set(key, { context, node });
          break;
        // `group`: wsfecred declara uno vacío que no usa. Si algo lo usa, falla ahí.
        case 'annotation':
        case 'attribute':
        case 'group':
          break;
        case 'import':
        case 'include':
          if (node.attributes.has('schemaLocation')) {
            throw new WsdlError('Trae tipos de otro archivo, que hay que poner adentro.');
          }
          break;
        default:
          throw new WsdlError(`No conozco ${node.name}.`);
      }
    }
  }

  /** El tipo del contenido de un elemento de los de afuera. */
  public typeOfElement({ key }: QualifiedName): string {
    const declaration = this.elements.get(key);

    if (!declaration) {
      throw new WsdlError(`Falta el elemento ${key}.`);
    }

    const { reference } = this.field(declaration.node, declaration.context, false);

    if (reference === undefined) {
      throw new WsdlError(`El elemento ${key} no tiene campos.`);
    }

    return reference;
  }

  private addType(name: string, { context, node }: Declaration): void {
    const owner = this.owners.get(name);

    if (owner === node) {
      return;
    }

    if (owner) {
      throw new WsdlError(`Hay dos tipos ${name}.`);
    }

    // Antes de leer los campos: un tipo puede contenerse a sí mismo.
    const fields: WsdlField[] = [];

    this.owners.set(name, node);
    this.types[name] = fields;
    fields.push(...this.fieldsOf(node, context));
  }

  private simpleType({ context, node }: Declaration): Pick<WsdlField, 'type' | 'values'> {
    const [restriction] = named(node, 'restriction');

    // Una unión o una lista: se manda y se lee como texto.
    if (!restriction) {
      return { type: 'string' };
    }

    const base = this.typeNamed(restriction.attributes.get('base'), context);
    const values = named(restriction, 'enumeration').map((entry) => entry.attributes.get('value') ?? '');

    return { ...(base.type ? { type: base.type } : {}), ...(values.length > 0 ? { values } : {}) };
  }

  private typeNamed(qualified: string | undefined, context: Context): Pick<WsdlField, 'reference' | 'type' | 'values'> {
    const { key, name, namespace } = resolve(qualified, context.scope);

    if (namespace === XSD) {
      const type = PRIMITIVES.get(name);

      if (!type) {
        throw new WsdlError(`No conozco el tipo ${name}.`);
      }

      return { type };
    }

    const simple = this.simple.get(key);

    if (simple) {
      return this.simpleType(simple);
    }

    const complex = this.complex.get(key);

    if (!complex) {
      throw new WsdlError(`Falta el tipo ${key}.`);
    }

    this.addType(name, complex);

    return { reference: name };
  }

  private field(node: XmlElement, context: Context, inChoice: boolean): WsdlField {
    const reference = node.attributes.get('ref');
    const target = reference ? this.elements.get(resolve(reference, context.scope).key) : { context, node };

    if (!target) {
      throw new WsdlError(`Falta el elemento ${String(reference)}.`);
    }

    const form = node.attributes.get('form');
    const qualified = reference !== undefined || (form ? form === 'qualified' : context.qualified);
    const maximum = node.attributes.get('maxOccurs') ?? '1';

    return {
      name: nameOf(target.node),
      ...this.typeOfNode(target),
      namespace: qualified ? target.context.namespace : '',
      ...(maximum === 'unbounded' || Number(maximum) > 1 ? { list: true } : {}),
      ...(target.node.attributes.get('nillable') === 'true' ? { nillable: true } : {}),
      ...(inChoice || node.attributes.get('minOccurs') === '0' ? { optional: true } : {}),
    };
  }

  private typeOfNode({ context, node }: Declaration): Pick<WsdlField, 'reference' | 'type' | 'values'> {
    const [complex] = named(node, 'complexType');
    const [simple] = named(node, 'simpleType');

    if (simple) {
      return this.simpleType({ context, node: simple });
    }

    if (!complex) {
      return this.typeNamed(node.attributes.get('type'), context);
    }

    // El tipo no tiene nombre: lleva el del elemento, salvo que ya haya otro que se llame igual (wsbfe).
    const name = this.complex.has(`{${context.namespace}}${nameOf(node)}`) ? `${nameOf(node)}Element` : nameOf(node);

    this.addType(name, { context, node: complex });

    return { reference: name };
  }

  private fieldsOf(node: XmlElement, context: Context, inChoice = false): readonly WsdlField[] {
    return node.children.flatMap((child): readonly WsdlField[] => {
      switch (child.name) {
        case 'annotation':
          return [];
        case 'element':
          return [this.field(child, context, inChoice)];
        case 'all':
        case 'sequence':
          return this.fieldsOf(child, context, inChoice);
        // Va una de las opciones: ninguna es obligatoria por sí sola.
        case 'choice':
          return this.fieldsOf(child, context, true);
        case 'complexContent':
          return named(child, 'extension').flatMap((extension) => {
            const base = this.complex.get(resolve(extension.attributes.get('base'), context.scope).key);

            if (!base) {
              throw new WsdlError(`Falta el tipo que extiende ${nameOf(node)}.`);
            }

            return [...this.fieldsOf(base.node, base.context), ...this.fieldsOf(extension, context)];
          });
        default:
          throw new WsdlError(`No conozco ${child.name} adentro de un tipo.`);
      }
    });
  }
}

interface Binding {
  readonly node: XmlElement;
  readonly version: '1.1' | '1.2';
}

/** Los `binding` de SOAP. La versión es el espacio de nombres de su `<soap:binding>`; los de HTTP a secas no tienen. */
function soapBindings(root: XmlElement, rootScope: Scope): readonly Binding[] {
  return named(root, 'binding').flatMap((node) => {
    const [soap] = named(node, 'binding');
    const version = soap && SOAP_VERSIONS.get(scopeOf(soap, scopeOf(node, rootScope))[soap.prefix]);

    return version ? [{ node, version }] : [];
  });
}

/** Lee un WSDL 1.1 de los que publica ARCA (SOAP, document/literal). Lo que no conoce falla: no lo adivina. */
export function readWsdl(root: XmlElement): Wsdl {
  if (root.name !== 'definitions') {
    throw new WsdlError('No es un WSDL.');
  }

  if (named(root, 'import').length > 0) {
    throw new WsdlError('Trae una parte de otro archivo, que hay que poner adentro.');
  }

  const rootScope = scopeOf(root, {});
  const schemas = new Schemas(root, rootScope);
  const bindings = soapBindings(root, rootScope);
  const binding = bindings.find(({ version }) => version === '1.2') ?? bindings[0];

  if (!binding) {
    throw new WsdlError('No tiene un servicio SOAP.');
  }

  const messages = new Map(named(root, 'message').map((message) => [nameOf(message), named(message, 'part')]));
  const readMessage = (node: XmlElement | undefined): WsdlMessage | undefined => {
    const [part, ...others] = messages.get(localName(node?.attributes.get('message') ?? '')) ?? [];

    if (!part) {
      return undefined;
    }

    if (others.length > 0) {
      throw new WsdlError('Tiene un mensaje con más de una parte.');
    }

    const element = resolve(part.attributes.get('element'), scopeOf(part, rootScope));

    return { element: element.name, namespace: element.namespace, type: schemas.typeOfElement(element) };
  };
  const actions = new Map(
    named(binding.node, 'operation').map((operation) => [
      nameOf(operation),
      named(operation, 'operation')[0]?.attributes.get('soapAction') ?? '',
    ]),
  );
  const portName = localName(binding.node.attributes.get('type') ?? '');
  const portType = named(root, 'portType').find((candidate) => nameOf(candidate) === portName);
  const operations = (portType ? named(portType, 'operation') : []).map((operation): [string, WsdlOperation] => {
    const documentation = named(operation, 'documentation')[0]?.text.replace(/\s+/g, ' ').trim();
    const input = readMessage(named(operation, 'input')[0]);
    const output = readMessage(named(operation, 'output')[0]);

    return [
      nameOf(operation),
      {
        action: actions.get(nameOf(operation)) ?? '',
        ...(documentation ? { documentation } : {}),
        ...(input ? { input } : {}),
        ...(output ? { output } : {}),
      },
    ];
  });
  const address = named(root, 'service')
    .flatMap((service) => named(service, 'port'))
    .find((port) => localName(port.attributes.get('binding') ?? '') === nameOf(binding.node))
    ?.children.find(({ name }) => name === 'address')
    ?.attributes.get('location');

  return {
    ...(address === undefined ? {} : { address }),
    operations: Object.fromEntries(operations),
    soapVersion: binding.version,
    types: schemas.types,
  };
}

/** Los nombres que usa cada servicio para el token, la firma y el CUIT de su credencial. */
const CREDENTIAL = {
  cuit: /^(cuit(agente|delegado|empresaconectada|representad[ao])?|representadocuit)$/i,
  sign: /^(sign|firma)$/i,
  token: /^token$/i,
} as const;

function credentialIn(
  fields: readonly WsdlField[] = [],
): { readonly cuit?: string; readonly sign: string; readonly token: string } | undefined {
  const find = (pattern: RegExp): string | undefined => fields.find(({ name }) => pattern.test(name))?.name;
  const cuit = find(CREDENTIAL.cuit);
  const sign = find(CREDENTIAL.sign);
  const token = find(CREDENTIAL.token);

  return sign === undefined || token === undefined
    ? undefined
    : { ...(cuit === undefined ? {} : { cuit }), sign, token };
}

/** Dónde va la credencial: suelta entre los campos del pedido o adentro de uno de ellos. @internal La usa el generador. */
export function findCredential(
  input: WsdlMessage | undefined,
  types: Wsdl['types'],
): OperationDefinition['credential'] | undefined {
  const fields = input ? (types[input.type] ?? []) : [];
  const loose = credentialIn(fields);

  if (loose) {
    return loose;
  }

  for (const { name, reference } of fields) {
    const inside = reference === undefined ? undefined : credentialIn(types[reference]);

    if (inside) {
      return { container: name, ...inside };
    }
  }

  return undefined;
}

/** Lo que hace falta para hacer los pedidos, a partir del WSDL. */
export function toDefinition(
  { operations, soapVersion, types }: Wsdl,
  {
    kindOf,
    name,
    url,
  }: {
    readonly kindOf: (operation: string) => OperationDefinition['kind'];
    readonly name: string;
    readonly url: ServiceDefinition['url'];
  },
): ServiceDefinition {
  // Casi todos los servicios califican todos los campos igual: se escribe solo lo que se aparta.
  const counts = new Map<string, number>();

  for (const { namespace } of Object.values(types).flat()) {
    counts.set(namespace, (counts.get(namespace) ?? 0) + 1);
  }

  const [[fieldNamespace] = ['']] = [...counts].toSorted(([, left], [, right]) => right - left);

  return {
    fieldNamespace,
    name,
    operations: Object.fromEntries(
      Object.entries(operations).map(([operation, { action, input, onlyIn, output }]) => {
        const credential = findCredential(input, types);

        return [
          operation,
          {
            action,
            ...(credential ? { credential } : {}),
            ...(input ? { input } : {}),
            kind: kindOf(operation),
            ...(onlyIn ? { onlyIn } : {}),
            ...(output ? { output: { element: output.element, type: output.type } } : {}),
          },
        ];
      }),
    ),
    soapVersion,
    types: Object.fromEntries(
      Object.entries(types).map(([type, fields]) => [
        type,
        fields.map(({ list, name: field, namespace, nillable, optional, reference, type: primitive }) => ({
          name: field,
          ...(reference === undefined ? { type: primitive ?? 'string' } : { reference }),
          ...(list ? { list } : {}),
          ...(namespace === fieldNamespace ? {} : { namespace }),
          ...(nillable ? { nillable } : {}),
          ...(optional ? { optional } : {}),
        })),
      ]),
    ),
    url,
  };
}
