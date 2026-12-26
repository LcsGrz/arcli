/** Arma `types.ts` y `definition.ts` de cada servicio, y el índice, a partir de los WSDL guardados. */
import { READS, SERVICES } from './services.mjs';

const HEADER = '// Generado por `bun run --filter @arcli/sdk generar` a partir del WSDL de ARCA. No se edita a mano.\n';
const ENVIRONMENTS = ['testing', 'produccion'];
/** El tipo de lo que no lleva ningún campo. */
const EMPTY = 'Readonly<Record<string, never>>';
const quote = (text) => `'${text.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;
const property = (name) => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : quote(name));

/** Los dos entornos en uno. Lo que está en uno solo queda marcado, y un campo así es opcional. */
function merge(testing, produccion) {
  const only = (inTesting, inProduction) =>
    inTesting && inProduction ? undefined : inTesting ? 'testing' : 'produccion';
  const types = {};

  for (const name of new Set([...Object.keys(produccion.types), ...Object.keys(testing.types)])) {
    const [first = [], second = []] = [testing.types[name], produccion.types[name]];

    if (!testing.types[name] || !produccion.types[name]) {
      types[name] = testing.types[name] ?? produccion.types[name];
      continue;
    }

    // El orden es el del pedido: se respeta el del entorno que tiene más campos.
    const [longer, shorter] = first.length >= second.length ? [first, second] : [second, first];
    const common = longer.filter((field) => shorter.some((other) => other.name === field.name));

    if (JSON.stringify(common) !== JSON.stringify(shorter)) {
      throw new Error(`${name} es distinto en testing y en producción: no se pueden juntar.`);
    }

    types[name] = longer.map((field) =>
      shorter.some((other) => other.name === field.name)
        ? field
        : { ...field, onlyIn: longer === first ? 'testing' : 'produccion', optional: true },
    );
  }

  const operations = {};

  for (const name of new Set([...Object.keys(testing.operations), ...Object.keys(produccion.operations)])) {
    const [first, second] = [testing.operations[name], produccion.operations[name]];

    if (first && second && JSON.stringify(first) !== JSON.stringify(second)) {
      throw new Error(`${name} es distinta en testing y en producción: no se pueden juntar.`);
    }

    operations[name] = { ...(second ?? first), onlyIn: only(first, second) };
  }

  if (testing.soapVersion !== produccion.soapVersion) throw new Error('Cada entorno usa otra versión de SOAP.');

  return { operations, soapVersion: produccion.soapVersion, types };
}

function fieldType({ reference, type, values }) {
  if (reference) return reference;
  if (values) return values.map((value) => (type === 'string' ? quote(value) : value)).join(' | ');

  return type === 'integer' || type === 'decimal' ? 'number' : type;
}

function writeTypes(service, { operations, types }, credentials) {
  const used = [];
  const interfaces = Object.entries(types)
    .toSorted(([left], [right]) => (left < right ? -1 : 1))
    .map(([name, fields]) => {
      const lines = fields.map((field) => {
        const type = fieldType(field);
        const list = field.list ? `readonly ${/ \| /.test(type) ? `(${type})` : type}[]` : type;
        const note = field.onlyIn ? `  /** Solo en ${field.onlyIn}. */\n` : '';

        return `${note}  readonly ${property(field.name)}${field.optional ? '?' : ''}: ${list}${field.nillable && !field.optional ? ' | null' : ''};`;
      });

      return lines.length > 0
        ? `export interface ${name} {\n${lines.join('\n')}\n}`
        : `export type ${name} = ${EMPTY};`;
    });
  const methods = Object.entries(operations).map(([name, { documentation, input, onlyIn, output }]) => {
    const credential = credentials[name];
    const kind = SERVICES[service].writes?.includes(name) ? 'Write' : 'Query';
    let request = input ? input.type : EMPTY;

    if (credential) {
      const { container, ...names } = credential;
      const fields = types[input.type];
      const own = Object.values(names).toSorted().map(quote).join(' | ');
      const inside = fields.find((field) => field.name === container)?.reference;
      const others = fields.length - (container ? 1 : Object.keys(names).length);
      // Sin otros campos, un `Omit` queda en `{}`, que acepta cualquier cosa.
      const rest = others > 0 && `Omit<${input.type}, ${container ? quote(container) : own}>`;
      const data =
        inside &&
        types[inside].length > Object.keys(names).length &&
        `{ readonly ${container}: Omit<${inside}, ${own}> }`;

      request = [rest, data].filter(Boolean).join(' & ') || EMPTY;
    }

    used.push(kind);

    const own = SERVICES[service].notes?.[name];
    const notes = [documentation, own, onlyIn && `Solo en ${onlyIn}.`]
      .filter(Boolean)
      .join(' ')
      .replaceAll('*/', '* /');

    return `${notes ? `  /** ${notes} */\n` : ''}  readonly ${name}: ${kind}<${request}, ${output.type}>;`;
  });
  const imports = [...new Set(used)].toSorted().join(', ');

  return `${HEADER}import type { ${imports} } from '../operation.js';\n\n${interfaces.join('\n\n')}\n\n/** ${SERVICES[service].title}. */\nexport interface ${interfaceName(service)} {\n${methods.join('\n')}\n}\n`;
}

/** `sire-ws` no puede ser el nombre de una constante. */
const identifier = (service) => service.replaceAll('-', '_');
const interfaceName = (service) => `Service_${identifier(service)}`;

function writeDefinition(service, merged, toDefinition) {
  const { url, writes = [] } = SERVICES[service];
  const definition = toDefinition(merged, {
    kindOf: (name) => (writes.includes(name) ? 'write' : 'query'),
    name: service,
    url,
  });

  return `${HEADER}import type { ServiceDefinition } from '../operation.js';\n\nexport const ${identifier(service)}: ServiceDefinition = ${JSON.stringify(definition)};\n`;
}

function assertKnown(service, operations) {
  const { notes = {}, reads = [], writes = [] } = SERVICES[service];
  const names = Object.keys(operations);
  const missing = [...reads, ...writes].filter((name) => !names.includes(name));
  const unknown = names.filter((name) =>
    writes.includes(name) ? reads.includes(name) : !reads.includes(name) && !READS.test(name),
  );

  if (missing.length > 0) throw new Error(`${service} ya no tiene ${missing.join(', ')}.`);

  const stale = Object.keys(notes).filter((name) => !names.includes(name));

  if (stale.length > 0) throw new Error(`${service} tiene notas de ${stale.join(', ')}, que no existe.`);

  if (unknown.length > 0) {
    throw new Error(`¿${unknown.join(', ')} de ${service} consulta o escribe? Clasificala en scripts/services.mjs.`);
  }
}

/**
 * Los archivos generados, por su ruta desde `src/arca/services`. `read` da el texto de un WSDL. Lo demás es del SDK: se
 * recibe porque el comando lo toma compilado y los tests, del fuente.
 */
export function generate({ findCredential, parseXml, read, readWsdl, toDefinition }) {
  const files = {};
  const names = Object.keys(SERVICES).toSorted();

  for (const service of names) {
    const { brokenTypes, publishedIn, withoutCuit } = SERVICES[service];
    const [testing, produccion] = ENVIRONMENTS.map((entry) => {
      const environment = publishedIn ?? entry;
      const root = parseXml(read(`${service}/wsdl/${environment}.wsdl`));

      return brokenTypes === environment ? { broken: true, root } : readWsdl(root);
    });

    if (testing.broken) assertSameOperations(service, testing.root, produccion);

    const merged = merge(testing.broken ? produccion : testing, produccion);
    const credentials = Object.fromEntries(
      Object.entries(merged.operations).map(([name, { input }]) => [name, findCredential(input, merged.types)]),
    );
    const open = Object.keys(credentials).filter(
      (name) =>
        (withoutCuit ? !credentials[name] : !credentials[name]?.cuit) && !/dummy$|^(loginCms|GetVersion)$/i.test(name),
    );

    if (open.length > 0) throw new Error(`No encuentro la credencial de ${open.join(', ')} de ${service}.`);

    assertKnown(service, merged.operations);
    files[`${service}/types.ts`] = writeTypes(service, merged, credentials);
    files[`${service}/definition.ts`] = writeDefinition(service, merged, toDefinition);
  }

  files['index.ts'] = [
    `${HEADER}/* eslint-disable simple-import-sort/exports, simple-import-sort/imports -- los ordena el generador */`,
    ...names.map((name) => `import { ${identifier(name)} } from './${name}/definition.js';`),
    ...names.map((name) => `import type { ${interfaceName(name)} } from './${name}/types.js';`),
    '',
    ...names.map((name) => `export type * as ${identifier(name)} from './${name}/types.js';`),
    '',
    '/** Los servicios de ARCA, con sus nombres. */',
    'export interface ArcaServices {',
    ...names.flatMap((name) => [
      `  /** ${SERVICES[name].title}. */`,
      `  readonly ${property(name)}: ${interfaceName(name)};`,
    ]),
    '}',
    '',
    `export const DEFINITIONS = { ${names.map((name) => (identifier(name) === name ? name : `${quote(name)}: ${identifier(name)}`)).join(', ')} } as const;`,
    '',
  ].join('\n');

  return files;
}

/** Sin los tipos se controla igual que tenga las mismas operaciones. */
function assertSameOperations(service, root, { operations }) {
  const listed = root.children
    .filter(({ name }) => name === 'portType')
    .flatMap(({ children }) => children.filter(({ name }) => name === 'operation'))
    .map(({ attributes }) => attributes.get('name'));

  if (listed.toSorted().join() !== Object.keys(operations).toSorted().join()) {
    throw new Error(`${service} no tiene las mismas operaciones en testing y en producción.`);
  }
}
