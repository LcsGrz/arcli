/** Lo mínimo de DER para firmar el pedido de WSAA, leer un certificado y armar el pedido de uno. */
export const DER = {
  bitString: 0x03,
  context0: 0xa0,
  integer: 0x02,
  null: 0x05,
  objectId: 0x06,
  octetString: 0x04,
  printableString: 0x13,
  sequence: 0x30,
  set: 0x31,
  utcTime: 0x17,
  utf8String: 0x0c,
} as const;

function encodeLength(length: number): Buffer {
  if (length < 0x80) {
    return Buffer.from([length]);
  }

  const hexadecimal = length.toString(16);
  const bytes = Buffer.from(hexadecimal.padStart(hexadecimal.length + (hexadecimal.length % 2), '0'), 'hex');

  return Buffer.concat([Buffer.from([0x80 | bytes.length]), bytes]);
}

export function der(tag: number, ...contents: readonly Buffer[]): Buffer {
  const content = Buffer.concat(contents);

  return Buffer.concat([Buffer.from([tag]), encodeLength(content.length), content]);
}

/** Un `SET OF` de DER va con sus elementos ordenados por sus bytes. */
export function derSet(tag: number, elements: readonly Buffer[]): Buffer {
  return der(tag, ...elements.toSorted((left, right) => left.compare(right)));
}

export function objectId(dotted: string): Buffer {
  const [first = 0, second = 0, ...rest] = dotted.split('.').map(Number);
  const bytes = [first * 40 + second, ...rest].flatMap((part) => {
    const groups = [part & 0x7f];

    for (let left = Math.floor(part / 128); left > 0; left = Math.floor(left / 128)) {
      groups.unshift((left & 0x7f) | 0x80);
    }

    return groups;
  });

  return der(DER.objectId, Buffer.from(bytes));
}

export interface DerElement {
  readonly content: Buffer;
  /** El elemento entero, con su encabezado. */
  readonly raw: Buffer;
  readonly tag: number;
}

/** Los elementos que hay en `bytes`, uno al lado del otro. */
export function readDer(bytes: Buffer): readonly DerElement[] {
  const elements: DerElement[] = [];
  let position = 0;

  while (position < bytes.length) {
    const tag = bytes.readUInt8(position);
    const first = bytes.readUInt8(position + 1);
    const lengthBytes = first < 0x80 ? 0 : first & 0x7f;
    const start = position + 2 + lengthBytes;
    const length = lengthBytes === 0 ? first : bytes.readUIntBE(position + 2, lengthBytes);

    if (start + length > bytes.length) {
      throw new RangeError('DER cortado.');
    }

    elements.push({
      content: bytes.subarray(start, start + length),
      raw: bytes.subarray(position, start + length),
      tag,
    });
    position = start + length;
  }

  return elements;
}
