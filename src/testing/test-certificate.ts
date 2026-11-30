import { CertificationRequest } from '@peculiar/asn1-csr';
import { AsnConvert, OctetString } from '@peculiar/asn1-schema';
import {
  Certificate,
  Extension,
  Extensions,
  GeneralName,
  id_ce_subjectAltName,
  Name,
  SubjectAlternativeName,
  SubjectPublicKeyInfo,
  TBSCertificate,
  Validity,
  Version,
} from '@peculiar/asn1-x509';
import type { KeyObject } from 'node:crypto';

import {
  derToPem,
  distinguishedName,
  type NameEntry,
  sha256WithRsaAlgorithm,
  signSha256WithRsa,
  subjectPublicKeyInfo,
} from '../lib/security/x509-encoding';

export interface TestCertificateOptions {
  /** Nombres DNS del `subjectAltName`; sin ellos el certificado no lleva extensiones. */
  readonly dnsNames?: readonly string[];
  readonly issuer: Name | readonly NameEntry[];
  readonly notAfter: Date;
  readonly notBefore: Date;
  /** La clave del sujeto: un PEM o `KeyObject` (se usa su parte publica) o la que trae un CSR. */
  readonly publicKey: KeyObject | string | SubjectPublicKeyInfo;
  readonly serialNumber: bigint | number;
  /** La clave privada del emisor (la del sujeto si es autofirmado). */
  readonly signingKey: KeyObject | string;
  readonly subject: Name | readonly NameEntry[];
}

// `Name` tambien es un array (de RDN): se distingue por la clase.
const toName = (name: Name | readonly NameEntry[]): Name =>
  name instanceof Name ? name : distinguishedName(name as readonly NameEntry[]);

/** El numero de serie como INTEGER positivo de DER: con un cero adelante si el primer bit quedaria prendido. */
function serialBytes(value: bigint | number): ArrayBuffer {
  let hex = BigInt(value).toString(16);

  hex = hex.length % 2 ? `0${hex}` : hex;
  hex = Number.parseInt(hex.slice(0, 2), 16) & 0x80 ? `00${hex}` : hex;

  return new Uint8Array(Buffer.from(hex, 'hex')).buffer;
}

/** Un certificado X.509 v3 firmado con SHA-256 y RSA, en PEM, para los tests. Sincronico, con `node:crypto`. */
export function createTestCertificate(options: TestCertificateOptions): string {
  const publicKey =
    options.publicKey instanceof SubjectPublicKeyInfo ? options.publicKey : subjectPublicKeyInfo(options.publicKey);
  const extensions = options.dnsNames
    ? new Extensions([
        new Extension({
          extnID: id_ce_subjectAltName,
          extnValue: new OctetString(
            AsnConvert.serialize(
              new SubjectAlternativeName(options.dnsNames.map((dNSName) => new GeneralName({ dNSName }))),
            ),
          ),
        }),
      ])
    : undefined;
  const tbsCertificate = new TBSCertificate({
    extensions,
    issuer: toName(options.issuer),
    serialNumber: serialBytes(options.serialNumber),
    signature: sha256WithRsaAlgorithm(),
    subject: toName(options.subject),
    subjectPublicKeyInfo: publicKey,
    validity: new Validity({ notAfter: options.notAfter, notBefore: options.notBefore }),
    version: Version.v3,
  });
  const certificate = new Certificate({
    signatureAlgorithm: sha256WithRsaAlgorithm(),
    signatureValue: signSha256WithRsa(AsnConvert.serialize(tbsCertificate), options.signingKey),
    tbsCertificate,
  });

  return derToPem('CERTIFICATE', AsnConvert.serialize(certificate));
}

/** El sujeto y la clave publica de un CSR en PEM, para firmarlo como lo haria ARCA. */
export function readCertificateRequest(csrPem: string): {
  readonly publicKey: SubjectPublicKeyInfo;
  readonly subject: Name;
} {
  const der = Buffer.from(csrPem.replace(/-----[^-]+-----/g, '').replace(/\s/g, ''), 'base64');
  const { certificationRequestInfo } = AsnConvert.parse(der, CertificationRequest);

  return { publicKey: certificationRequestInfo.subjectPKInfo, subject: certificationRequestInfo.subject };
}
