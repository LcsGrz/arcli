import { generateKeyPairSync } from 'node:crypto';

import { distinguishedName } from '../../../lib/security/x509-encoding';
import { createTestCertificate, readCertificateRequest } from '../../../testing/test-certificate';

/**
 * Una autoridad que firma como ARCA ("Computadores Test" o "Computadores", con O=AFIP), para probar `importar` sin
 * certificados reales. La clave de cada autoridad se genera una vez por archivo.
 */
const authorities = new Map<string, { key: string; name: ReturnType<typeof distinguishedName> }>();

function authority(commonName: string) {
  const cached = authorities.get(commonName);

  if (cached) {
    return cached;
  }

  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 1024,
    privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
    publicKeyEncoding: { format: 'pem', type: 'spki' },
  });
  const created = {
    key: privateKey,
    name: distinguishedName([
      { name: 'countryName', value: 'AR' },
      { name: 'organizationName', value: 'AFIP' },
      { name: 'commonName', value: commonName },
    ]),
  };

  authorities.set(commonName, created);

  return created;
}

/** Firma el CSR como lo haria ARCA: mismo sujeto, el emisor de la autoridad y el vencimiento pedido. */
export function signRequestLikeArca(
  csrPem: string,
  options: { readonly issuer?: string; readonly notAfter?: Date } = {},
): string {
  const ca = authority(options.issuer ?? 'Computadores Test');
  const request = readCertificateRequest(csrPem);

  return createTestCertificate({
    issuer: ca.name,
    notAfter: options.notAfter ?? new Date('2028-01-01T00:00:00Z'),
    notBefore: new Date('2026-01-01T00:00:00Z'),
    publicKey: request.publicKey,
    serialNumber: Date.now(),
    signingKey: ca.key,
    subject: request.subject,
  });
}
