/** Compara los WSDL que ARCA publica ahora con los guardados. */

/** Lo que cambia un pedido o una respuesta. `documentation` no: ARCA la retoca sin cambiar nada. */
const operationParts = ({ action, input, output }) => ({ action, input, output });
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

function describeField({ list, namespace, nillable, optional, reference, type, values }) {
  const notes = [optional && 'opcional', nillable && 'admite nulo', values && `valores ${values.join(', ')}`];

  return [`${reference ?? type}${list ? '[]' : ''}`, ...notes, namespace && `en ${namespace}`]
    .filter(Boolean)
    .join(', ');
}

function compareFields(type, before, after) {
  const find = (fields, name) => fields.find((field) => field.name === name);
  const changes = [
    ...before.filter(({ name }) => !find(after, name)).map(({ name }) => `Ya no está el campo ${type}.${name}.`),
    ...after
      .filter(({ name }) => !find(before, name))
      .map((field) => `Campo nuevo: ${type}.${field.name} (${describeField(field)}).`),
    ...after.flatMap((field) => {
      const old = find(before, field.name);

      return old && !same(old, field)
        ? [`Cambió el campo ${type}.${field.name}: era ${describeField(old)}; ahora es ${describeField(field)}.`]
        : [];
    }),
  ];

  // El orden importa: los campos se mandan en el del WSDL.
  return changes.length > 0 || same(before, after) ? changes : [`Cambió el orden de los campos de ${type}.`];
}

/** Qué cambió entre dos WSDL leídos con `readWsdl`, en frases. Vacío si nada de lo que usa el SDK. */
export function compareWsdl(before, after) {
  const added = (kind) => Object.keys(after[kind]).filter((name) => !Object.hasOwn(before[kind], name));
  const removed = (kind) => Object.keys(before[kind]).filter((name) => !Object.hasOwn(after[kind], name));
  const both = (kind) => Object.keys(before[kind]).filter((name) => Object.hasOwn(after[kind], name));

  return [
    ...(before.address === after.address ? [] : [`Cambió la dirección: ${before.address} → ${after.address}.`]),
    ...(before.soapVersion === after.soapVersion ? [] : [`Pasó de SOAP ${before.soapVersion} a ${after.soapVersion}.`]),
    ...removed('operations').map((name) => `Ya no está la operación ${name}.`),
    ...added('operations').map((name) => `Operación nueva: ${name}.`),
    ...both('operations')
      .filter((name) => !same(operationParts(before.operations[name]), operationParts(after.operations[name])))
      .map((name) => `Cambió el pedido o la respuesta de ${name}.`),
    ...removed('types').map((name) => `Ya no está el tipo ${name}.`),
    ...added('types').map((name) => `Tipo nuevo: ${name}.`),
    ...both('types').flatMap((name) => compareFields(name, before.types[name], after.types[name])),
  ];
}

/** Un WSDL sin sus tipos (`brokenTypes`): se comparan los nombres de sus operaciones. */
function compareNames(before, after) {
  const names = (root) =>
    root.children
      .filter(({ name }) => name === 'portType')
      .flatMap(({ children }) => children.filter(({ name }) => name === 'operation'))
      .map(({ attributes }) => attributes.get('name'));
  const [old, current] = [names(before), names(after)];

  return [
    ...old.filter((name) => !current.includes(name)).map((name) => `Ya no está la operación ${name}.`),
    ...current.filter((name) => !old.includes(name)).map((name) => `Operación nueva: ${name}.`),
  ];
}

/**
 * El resultado de un servicio en un entorno: `cambios`, o `sinRespuesta` si lo que llegó no es un WSDL. Una página de
 * error o un archivo cortado no son un cambio.
 */
export function check({ broken, parseXml, published, readWsdl, saved }) {
  let root;

  try {
    root = parseXml(published);
  } catch {
    return { sinRespuesta: 'lo que contestó no se puede leer' };
  }

  if (root.name !== 'definitions') return { sinRespuesta: 'lo que contestó no es un WSDL' };

  let current;

  try {
    current = readWsdl(root);
  } catch (error) {
    return broken
      ? { cambios: compareNames(parseXml(saved), root) }
      : { cambios: [`El WSDL cambió y el SDK no lo sabe leer: ${error.message}`] };
  }

  return broken
    ? { cambios: ['El WSDL ahora trae los tipos: sacale `brokenTypes` en scripts/services.mjs.'] }
    : { cambios: compareWsdl(readWsdl(parseXml(saved)), current) };
}
