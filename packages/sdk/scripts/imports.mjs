/**
 * Un WSDL con lo que ARCA deja en otros archivos puesto adentro, para guardar uno solo y que el SDK lo lea. `download`
 * da el texto de una dirección.
 */
const SCHEMA = /(<(?:\w+:)?(?:import|include)\b[^>]*?)\s+schemaLocation="([^"]+)"/g;
const WSDL = /<(\w+:)?import\b[^>]*?\slocation="([^"]+)"[^>]*?(?:\/>|>\s*<\/\1import>)/g;
const ROOT = /<(\w+:)?definitions\b([^>]*)>/;
const NAMESPACE = /\sxmlns(?::\w+)?="[^"]*"/g;

const withoutHeader = (text) => text.replace(/^\uFEFF?\s*<\?xml[^>]*\?>\s*/, '');
const absolute = (location, from) => new URL(location.replaceAll('&amp;', '&'), from).href;

/** Los esquemas que se nombran desde `text`, y los que nombran ellos. */
async function schemasOf(text, url, download, seen) {
  const found = [];

  for (const [, , location] of text.matchAll(SCHEMA)) {
    const target = absolute(location, url);

    if (!seen.has(target)) {
      seen.add(target);

      const schema = withoutHeader(await download(target));

      found.push(schema.replaceAll(SCHEMA, '$1'), ...(await schemasOf(schema, target, download, seen)));
    }
  }

  return found;
}

/** El contenido de otro WSDL, y los prefijos que declara y el de afuera no tiene. */
function open(text, outer) {
  const root = text.match(ROOT);

  if (!root) throw new Error('Lo que importa el WSDL no es un WSDL.');

  const start = root.index + root[0].length;
  const own = root[2].match(NAMESPACE) ?? [];
  const missing = own.filter((declaration) => !outer.includes(declaration));

  // Un prefijo que quiere decir dos cosas: juntarlos cambiaría los tipos.
  const clash = missing.find((declaration) => outer.includes(declaration.slice(0, declaration.indexOf('=') + 1)));

  if (clash) throw new Error(`El WSDL y el que importa usan distinto${clash}.`);

  return { content: text.slice(start, text.lastIndexOf('</')), missing };
}

export async function withImports(text, url, download) {
  let result = text;

  for (const [element, , location] of text.matchAll(WSDL)) {
    const target = absolute(location, url);
    const imported = await withImports(await download(target), target, download);
    const { content, missing } = open(imported, result.match(ROOT)?.[2] ?? '');

    result = result.replace(element, () => content).replace(ROOT, (root) => `${root.slice(0, -1)}${missing.join('')}>`);
  }

  const schemas = await schemasOf(result, url, download, new Set());

  if (schemas.length === 0) return result;

  return result.replaceAll(SCHEMA, '$1').replace(/<\/(?:\w+:)?types>/, (end) => `${schemas.join('\n')}${end}`);
}
