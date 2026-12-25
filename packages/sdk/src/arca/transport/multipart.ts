import type { XmlElement } from './xml-reader.js';

interface Part {
  readonly body: Buffer;
  readonly contentType: string;
}

export interface Multipart {
  /** Las demás partes, por su `Content-ID` sin los `<>`. */
  readonly attachments: ReadonlyMap<string, Buffer>;
  readonly root: Part;
}

const header = (headers: string, name: string): string =>
  new RegExp(`^${name}:[ \\t]*(.*)$`, 'im').exec(headers)?.[1]?.trim() ?? '';
const parameter = (contentType: string, name: string): string | undefined =>
  new RegExp(`;\\s*${name}=(?:"([^"]*)"|([^;\\s]*))`, 'i').exec(contentType)?.slice(1).find(Boolean);
const bare = (id: string): string => id.replace(/^<|>$/g, '');

/**
 * Las partes de una respuesta MTOM: el XML y, aparte, cada adjunto. La usa veconsumerws, también cuando no hay
 * adjuntos. Da `undefined` si no es una o si está cortada: sin el cierre, falta algo.
 */
export function splitMultipart(body: Buffer, contentType: string): Multipart | undefined {
  const boundary = parameter(contentType, 'boundary');

  if (!/^multipart\/related\b/i.test(contentType) || !boundary) {
    return undefined;
  }

  const delimiter = Buffer.from(`\r\n--${boundary}`);
  // El primero puede no tener un salto de línea adelante.
  const content = Buffer.concat([Buffer.from('\r\n'), body]);
  const parts: { readonly id: string; readonly part: Part }[] = [];
  let start = content.indexOf(delimiter);

  while (start >= 0) {
    const from = start + delimiter.length;

    if (content.toString('latin1', from, from + 2) === '--') {
      const rootId = parameter(contentType, 'start');
      const root = parts.find(({ id }) => rootId !== undefined && id === bare(rootId)) ?? parts[0];

      return (
        root && {
          attachments: new Map(parts.filter((entry) => entry !== root).map(({ id, part }) => [id, part.body])),
          root: root.part,
        }
      );
    }

    const end = content.indexOf(delimiter, from);
    const headersEnd = content.indexOf('\r\n\r\n', from);

    if (end >= 0 && headersEnd >= 0 && headersEnd < end) {
      const headers = content.toString('latin1', from, headersEnd);

      parts.push({
        id: bare(header(headers, 'Content-ID')),
        part: { body: content.subarray(headersEnd + 4, end), contentType: header(headers, 'Content-Type') },
      });
    }

    start = end;
  }

  return undefined;
}

/** Pone cada adjunto, en base64, donde el XML tiene su `<xop:Include href="cid:…"/>`. */
export function inlineAttachments(element: XmlElement, attachments: ReadonlyMap<string, Buffer>): XmlElement {
  const [only] = element.children;
  const reference = only?.name === 'Include' ? only.attributes.get('href') : undefined;

  if (reference?.startsWith('cid:')) {
    const id = reference.slice(4);
    const content = attachments.get(id) ?? attachments.get(decodeURIComponent(id));

    return content ? { ...element, children: [], text: content.toString('base64') } : element;
  }

  return { ...element, children: element.children.map((child) => inlineAttachments(child, attachments)) };
}
