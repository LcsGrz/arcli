import { generateKeyPairSync } from 'node:crypto';
import { once } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Agent, createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import type { TlsOptions, TLSSocket } from 'node:tls';
import forge from 'node-forge';

/** Un certificado autofirmado, solo para los tests. */
export function certificateFor(
  host: string,
  validUntil = new Date(Date.now() + 86_400_000),
): { cert: string; key: string } {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
    publicKeyEncoding: { format: 'pem', type: 'spki' },
  });
  const certificate = forge.pki.createCertificate();
  const name = [{ name: 'commonName', value: host }];

  certificate.publicKey = forge.pki.publicKeyFromPem(publicKey);
  certificate.serialNumber = '01';
  certificate.validity.notBefore = new Date(Date.now() - 2 * 86_400_000);
  certificate.validity.notAfter = validUntil;
  certificate.setSubject(name);
  certificate.setIssuer(name);
  certificate.setExtensions([
    { cA: true, name: 'basicConstraints' },
    { altNames: [{ type: 2, value: host }], name: 'subjectAltName' },
  ]);
  certificate.sign(forge.pki.privateKeyFromPem(privateKey), forge.md.sha256.create());

  return { cert: forge.pki.certificateToPem(certificate), key: privateKey };
}

interface ReceivedRequest {
  readonly body: string;
  readonly cipher: string;
  readonly headers: IncomingMessage['headers'];
}

type Answer = (response: ServerResponse, received: ReceivedRequest) => void;

/** Una ARCA de mentira, por HTTPS de verdad: el pedido pasa por TLS y por la red de la máquina. */
export async function startHttpsServer(answer: Answer, tlsOptions: TlsOptions = {}) {
  const { cert, key } = certificateFor('localhost');
  const received: ReceivedRequest[] = [];
  const server = createServer({ ...tlsOptions, cert, key }, (request, response) => {
    const chunks: Buffer[] = [];

    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const current = {
        body: Buffer.concat(chunks).toString('utf8'),
        cipher: (request.socket as TLSSocket).getCipher().name,
        headers: request.headers,
      };

      received.push(current);
      answer(response, current);
    });
  });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');

  return {
    /** Confía en el certificado de este servidor. */
    agent: new Agent({ ca: cert }),
    close: async () => {
      server.closeAllConnections();
      server.close();
      await once(server, 'close');
    },
    received,
    url: `https://localhost:${(server.address() as AddressInfo).port}/servicio`,
  };
}
