import qrcode from 'qrcode-generator';

import type { InvoicePdfData } from './types.js';

/**
 * El QR de los comprobantes electrónicos (RG 4892/2020, "Especificaciones del QR", versión 1 del JSON). Se arma igual
 * que en `@arcasdk/pdf` 0.2.x (misma dirección, mismos campos y en el mismo orden), para que el QR de un comprobante
 * no cambie al pasar de un generador al otro. ARCA acepta la dirección vieja (`afip.gob.ar`) y la nueva.
 */
const QR_BASE_URL = 'https://www.afip.gob.ar/fe/qr/';

/** Códigos de tipo de documento de ARCA, por el nombre que usa `documentoTipo`. */
const DOCUMENT_TYPE_CODES: Readonly<Record<string, number>> = {
  'CI Buenos Aires': 0,
  'CI Extranjera': 91,
  'Sin Identificar': 99,
  CDI: 87,
  CUIL: 86,
  CUIT: 80,
  DNI: 96,
  LC: 90,
  LE: 89,
  Pasaporte: 94,
};
const UNIDENTIFIED_DOCUMENT_TYPE = 99;

function documentTypeCode(name: string): number {
  return DOCUMENT_TYPE_CODES[name] ?? (Number(name) || UNIDENTIFIED_DOCUMENT_TYPE);
}

/** yyyymmdd -> yyyy-mm-dd, el full-date que pide la especificación. */
function isoDate(date: string): string {
  const clean = date.replaceAll('-', '');

  return clean.length === 8 ? `${clean.slice(0, 4)}-${clean.slice(4, 6)}-${clean.slice(6, 8)}` : date;
}

export function buildArcaQrUrl(data: InvoicePdfData): string {
  const json = {
    ver: 1,
    fecha: isoDate(data.cbteFecha),
    cuit: Number(data.emisor.cuit.replaceAll('-', '')),
    ptoVta: data.puntoVenta,
    tipoCmp: data.cbteTipo,
    nroCmp: data.cbteDesde,
    importe: data.importeTotal,
    moneda: data.moneda || 'PES',
    ctz: data.cotizacion || 1,
    tipoDocRec: documentTypeCode(data.receptor.documentoTipo),
    nroDocRec: Number(data.receptor.documentoNro.replaceAll('-', '')) || 0,
    tipoCodAut: 'E',
    codAut: Number(data.cae),
  };

  return `${QR_BASE_URL}?p=${Buffer.from(JSON.stringify(json)).toString('base64')}`;
}

/** La matriz del QR (`true` = módulo oscuro), con corrección de errores M como el de hoy. */
export function qrMatrix(text: string): boolean[][] {
  const qr = qrcode(0, 'M');

  qr.addData(text, 'Byte');
  qr.make();

  const size = qr.getModuleCount();

  return Array.from({ length: size }, (_, row) => Array.from({ length: size }, (__, col) => qr.isDark(row, col)));
}
