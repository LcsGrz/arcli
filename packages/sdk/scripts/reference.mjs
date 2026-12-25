/** Arma la referencia de `docs/` a partir del código: las ayudas de ARCLI por un lado y los servicios de ARCA por otro. */
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const NOTE = '<!-- Generado por `bun run --filter @arcli/sdk referencia`. No se edita a mano. -->';
const root = fileURLToPath(new URL('..', import.meta.url));
const code = (text) => `\`\`\`ts\n${text}\n\`\`\``;
const cell = (text) => text.replaceAll('|', '\\|').replace(/\s+/g, ' ').trim();

function open(entries) {
  const { config } = ts.readConfigFile(`${root}tsconfig.json`, ts.sys.readFile);
  const { options } = ts.parseJsonConfigFileContent(config, ts.sys, root);
  const paths = entries.map((path) => `${root}src/${path}`);
  const program = ts.createProgram(paths, options);
  const checker = program.getTypeChecker();
  const exportsOf = (path) =>
    checker
      .getExportsOfModule(checker.getSymbolAtLocation(program.getSourceFile(`${root}src/${path}`)))
      .map((symbol) => (symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol));

  return { checker, exportsOf };
}

/** El comentario, en un renglón por párrafo. Los `{@link}` y las marcas de `@internal` no van. */
const commentOf = (checker, symbol) =>
  ts
    .displayPartsToString(symbol.getDocumentationComment(checker))
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.replace(/\s+/g, ' ').trim())
    .join('\n\n');

/** Una declaración sin lo de adentro: `function calcularImportes(…): Importes`. */
function headOf(node) {
  const text = node.getText();
  const end = node.body ? node.body.getStart() - node.getStart() : text.length;

  return text
    .slice(0, end)
    .trim()
    .replace(/;$/, '')
    .replace(/^export /, '')
    .replace(/^(public |readonly |async )+/, '');
}

const hidden = (node) =>
  ts.isPrivateIdentifier(node.name ?? node) ||
  (ts.getCombinedModifierFlags(node) & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)) !== 0;

function classText(node) {
  const heritage = node.heritageClauses?.map((clause) => ` ${clause.getText()}`).join('') ?? '';
  const members = node.members
    .filter((member) => !hidden(member))
    .map((member) => {
      // `private` en un parámetro del constructor es de adentro.
      const head = headOf(member).replace(/^(constructor\()(?:private |readonly )+/, '$1');
      const [comment] = ts.getJSDocCommentsAndTags(member).filter(ts.isJSDoc);

      return `  ${comment ? `${comment.getText()}\n  ` : ''}${head};`;
    });

  return `class ${node.name.text}${heritage} {\n${members.join('\n')}\n}`;
}

function declared(checker, symbol) {
  const nodes = symbol.declarations ?? [];
  // Con sobrecargas, la que tiene cuerpo no se puede llamar.
  const overloads = nodes.filter((node) => ts.isFunctionDeclaration(node) && !node.body);

  return (overloads.length > 0 ? overloads : nodes)
    .map((node) =>
      ts.isClassDeclaration(node)
        ? classText(node)
        : ts.isVariableDeclaration(node)
          ? `const ${node.name.getText()}: ${checker.typeToString(checker.getTypeOfSymbol(symbol))}`
          : headOf(node),
    )
    .join('\n');
}

const isType = (symbol) => (symbol.flags & (ts.SymbolFlags.Interface | ts.SymbolFlags.TypeAlias)) !== 0;
const GENERATED = /\/arca\/services\/(?:index|[^/]+\/types)\.ts$/;

/** Los tipos que se nombran en esas declaraciones y los que nombran ellos, aunque no se exporten: sin ellos no se entienden. */
function typesIn(checker, symbols) {
  const found = new Set(symbols.filter(isType));

  const look = (node) => {
    if (ts.isBlock(node) || (node.parent && ts.isClassElement(node) && hidden(node))) return;

    if (ts.isTypeReferenceNode(node) || ts.isExpressionWithTypeArguments(node)) {
      let symbol = checker.getSymbolAtLocation(node.typeName ?? node.expression);

      if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);

      const path = symbol?.declarations?.[0].getSourceFile().fileName ?? '';

      if (symbol && isType(symbol) && path.startsWith(`${root}src/`) && !GENERATED.test(path) && !found.has(symbol)) {
        found.add(symbol);
        symbol.declarations.forEach(look);
      }
    }

    ts.forEachChild(node, look);
  };

  symbols.flatMap(({ declarations = [] }) => declarations).forEach(look);

  return [...found].toSorted(byName);
}

const byName = (left, right) => (left.name < right.name ? -1 : 1);

function entry(checker, title, symbol) {
  const comment = commentOf(checker, symbol);

  if (!comment && !isType(symbol)) throw new Error(`A ${title} le falta un comentario que diga qué hace.`);

  return [`### \`${title}\``, comment, code(declared(checker, symbol))].filter(Boolean).join('\n\n');
}

/** Lo que se usa desde `arca`: cada grupo (`arca.facturas`) con sus métodos. */
function clientSections(checker, client) {
  const properties = checker.getDeclaredTypeOfSymbol(client).getProperties();

  return properties
    .filter(({ name }) => name !== 'servicios')
    .map((group) => {
      const type = checker.getTypeOfSymbol(group);
      const comment = commentOf(checker, group);

      if (!comment) throw new Error(`A arca.${group.name} le falta un comentario que diga qué es.`);

      if (type.getCallSignatures().length > 0)
        return `## \`arca.${group.name}\`\n\n${comment}\n\n${code(declared(checker, group))}`;

      const members = type.getProperties().toSorted(byName);
      const methods = members.filter((member) => commentOf(checker, member));
      // Las tablas se llaman todas igual: el nombre ya dice cuál es.
      const plain = members.filter((member) => !methods.includes(member));

      return [
        `## \`arca.${group.name}\``,
        comment,
        ...(plain.length > 0 ? [code(plain.map((member) => declared(checker, member)).join('\n'))] : []),
        ...methods.map((member) => entry(checker, `arca.${group.name}.${member.name}`, member)),
      ].join('\n\n');
    });
}

function helpers({ checker, exportsOf }) {
  const symbols = exportsOf('index.ts').toSorted(byName);
  const testing = exportsOf('testing/index.ts').toSorted(byName);
  const values = (list) =>
    list.filter((symbol) => !isType(symbol)).map((symbol) => entry(checker, symbol.name, symbol));
  const types = typesIn(checker, [...symbols, ...testing]);

  return [
    NOTE,
    '# Referencia de las ayudas de ARCLI',
    'Todo lo de esta página es de ARCLI, armado sobre los servicios de ARCA. Lo que hace ARCA, con sus nombres, está en la [referencia de los servicios](arca.md). Los ejemplos están en el [README](../README.md).',
    ...clientSections(
      checker,
      symbols.find(({ name }) => name === 'Arca'),
    ),
    '## Funciones de `@arcli/sdk`',
    ...values(symbols),
    '## Funciones de `@arcli/sdk/pruebas`',
    ...values(testing),
    '## Tipos',
    ...types.map((symbol) => entry(checker, symbol.name, symbol)),
    '',
  ].join('\n\n');
}

/** Lo probado de cada servicio, de la tabla del README: así un servicio no puede faltar ahí. */
function testedOf(readme, service) {
  const row = readme.split('\n').find((line) => line.startsWith('|') && line.split('|')[1].includes(`\`${service}\``));

  if (!row) throw new Error(`Falta ${service} en la tabla de servicios del README.`);

  const tested = row.split('|')[3].trim();

  return `${tested[0].toLowerCase()}${tested.slice(1)}`;
}

function fieldsOf({ credential, input }, types) {
  if (!input) return '';

  const own = credential ? [credential.container ?? [credential.cuit, credential.sign, credential.token]].flat() : [];

  return types[input.type]
    .filter(({ name }) => !own.includes(name))
    .map(({ list, name, optional }) => `\`${name}${list ? '[]' : ''}${optional ? '?' : ''}\``)
    .join(', ');
}

function services({ checker, exportsOf }, { catalog, definitions, readme }) {
  const symbols = exportsOf('arca/index.ts').toSorted(byName);
  const generated = new Set(['ArcaServices', 'DEFINITIONS']);
  const own = symbols.filter(({ flags, name }) => !(flags & ts.SymbolFlags.Module) && !generated.has(name));
  const sections = Object.entries(definitions)
    .toSorted(([left], [right]) => (left < right ? -1 : 1))
    .map(([name, { operations, types }]) => {
      const rows = Object.entries(operations).map(
        ([operation, definition]) =>
          `| \`${operation}\` | ${definition.kind === 'write' ? '**Escribe**' : 'Consulta'}${definition.onlyIn ? `, solo en ${definition.onlyIn}` : ''} | ${cell(fieldsOf(definition, types))} |`,
      );

      return [
        `## \`${name}\``,
        `${catalog[name].title}. Probado contra ARCA testing: ${testedOf(readme, name)}.`,
        ['| Operación | Qué hace | Recibe |', '|---|---|---|', ...rows].join('\n'),
        ...Object.entries(catalog[name].notes ?? {}).map(([operation, note]) => `**\`${operation}\`.** ${note}`),
      ].join('\n\n');
    });

  return [
    NOTE,
    '# Referencia de los servicios de ARCA',
    'Las operaciones de esta página son las de ARCA, con sus nombres y sin nada agregado. Se usan desde `arca.servicios` o con `createServices`. Lo que agrega ARCLI está en la [referencia de las ayudas](ayudas.md).',
    '**Escribe** es que emite, informa, acepta o anula algo en ARCA: no se puede cancelar, no se reintenta solo y no está con `soloLectura`. En "Recibe" va lo que se pasa, sin la credencial, que la agrega el SDK; `[]` es una lista y `?`, que es opcional. El detalle de cada campo está en los tipos, y lo muestra el editor.',
    ...sections,
    '## Funciones y clases de `@arcli/sdk/arca`',
    ...own.filter((symbol) => !isType(symbol)).map((symbol) => entry(checker, symbol.name, symbol)),
    '## Tipos',
    ...typesIn(checker, own).map((symbol) => entry(checker, symbol.name, symbol)),
    '',
  ].join('\n\n');
}

/** Los archivos de `docs/`, por su nombre. */
export function reference(data) {
  const project = open(['index.ts', 'arca/index.ts', 'testing/index.ts']);

  return { 'arca.md': services(project, data), 'ayudas.md': helpers(project) };
}
