import { AsnConvert } from '@peculiar/asn1-schema';
import {
  AlgorithmIdentifier,
  AttributeTypeAndValue,
  AttributeValue,
  Name,
  RelativeDistinguishedName,
  SubjectPublicKeyInfo,
} from '@peculiar/asn1-x509';
import { createPublicKey, type KeyObject, sign } from 'node:crypto';

/** Los atributos de nombre que usan los certificados de ARCA. */
const NAME_OIDS = {
  commonName: '2.5.4.3',
  countryName: '2.5.4.6',
  organizationName: '2.5.4.10',
  serialNumber: '2.5.4.5',
} as const;

const SHA256_WITH_RSA_OID = '1.2.840.113549.1.1.11';

type NameAttribute = keyof typeof NAME_OIDS;

export interface NameEntry {
  readonly name: NameAttribute;
  readonly value: string;
}

/** Lo que entra en un PrintableString (X.680, 41.4); lo demas (tildes, `&`, `@`) va en UTF8String. */
const PRINTABLE_STRING = /^[A-Za-z0-9 '()+,\-./:=?]*$/;

/** Un atributo por RDN y en el orden recibido, como los arma ARCA y como los armaba node-forge. */
export function distinguishedName(entries: readonly NameEntry[]): Name {
  return new Name(
    entries.map(
      ({ name, value }) =>
        new RelativeDistinguishedName([
          new AttributeTypeAndValue({
            type: NAME_OIDS[name],
            value: new AttributeValue(
              PRINTABLE_STRING.test(value) ? { printableString: value } : { utf8String: value },
            ),
          }),
        ]),
    ),
  );
}

export function subjectPublicKeyInfo(key: KeyObject | string): SubjectPublicKeyInfo {
  return AsnConvert.parse(createPublicKey(key).export({ format: 'der', type: 'spki' }), SubjectPublicKeyInfo);
}

/** `sha256WithRSAEncryption` con parametros NULL (RFC 4055, 5). */
export function sha256WithRsaAlgorithm(): AlgorithmIdentifier {
  return new AlgorithmIdentifier({ algorithm: SHA256_WITH_RSA_OID, parameters: null });
}

/** Firma RSA PKCS#1 v1.5 con SHA-256 del DER recibido. */
export function signSha256WithRsa(der: ArrayBuffer, privateKey: KeyObject | string): ArrayBuffer {
  const signature = sign('sha256', new Uint8Array(der), privateKey);

  return signature.buffer.slice(signature.byteOffset, signature.byteOffset + signature.byteLength) as ArrayBuffer;
}

/** PEM con lineas de 64 caracteres y CRLF, el mismo formato que escribia node-forge. */
export function derToPem(label: string, der: ArrayBuffer): string {
  const lines =
    Buffer.from(der)
      .toString('base64')
      .match(/.{1,64}/g) ?? [];

  return [`-----BEGIN ${label}-----`, ...lines, `-----END ${label}-----`, ''].join('\r\n');
}
