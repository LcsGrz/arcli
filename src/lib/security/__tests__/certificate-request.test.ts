import { createPrivateKey, createPublicKey, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { createCertificateRequest } from '../certificate-request';

/** Un nodo DER: etiqueta, contenido y los bytes completos (cabecera incluida). */
interface DerNode {
  readonly children: readonly DerNode[];
  readonly content: Buffer;
  readonly raw: Buffer;
  readonly tag: number;
}

const CONSTRUCTED = 0x20;

/** Lector DER minimo y propio, para no decodificar con la misma libreria que arma el pedido. */
function readDer(bytes: Buffer, offset = 0): DerNode {
  const tag = bytes[offset]!;
  let length = bytes[offset + 1]!;
  let header = 2;

  if (length & 0x80) {
    const size = length & 0x7f;

    length = 0;
    for (let index = 0; index < size; index += 1) {
      length = length * 256 + bytes[offset + 2 + index]!;
    }
    header += size;
  }

  const content = bytes.subarray(offset + header, offset + header + length);
  const children: DerNode[] = [];

  if (tag & CONSTRUCTED) {
    for (let position = 0; position < content.length;) {
      const child = readDer(content, position);

      children.push(child);
      position += child.raw.length;
    }
  }

  return { children, content, raw: bytes.subarray(offset, offset + header + length), tag };
}

function oid(node: DerNode): string {
  const [first, ...rest] = node.content;
  const parts = [Math.floor(first! / 40), first! % 40];
  let value = 0;

  for (const byte of rest) {
    value = value * 128 + (byte & 0x7f);
    if (!(byte & 0x80)) {
      parts.push(value);
      value = 0;
    }
  }

  return parts.join('.');
}

const TAG = {
  BIT_STRING: 0x03,
  INTEGER: 0x02,
  NULL: 0x05,
  OID: 0x06,
  PRINTABLE: 0x13,
  SEQUENCE: 0x30,
  SET: 0x31,
  UTF8: 0x0c,
};

/** Atributos del sujeto, en orden: OID, etiqueta del texto y texto. Un atributo por RDN, como arma ARCLI. */
function subjectOf(name: DerNode) {
  return name.children.map((rdn) => {
    expect(rdn.tag).toBe(TAG.SET);
    expect(rdn.children).toHaveLength(1);

    const [type, value] = rdn.children[0]!.children;

    return { oid: oid(type!), tag: value!.tag, value: value!.content.toString('utf8') };
  });
}

function decode(csrPem: string) {
  const der = Buffer.from(csrPem.replace(/-----[^-]+-----/g, '').replace(/\s/g, ''), 'base64');
  const root = readDer(der);
  const [info, algorithm, signature] = root.children;
  const [version, subject, publicKeyInfo, attributes] = info!.children;

  return {
    algorithm: algorithm!,
    attributes,
    der,
    info: info!,
    publicKeyInfo: publicKeyInfo!,
    root,
    signature: signature!,
    subject: subject!,
    version: version!,
  };
}

const OIDS = {
  commonName: '2.5.4.3',
  countryName: '2.5.4.6',
  organizationName: '2.5.4.10',
  rsaEncryption: '1.2.840.113549.1.1.1',
  serialNumber: '2.5.4.5',
  sha256WithRSAEncryption: '1.2.840.113549.1.1.11',
};

describe('createCertificateRequest', () => {
  const request = createCertificateRequest({ alias: 'arcli', cuit: '20111111112', organization: 'Mi Empresa S.R.L.' });
  const csr = decode(request.csrPem);

  it('arma un PKCS#10 v1 con el sujeto C, O, CN y serialNumber, en ese orden y en PrintableString', () => {
    expect(csr.root.tag).toBe(TAG.SEQUENCE);
    expect(csr.root.children).toHaveLength(3);
    expect(csr.version.tag).toBe(TAG.INTEGER);
    expect(csr.version.content).toEqual(Buffer.from([0]));
    expect(subjectOf(csr.subject)).toEqual([
      { oid: OIDS.countryName, tag: TAG.PRINTABLE, value: 'AR' },
      { oid: OIDS.organizationName, tag: TAG.PRINTABLE, value: 'Mi Empresa S.R.L.' },
      { oid: OIDS.commonName, tag: TAG.PRINTABLE, value: 'arcli' },
      { oid: OIDS.serialNumber, tag: TAG.PRINTABLE, value: 'CUIT 20111111112' },
    ]);
  });

  it('escribe el PEM como node-forge: lineas de 64 caracteres terminadas en CRLF', () => {
    const lines = request.csrPem.split('\r\n');

    expect(lines[0]).toBe('-----BEGIN CERTIFICATE REQUEST-----');
    expect(lines.at(-2)).toBe('-----END CERTIFICATE REQUEST-----');
    expect(lines.at(-1)).toBe('');
    expect(lines.slice(1, -3).every((line) => line.length === 64)).toBe(true);
    expect(lines.at(-3)!.length).toBeLessThanOrEqual(64);
    expect(request.csrPem.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    expect(Buffer.from(lines.slice(1, -2).join(''), 'base64')).toEqual(csr.der);
  });

  it('deja el sujeto byte a byte como lo armaba node-forge', () => {
    // DER del sujeto que salia con node-forge 1.4.4 para esta entrada (C=AR, O=Mi Empresa S.R.L., CN=arcli, serialNumber=CUIT 20111111112).
    expect(csr.subject.raw.toString('hex')).toBe(
      '3054310b3009060355040613024152311a3018060355040a13114d6920456d707265736120532e522e4c2e' +
        '310e300c060355040313056172636c69311930170603550405131043554954203230313131313131313132',
    );
  });

  it('sin razon social no pone O', () => {
    const subject = subjectOf(decode(createCertificateRequest({ alias: 'mi-pc', cuit: '20111111112' }).csrPem).subject);

    expect(subject.map((attribute) => attribute.oid)).toEqual([OIDS.countryName, OIDS.commonName, OIDS.serialNumber]);
  });

  it('lleva la clave publica RSA 2048 de la clave privada que devuelve y la seccion de atributos vacia', () => {
    const publicKey = createPublicKey(request.privateKeyPem).export({ format: 'der', type: 'spki' });
    const [keyAlgorithm] = csr.publicKeyInfo.children;

    expect(csr.publicKeyInfo.raw).toEqual(publicKey);
    expect(oid(keyAlgorithm!.children[0]!)).toBe(OIDS.rsaEncryption);
    expect(keyAlgorithm!.children[1]!.tag).toBe(TAG.NULL);
    expect(csr.attributes?.raw).toEqual(Buffer.from([0xa0, 0x00]));
    expect(csr.info.children).toHaveLength(4);
  });

  it('firma con sha256WithRSAEncryption y la firma verifica con la clave del pedido', () => {
    expect(oid(csr.algorithm.children[0]!)).toBe(OIDS.sha256WithRSAEncryption);
    expect(csr.algorithm.children[1]!.tag).toBe(TAG.NULL);
    expect(csr.signature.tag).toBe(TAG.BIT_STRING);
    expect(csr.signature.content[0]).toBe(0);

    const signature = csr.signature.content.subarray(1);

    expect(signature).toHaveLength(256);
    expect(verify('sha256', csr.info.raw, createPublicKey(request.privateKeyPem), signature)).toBe(true);
  });

  it('devuelve la clave privada en PEM PKCS#8 sin cifrar, RSA 2048 con exponente 65537', () => {
    const key = createPrivateKey(request.privateKeyPem);

    expect(request.privateKeyPem).toMatch(/^-----BEGIN PRIVATE KEY-----\n/);
    expect(request.privateKeyPem).toMatch(/-----END PRIVATE KEY-----\n$/);
    expect(key.asymmetricKeyType).toBe('rsa');
    expect(key.asymmetricKeyDetails).toEqual({ modulusLength: 2048, publicExponent: 65537n });
  });

  it('cada pedido trae una clave nueva', () => {
    const other = createCertificateRequest({ alias: 'arcli', cuit: '20111111112' });

    expect(other.privateKeyPem).not.toBe(request.privateKeyPem);
  });

  it('una razon social con tildes o simbolos va en UTF8String, con sus bytes UTF-8', () => {
    // Antes iba en PrintableString con un byte Latin-1 por letra, que no es DER valido.
    const subject = subjectOf(
      decode(
        createCertificateRequest({ alias: 'arcli', cuit: '20111111112', organization: 'Gómez & Ñandú S.R.L.' }).csrPem,
      ).subject,
    );

    expect(subject[1]).toEqual({ oid: OIDS.organizationName, tag: TAG.UTF8, value: 'Gómez & Ñandú S.R.L.' });
    expect(subject[0]!.tag).toBe(TAG.PRINTABLE);
    expect(subject[3]!.tag).toBe(TAG.PRINTABLE);
  });

  it('un alias con tildes tambien va en UTF8String', () => {
    const subject = subjectOf(
      decode(createCertificateRequest({ alias: 'facturación', cuit: '20111111112' }).csrPem).subject,
    );

    expect(subject[1]).toEqual({ oid: OIDS.commonName, tag: TAG.UTF8, value: 'facturación' });
  });
});
