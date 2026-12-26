import { createPublicKey, generateKeyPair, type KeyObject, sign } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';

import { DER, der, objectId } from '../../arca/access/der.js';
import { ArcaError } from '../../arca/transport/errors.js';
import { isCuit } from '../validation/shape.js';

export interface DatosCertificado {
  readonly cuit: string;
  /** El que le vas a poner al certificado en ARCA: letras, números y guiones. */
  readonly nombre: string;
  /** La razón social. */
  readonly organizacion?: string;
}

export interface PedidoCertificado {
  /** Se le puede pasar tal cual a `crearArca`. Al mostrarla no aparece: para guardarla, `guardarClave`. */
  readonly clave: KeyObject;
  /** Lo que se sube a ARCA, en PEM. No es secreto. */
  readonly pedido: string;
}

const OID = {
  commonName: '2.5.4.3',
  country: '2.5.4.6',
  organization: '2.5.4.10',
  serialNumber: '2.5.4.5',
  sha256WithRsa: '1.2.840.113549.1.1.11',
} as const;
/** Lo que entra en un PrintableString (X.680, 41.4); lo demás va en UTF8String. */
const PRINTABLE = /^[A-Za-z0-9 '()+,\-./:=?]*$/;
/** Lo que admite X.520 para la organización. */
const MAX_LENGTH = 64;

const invalid = (mensaje: string): ArcaError => new ArcaError('ENTRADA_INVALIDA', mensaje, { enviado: false });

function nameEntry(type: string, value: string): Buffer {
  const text = der(PRINTABLE.test(value) ? DER.printableString : DER.utf8String, Buffer.from(value, 'utf8'));

  return der(DER.set, der(DER.sequence, objectId(type), text));
}

/** Un número, un texto o una firma: el primer byte dice cuántos bits sobran, y acá no sobra ninguno. */
const bitString = (bytes: Buffer): Buffer => der(DER.bitString, Buffer.from([0]), bytes);

/**
 * Crea una clave RSA de 2048 bits y el pedido de certificado (CSR) que se sube a ARCA, con el sujeto que ARCA espera. No
 * se conecta: subir el pedido y bajar el certificado se hace en la página de ARCA.
 */
export async function pedirCertificado({ cuit, nombre, organizacion }: DatosCertificado): Promise<PedidoCertificado> {
  const digits = cuit.replace(/[-.\s]/g, '');

  if (!isCuit(digits)) {
    throw invalid('El CUIT no es válido.');
  }

  if (!/^[A-Za-z0-9-]+$/.test(nombre) || nombre.length > MAX_LENGTH) {
    throw invalid(`El nombre del certificado lleva solo letras, números y guiones, hasta ${MAX_LENGTH}.`);
  }

  if (organizacion !== undefined && (organizacion.trim() === '' || organizacion.length > MAX_LENGTH)) {
    throw invalid(`La organización tiene que tener entre 1 y ${MAX_LENGTH} caracteres.`);
  }

  const { privateKey } = await promisify(generateKeyPair)('rsa', { modulusLength: 2048 });
  const info = der(
    DER.sequence,
    der(DER.integer, Buffer.from([0])),
    der(
      DER.sequence,
      nameEntry(OID.country, 'AR'),
      ...(organizacion === undefined ? [] : [nameEntry(OID.organization, organizacion)]),
      nameEntry(OID.commonName, nombre),
      nameEntry(OID.serialNumber, `CUIT ${digits}`),
    ),
    createPublicKey(privateKey).export({ format: 'der', type: 'spki' }),
    der(DER.context0),
  );
  const request = der(
    DER.sequence,
    info,
    der(DER.sequence, objectId(OID.sha256WithRsa), der(DER.null)),
    bitString(sign('sha256', info, privateKey)),
  );
  const lines = request.toString('base64').match(/.{1,64}/g) ?? [];

  return {
    clave: privateKey,
    pedido: ['-----BEGIN CERTIFICATE REQUEST-----', ...lines, '-----END CERTIFICATE REQUEST-----', ''].join('\n'),
  };
}

/**
 * Guarda la clave en PEM, legible solo por quien corre el programa. No pisa un archivo que ya existe: la clave de un
 * certificado en uso no se recupera. En Windows valen los permisos de la carpeta.
 */
export async function guardarClave(clave: KeyObject, ruta: string): Promise<void> {
  try {
    await writeFile(ruta, clave.export({ format: 'pem', type: 'pkcs8' }), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;

    throw new ArcaError('ENTRADA_INVALIDA', 'Ya hay un archivo en esa ruta: no se pisó.', {
      causa: error,
      enviado: false,
    });
  }
}
