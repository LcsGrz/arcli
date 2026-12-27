import { type ArcaServer, loginAnswer, soapAnswer } from './arca-server';
import { readTag } from './arca-soap';

const certificateBytes = (pem: string) => Buffer.from(pem.replace(/-----[^-]+-----|\s/g, ''), 'base64');

/** Desde ahora, el token de cada ticket es el nombre del certificado que lo pidió: dice con cuál va cada comprobante. */
export function nameTokensByCertificate(server: ArcaServer, certificates: Readonly<Record<string, string>>): void {
  const known = Object.entries(certificates).map(([name, pem]) => ({ bytes: certificateBytes(pem), name }));

  server.respond((operation, _call, body) => {
    if (operation !== 'loginCms') {
      return undefined;
    }

    // El pedido va firmado con su certificado adentro.
    const encoded = /<(?:\w+:)?in0[^>]*>([^<]+)</.exec(body)?.[1]?.replace(/&#xD;|\s/g, '') ?? '';
    const signed = Buffer.from(encoded, 'base64');
    const owner = known.find(({ bytes }) => signed.includes(bytes))?.name ?? 'ninguno';

    return { cuerpo: soapAnswer('loginCms', loginAnswer(owner)), estado: 200 };
  });
}

/** Quién emitió cada comprobante A, B o C que recibió ARCA, en orden. */
export const receivedVouchers = ({ requests }: ArcaServer) =>
  requests
    .filter(({ operation }) => operation === 'FECAESolicitar')
    .map(({ body }) => ({
      certificate: readTag(body, 'Token'),
      cuit: readTag(body, 'Cuit'),
      pointOfSale: readTag(body, 'PtoVta'),
      total: readTag(body, 'ImpTotal'),
    }));
