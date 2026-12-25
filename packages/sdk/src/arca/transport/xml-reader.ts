/** Un elemento leído. Los nombres van sin prefijo: ARCA usa uno distinto en cada servicio. */
export interface XmlElement {
  /** Con el nombre entero, como `xsi:nil`. */
  readonly attributes: ReadonlyMap<string, string>;
  readonly children: readonly XmlElement[];
  readonly name: string;
  /** Lo que va antes de los dos puntos, o vacío. */
  readonly prefix: string;
  /** El texto propio, sin el de los hijos. */
  readonly text: string;
}

interface OpenElement {
  readonly attributes: ReadonlyMap<string, string>;
  readonly children: XmlElement[];
  readonly name: string;
  readonly qualifiedName: string;
  text: string;
}

/** Ninguna respuesta de ARCA pasa de unos 10 niveles. */
const MAX_DEPTH = 100;
const ENTITIES: Readonly<Record<string, string>> = { amp: '&', apos: "'", gt: '>', lt: '<', quot: '"' };
const NAME = '[\\p{L}_][\\p{L}\\p{N}_.\\-]*(?::[\\p{L}_][\\p{L}\\p{N}_.\\-]*)?';
const CLOSE_TAG = new RegExp(`</(${NAME})\\s*>`, 'uy');
const OPEN_NAME = new RegExp(`<(${NAME})`, 'uy');
const ATTRIBUTE = new RegExp(`\\s+(${NAME})\\s*=\\s*(?:"([^"<]*)"|'([^'<]*)')`, 'uy');
const OPEN_END = /\s*(\/?)>/y;

/** @internal Exportada para los tests. Quien llama la convierte en `RESPUESTA_ILEGIBLE`. */
export class XmlSyntaxError extends Error {
  public override readonly name = 'XmlSyntaxError';
}

function decodeReference(reference: string): string {
  const named = Object.hasOwn(ENTITIES, reference) ? ENTITIES[reference] : undefined;

  if (named !== undefined) {
    return named;
  }

  const [, hexadecimal, decimal] = /^#(?:x([\da-f]{1,6})|(\d{1,7}))$/i.exec(reference) ?? [];
  const code = hexadecimal ? Number.parseInt(hexadecimal, 16) : Number(decimal ?? Number.NaN);
  const surrogate = code >= 0xd800 && code <= 0xdfff;

  if (!(code > 0 && code <= 0x10ffff) || surrogate) {
    throw new XmlSyntaxError('Tiene una entidad que no es de XML.');
  }

  return String.fromCodePoint(code);
}

function decode(raw: string): string {
  const text = raw.replace(/\r\n?/g, '\n');

  // Un `&` suelto también entra: sin `;` cerca, la referencia queda vacía y se rechaza.
  return text.includes('&')
    ? text.replace(/&(?:([^&;\s]{1,10});)?/g, (_match, reference: string | undefined) =>
        decodeReference(reference ?? ''),
      )
    : text;
}

/**
 * Lee la respuesta entera o falla: un XML cortado no devuelve la parte que llegó. Es propio porque alcanza con esto y
 * evita una dependencia. No conoce `DOCTYPE`: sin él no hay entidades propias ni externas, así que no abre archivos,
 * no pide nada por la red ni se expande. Los caracteres de control se aceptan: rechazar por uno la respuesta de una
 * emisión dejaría en duda un comprobante que ARCA sí autorizó.
 *
 * Avanza siempre para adelante y con una pila propia: ni un XML enorme ni uno muy anidado lo cuelgan.
 */
export function parseXml(source: string): XmlElement {
  const open: OpenElement[] = [];
  let position = source.startsWith('\uFEFF') ? 1 : 0;
  let root: XmlElement | undefined;

  const match = (pattern: RegExp): RegExpExecArray | null => {
    pattern.lastIndex = position;
    const found = pattern.exec(source);

    if (found) {
      position = pattern.lastIndex;
    }

    return found;
  };

  const takeUntil = (start: string, end: string): string => {
    const from = position + start.length;
    const to = source.indexOf(end, from);

    if (to < 0) {
      throw new XmlSyntaxError('Está cortado.');
    }

    position = to + end.length;

    return source.slice(from, to);
  };

  const addText = (text: string): void => {
    const current = open.at(-1);

    if (current) {
      current.text += text;
    } else if (text.trim() !== '') {
      throw new XmlSyntaxError('Tiene texto fuera del elemento principal.');
    }
  };

  const close = ({ attributes, children, name, qualifiedName, text }: OpenElement): void => {
    const parent = open.at(-1);
    const prefix = qualifiedName.slice(0, Math.max(0, qualifiedName.indexOf(':')));
    const element: XmlElement = { attributes, children, name, prefix, text };

    if (parent) {
      parent.children.push(element);
    } else {
      root = element;
    }
  };

  const readOpenTag = (): void => {
    const qualifiedName = match(OPEN_NAME)?.[1];

    if (qualifiedName === undefined || (root && open.length === 0)) {
      throw new XmlSyntaxError('Tiene una etiqueta que no va ahí.');
    }

    const attributes = new Map<string, string>();

    for (let found = match(ATTRIBUTE); found; found = match(ATTRIBUTE)) {
      const [, key = '', double, single] = found;

      if (attributes.has(key)) {
        throw new XmlSyntaxError('Tiene un atributo repetido.');
      }

      attributes.set(key, decode(double ?? single ?? ''));
    }

    const end = match(OPEN_END);

    if (!end) {
      throw new XmlSyntaxError('Tiene una etiqueta mal formada o cortada.');
    }

    const name = qualifiedName.slice(qualifiedName.indexOf(':') + 1);
    const element: OpenElement = { attributes, children: [], name, qualifiedName, text: '' };

    if (end[1] === '/') {
      close(element);
    } else if (open.length >= MAX_DEPTH) {
      throw new XmlSyntaxError('Tiene demasiados niveles.');
    } else {
      open.push(element);
    }
  };

  const readCloseTag = (): void => {
    const qualifiedName = match(CLOSE_TAG)?.[1];
    const element = open.pop();

    if (!element || element.qualifiedName !== qualifiedName) {
      throw new XmlSyntaxError('Cierra una etiqueta que no abrió.');
    }

    close(element);
  };

  while (position < source.length) {
    if (source[position] !== '<') {
      const next = source.indexOf('<', position);
      const end = next < 0 ? source.length : next;

      addText(decode(source.slice(position, end)));
      position = end;
    } else if (source.startsWith('<![CDATA[', position)) {
      if (open.length === 0) {
        throw new XmlSyntaxError('Tiene texto fuera del elemento principal.');
      }

      addText(takeUntil('<![CDATA[', ']]>').replace(/\r\n?/g, '\n'));
    } else if (source.startsWith('<!--', position)) {
      takeUntil('<!--', '-->');
    } else if (source.startsWith('<?', position)) {
      takeUntil('<?', '?>');
    } else if (source.startsWith('<!', position)) {
      throw new XmlSyntaxError('Tiene un DOCTYPE, que ARCA no manda.');
    } else if (source.startsWith('</', position)) {
      readCloseTag();
    } else {
      readOpenTag();
    }
  }

  if (!root || open.length > 0) {
    throw new XmlSyntaxError(root ? 'Está cortado.' : 'Está vacío o cortado.');
  }

  return root;
}
