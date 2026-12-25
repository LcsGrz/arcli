import { ArcaError } from './errors.js';

/** Un elemento para mandar. El orden de `children` es el del pedido: los WSDL de ARCA lo exigen. */
export interface XmlNode {
  readonly attributes?: Readonly<Record<string, string>>;
  readonly children?: readonly XmlNode[];
  readonly name: string;
  readonly text?: string;
}

const NAME = /^[A-Za-z_][\w.-]*(?::[A-Za-z_][\w.-]*)?$/;
/** Lo que XML 1.0 no admite ni escapado. */
// eslint-disable-next-line no-control-regex -- los caracteres de control son lo que se busca
const FORBIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/;

const ESCAPES: Readonly<Record<string, string>> = {
  '\t': '&#9;',
  '\n': '&#10;',
  '\r': '&#13;',
  '"': '&quot;',
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
};

function invalid(message: string): ArcaError {
  return new ArcaError('ENTRADA_INVALIDA', message, { enviado: false });
}

function assertName(name: string): void {
  if (!NAME.test(name)) {
    throw invalid(`"${name}" no sirve como nombre de un campo XML.`);
  }
}

function assertText(value: string, name: string): void {
  if (FORBIDDEN.test(value) || !value.isWellFormed()) {
    throw invalid(`${name} tiene un carácter que no se puede mandar a ARCA.`);
  }
}

function escape(value: string, characters: RegExp): string {
  return value.replace(characters, (character) => ESCAPES[character] ?? character);
}

export function writeXml({ attributes = {}, children = [], name, text = '' }: XmlNode): string {
  assertName(name);
  assertText(text, name);

  const written = Object.entries(attributes).map(([key, value]) => {
    assertName(key);
    assertText(value, `${name}, ${key}`);

    return ` ${key}="${escape(value, /[&<>"\t\n\r]/g)}"`;
  });
  // El \r se escapa también en el texto: suelto, quien lo lee lo cambia por \n.
  const content = escape(text, /[&<>\r]/g) + children.map((child) => writeXml(child)).join('');

  return `<${name}${written.join('')}>${content}</${name}>`;
}
