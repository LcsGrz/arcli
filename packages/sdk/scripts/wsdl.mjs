/** Lee un WSDL 1.1 de los que publica ARCA: SOAP document/literal, con sus tipos adentro. Lo que no conoce, falla. */
const XSD = 'http://www.w3.org/2001/XMLSchema';
const SOAP = { 'http://schemas.xmlsoap.org/wsdl/soap/': '1.1', 'http://schemas.xmlsoap.org/wsdl/soap12/': '1.2' };
const PRIMITIVES = {
  base64Binary: 'string',
  boolean: 'boolean',
  date: 'string',
  dateTime: 'string',
  decimal: 'decimal',
  double: 'decimal',
  int: 'integer',
  long: 'integer',
  short: 'integer',
  string: 'string',
};

const named = (element, name) => element.children.filter((child) => child.name === name);
const local = (qualified) => qualified.slice(qualified.indexOf(':') + 1);

function scopeOf(element, outer) {
  const scope = { ...outer };

  for (const [key, value] of element.attributes) {
    if (key === 'xmlns') scope[''] = value;
    else if (key.startsWith('xmlns:')) scope[key.slice(6)] = value;
  }

  return scope;
}

/** `tns:AlicIva` → `{http://…}AlicIva`. */
function resolve(qualified, scope) {
  const [prefix, name] = qualified.includes(':') ? qualified.split(':') : ['', qualified];
  const namespace = scope[prefix];

  if (!namespace) throw new Error(`El prefijo de ${qualified} no está declarado.`);

  return { key: `{${namespace}}${name}`, name, namespace };
}

export function readWsdl(root) {
  const rootScope = scopeOf(root, {});
  const complex = new Map();
  const simple = new Map();
  const elements = new Map();

  for (const types of named(root, 'types')) {
    for (const schema of named(types, 'schema')) {
      const context = {
        namespace: schema.attributes.get('targetNamespace'),
        qualified: schema.attributes.get('elementFormDefault') === 'qualified',
        scope: scopeOf(schema, scopeOf(types, rootScope)),
      };

      for (const node of schema.children) {
        const key = `{${context.namespace}}${node.attributes.get('name')}`;

        if (node.name === 'complexType') complex.set(key, { context, node });
        else if (node.name === 'simpleType') simple.set(key, { context, node });
        else if (node.name === 'element') elements.set(key, { context, node });
        // Un grupo vacío que wsfecred declara y no usa.
        else if (!['annotation', 'group', 'import'].includes(node.name)) throw new Error(`No conozco ${node.name}.`);
      }
    }
  }

  /** Los tipos que hacen falta, por su nombre. */
  const types = {};
  const owners = new Map();

  const claim = (name, owner) => {
    if (owners.has(name) && owners.get(name) !== owner) throw new Error(`Hay dos tipos ${name}.`);
    owners.set(name, owner);
  };

  const simpleType = ({ context, node }) => {
    const [restriction] = named(node, 'restriction');
    const base = resolve(restriction.attributes.get('base'), context.scope);
    const values = named(restriction, 'enumeration').map((entry) => entry.attributes.get('value'));

    return { type: PRIMITIVES[base.name], ...(values.length > 0 ? { values } : {}) };
  };

  const typeOf = (qualified, context) => {
    const { key, name, namespace } = resolve(qualified, context.scope);

    if (namespace === XSD) {
      if (!PRIMITIVES[name]) throw new Error(`No conozco el tipo ${name}.`);
      return { type: PRIMITIVES[name] };
    }

    if (simple.has(key)) return simpleType(simple.get(key));
    if (!complex.has(key)) throw new Error(`Falta el tipo ${key}.`);

    addType(name, key, complex.get(key));

    return { reference: name };
  };

  const field = (node, context, inChoice) => {
    const reference = node.attributes.get('ref');
    const target = reference ? elements.get(resolve(reference, context.scope).key) : { context, node };
    const name = target.node.attributes.get('name');
    const form = node.attributes.get('form');
    const qualified = reference ? true : form ? form === 'qualified' : context.qualified;
    const maximum = node.attributes.get('maxOccurs') ?? '1';
    const [inline] = named(target.node, 'complexType');
    let type;

    if (inline) {
      // El tipo no tiene nombre: lleva el del elemento, salvo que ya haya otro que se llame igual (wsbfe).
      const own = complex.has(`{${target.context.namespace}}${name}`) ? `${name}Element` : name;

      addType(own, target.node, { context: target.context, node: inline });
      type = { reference: own };
    } else {
      type = typeOf(target.node.attributes.get('type'), target.context);
    }

    return {
      name,
      ...type,
      list: maximum === 'unbounded' || Number(maximum) > 1,
      namespace: qualified ? target.context.namespace : '',
      nillable: target.node.attributes.get('nillable') === 'true',
      optional: inChoice || node.attributes.get('minOccurs') === '0',
    };
  };

  const fieldsOf = (node, context, inChoice = false) =>
    node.children.flatMap((child) => {
      switch (child.name) {
        case 'annotation':
          return [];
        case 'element':
          return [field(child, context, inChoice)];
        case 'sequence':
          return fieldsOf(child, context, inChoice);
        // Va una de las opciones: ninguna es obligatoria por sí sola.
        case 'choice':
          return fieldsOf(child, context, true);
        case 'complexContent':
          return named(child, 'extension').flatMap((extension) => {
            const base = complex.get(resolve(extension.attributes.get('base'), context.scope).key);

            return [...fieldsOf(base.node, base.context), ...fieldsOf(extension, context)];
          });
        default:
          throw new Error(`No conozco ${child.name} adentro de un tipo.`);
      }
    });

  function addType(name, owner, { context, node }) {
    claim(name, owner);

    if (types[name]) return;

    types[name] = [];
    types[name].push(...fieldsOf(node, context));
  }

  const messages = new Map(
    named(root, 'message').map((message) => [message.attributes.get('name'), named(message, 'part')]),
  );

  /** El elemento de un mensaje y su tipo; `undefined` si el mensaje va vacío. */
  const message = (node) => {
    const [part, ...others] = messages.get(local(node.attributes.get('message'))) ?? [];

    if (!part) return undefined;
    if (others.length > 0) throw new Error('Un mensaje con más de una parte.');

    const { key, name, namespace } = resolve(part.attributes.get('element'), scopeOf(part, rootScope));
    const element = elements.get(key);

    if (!element) throw new Error(`Falta el elemento ${key}.`);

    const { reference } = field(element.node, { ...element.context }, false);

    return { element: name, namespace, type: reference };
  };

  // La versión de SOAP es el espacio de nombres de `<soap:binding>`; los de HTTP a secas no tienen.
  const bindings = named(root, 'binding').flatMap((binding) => {
    const [soap] = named(binding, 'binding');
    const version = soap && SOAP[scopeOf(soap, scopeOf(binding, rootScope))[soap.prefix]];

    return version ? [{ binding, version }] : [];
  });
  const chosen = bindings.find(({ version }) => version === '1.2') ?? bindings[0];
  const actions = new Map(
    named(chosen.binding, 'operation').map((operation) => [
      operation.attributes.get('name'),
      named(operation, 'operation')[0]?.attributes.get('soapAction') ?? '',
    ]),
  );
  const portType = named(root, 'portType').find(
    (candidate) => candidate.attributes.get('name') === local(chosen.binding.attributes.get('type')),
  );
  const operations = Object.fromEntries(
    named(portType, 'operation').map((operation) => [
      operation.attributes.get('name'),
      {
        action: actions.get(operation.attributes.get('name')),
        documentation: named(operation, 'documentation')[0]?.text.replace(/\s+/g, ' ').trim() || undefined,
        input: message(named(operation, 'input')[0]),
        output: message(named(operation, 'output')[0]),
      },
    ]),
  );

  return { operations, soapVersion: chosen.version, types };
}
