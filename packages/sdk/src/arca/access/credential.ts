import { createHash, createPrivateKey, type KeyObject, sign, X509Certificate } from 'node:crypto';

import { ArcaError, type ArcaErrorCode } from '../transport/errors.js';

import { DER, der, derSet, objectId, readDer } from './der.js';

const OID = {
  contentType: '1.2.840.113549.1.9.3',
  data: '1.2.840.113549.1.7.1',
  messageDigest: '1.2.840.113549.1.9.4',
  rsaEncryption: '1.2.840.113549.1.1.1',
  sha256: '2.16.840.1.101.3.4.2.1',
  signedData: '1.2.840.113549.1.7.2',
  signingTime: '1.2.840.113549.1.9.5',
} as const;

/** El certificado y su clave, ya controlados. La clave queda en un `KeyObject`, que no se imprime ni se serializa. */
export interface Credential {
  readonly certificate: X509Certificate;
  readonly key: KeyObject;
}

/** Sin la causa: el error de OpenSSL puede traer parte de lo que se le pasó. */
function invalid(codigo: ArcaErrorCode, mensaje: string): ArcaError {
  return new ArcaError(codigo, mensaje, { enviado: false });
}

export function readCredential(certificatePem: string, keyPem: KeyObject | string): Credential {
  let certificate: X509Certificate;
  let key: KeyObject;

  try {
    certificate = new X509Certificate(certificatePem);
  } catch {
    throw invalid(
      'CERTIFICADO_INVALIDO',
      'El certificado no se puede leer: tiene que ser el .crt que dio ARCA, en PEM.',
    );
  }

  try {
    key = typeof keyPem === 'string' ? createPrivateKey(keyPem) : keyPem;
  } catch {
    throw invalid('ENTRADA_INVALIDA', 'La clave privada no se puede leer: tiene que estar en PEM y sin contraseña.');
  }

  if (key.type !== 'private' || key.asymmetricKeyType !== 'rsa') {
    throw invalid('ENTRADA_INVALIDA', 'La clave tiene que ser una clave privada RSA.');
  }

  if (!certificate.checkPrivateKey(key)) {
    throw invalid('CLAVE_NO_COINCIDE', 'La clave privada no es la del certificado.');
  }

  return { certificate, key };
}

/** Va antes de cada login y no al leerlo: un programa puede quedar prendido meses. */
export function assertNotExpired({ certificate }: Credential, now: Date): void {
  if (now.getTime() > Date.parse(certificate.validTo)) {
    throw invalid('CERTIFICADO_VENCIDO', 'El certificado de ARCA venció: hay que sacar uno nuevo.');
  }
}

/** `TBSCertificate`: la versión (opcional), el número de serie, el algoritmo y el emisor. */
function issuerAndSerial(certificate: X509Certificate): Buffer {
  const [outer] = readDer(certificate.raw);
  const [body] = readDer(outer?.content ?? Buffer.alloc(0));
  const fields = readDer(body?.content ?? Buffer.alloc(0));
  const [serial, , issuer] = fields[0]?.tag === DER.context0 ? fields.slice(1) : fields;

  if (!serial || !issuer) {
    throw invalid('CERTIFICADO_INVALIDO', 'El certificado no tiene emisor o número de serie.');
  }

  return der(DER.sequence, issuer.raw, serial.raw);
}

/** `AAMMDDhhmmssZ`. */
function utcTime(date: Date): Buffer {
  const digits = date.toISOString().replace(/\D/g, '').slice(2, 14);

  return der(DER.utcTime, Buffer.from(`${digits}Z`));
}

const attribute = (type: string, value: Buffer): Buffer => der(DER.sequence, objectId(type), der(DER.set, value));

/** Un CMS `SignedData` (RFC 5652) con el contenido y el certificado adentro, como lo pide WSAA. */
export function signCms(content: string, { certificate, key }: Credential, now: Date): Buffer {
  const data = Buffer.from(content, 'utf8');
  const integer = (value: number): Buffer => der(DER.integer, Buffer.from([value]));
  const sha256 = der(DER.sequence, objectId(OID.sha256), der(DER.null));
  const attributes = [
    attribute(OID.contentType, objectId(OID.data)),
    attribute(OID.signingTime, utcTime(now)),
    attribute(OID.messageDigest, der(DER.octetString, createHash('sha256').update(data).digest())),
  ];
  // Se firman con la etiqueta de `SET` y se mandan con la de contexto (RFC 5652, 5.4).
  const signature = sign('sha256', derSet(DER.set, attributes), key);
  const signer = der(
    DER.sequence,
    integer(1),
    issuerAndSerial(certificate),
    sha256,
    derSet(DER.context0, attributes),
    der(DER.sequence, objectId(OID.rsaEncryption), der(DER.null)),
    der(DER.octetString, signature),
  );

  return der(
    DER.sequence,
    objectId(OID.signedData),
    der(
      DER.context0,
      der(
        DER.sequence,
        integer(1),
        der(DER.set, sha256),
        der(DER.sequence, objectId(OID.data), der(DER.context0, der(DER.octetString, data))),
        der(DER.context0, certificate.raw),
        der(DER.set, signer),
      ),
    ),
  );
}
