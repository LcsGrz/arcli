import { Attributes, CertificationRequest, CertificationRequestInfo } from '@peculiar/asn1-csr';
import { AsnConvert } from '@peculiar/asn1-schema';
import { generateKeyPairSync } from 'node:crypto';

import {
  derToPem,
  distinguishedName,
  sha256WithRsaAlgorithm,
  signSha256WithRsa,
  subjectPublicKeyInfo,
} from './x509-encoding';

export interface CertificateRequestInput {
  /** Nombre del certificado en ARCA: el "nombre simbolico del DN" de WSASS o el alias del Administrador. */
  readonly alias: string;
  readonly cuit: string;
  /** Razon social; ARCA no la exige, pero queda en el certificado. */
  readonly organization?: string;
}

export interface CertificateRequest {
  readonly csrPem: string;
  readonly privateKeyPem: string;
}

/**
 * Clave RSA de 2048 bits y el pedido de certificado (CSR, PKCS#10 de RFC 2986) que ARCA pide subir, con el sujeto
 * que espera: `C=AR, O=<razon social>, CN=<alias>, serialNumber=CUIT <cuit>`. La clave y la firma las hace
 * `node:crypto`; como no arma CSRs (y en Windows no suele haber `openssl`), la estructura la codifican los esquemas
 * ASN.1 de `@peculiar/asn1-csr`.
 */
export function createCertificateRequest(input: CertificateRequestInput): CertificateRequest {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
    publicKeyEncoding: { format: 'pem', type: 'spki' },
  });
  const info = new CertificationRequestInfo({
    attributes: new Attributes(),
    subject: distinguishedName([
      { name: 'countryName', value: 'AR' },
      ...(input.organization ? [{ name: 'organizationName' as const, value: input.organization }] : []),
      { name: 'commonName', value: input.alias },
      { name: 'serialNumber', value: `CUIT ${input.cuit}` },
    ]),
    subjectPKInfo: subjectPublicKeyInfo(publicKey),
    version: 0,
  });
  const infoDer = AsnConvert.serialize(info);
  const csr = new CertificationRequest({
    certificationRequestInfo: info,
    signature: signSha256WithRsa(infoDer, privateKey),
    signatureAlgorithm: sha256WithRsaAlgorithm(),
  });

  return { csrPem: derToPem('CERTIFICATE REQUEST', AsnConvert.serialize(csr)), privateKeyPem: privateKey };
}
