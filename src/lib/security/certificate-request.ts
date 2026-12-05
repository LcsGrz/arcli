import { generateKeyPairSync } from 'node:crypto';
import forge from 'node-forge';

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

/** Lo que entra en un PrintableString (X.680, 41.4). */
const PRINTABLE_STRING = /^[A-Za-z0-9 '()+,\-./:=?]*$/;

/**
 * Un atributo del sujeto. node-forge pone todo en PrintableString y con tildes escribe un byte Latin-1 por letra, que
 * no es DER valido: lo que no entra (tildes, `ñ`, `&`, `@`) va en UTF8String, que forge codifica en UTF-8. Lo ASCII
 * imprimible sigue en PrintableString, asi el pedido de siempre no cambia.
 */
function subjectAttribute(name: string, value: string): forge.pki.CertificateField {
  // `@types/node-forge` tipa `valueTagClass` como `asn1.Class`, pero forge lo usa como `asn1.Type` (x509.js, `_dnToAsn1`).
  const utf8 = forge.asn1.Type.UTF8 as unknown as forge.asn1.Class;

  return PRINTABLE_STRING.test(value) ? { name, value } : { name, value, valueTagClass: utf8 };
}

/**
 * Clave RSA de 2048 bits y el pedido de certificado (CSR) que ARCA pide subir, con el sujeto que espera:
 * `C=AR, O=<razon social>, CN=<alias>, serialNumber=CUIT <cuit>`. La clave la genera `node:crypto` (nativo, rapido)
 * y el CSR `node-forge`, porque `node:crypto` no arma CSRs y en Windows no suele haber `openssl`.
 */
export function createCertificateRequest(input: CertificateRequestInput): CertificateRequest {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
    publicKeyEncoding: { format: 'pem', type: 'spki' },
  });
  const csr = forge.pki.createCertificationRequest();

  csr.publicKey = forge.pki.publicKeyFromPem(publicKey);
  csr.setSubject([
    subjectAttribute('countryName', 'AR'),
    ...(input.organization ? [subjectAttribute('organizationName', input.organization)] : []),
    subjectAttribute('commonName', input.alias),
    subjectAttribute('serialNumber', `CUIT ${input.cuit}`),
  ]);
  csr.sign(forge.pki.privateKeyFromPem(privateKey) as forge.pki.rsa.PrivateKey, forge.md.sha256.create());

  return { csrPem: forge.pki.certificationRequestToPem(csr), privateKeyPem: privateKey };
}
