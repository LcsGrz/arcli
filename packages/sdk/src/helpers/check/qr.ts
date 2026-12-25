import { ArcaError } from '../../arca/transport/errors.js';
import { isCuit, isDate } from '../validation/shape.js';

/** Lo que dice el QR de un comprobante. */
export interface ComprobanteQr {
  readonly autorizacion: { readonly codigo: string; readonly tipo: 'CAE' | 'CAEA' };
  /** Falta si el QR no la trae. */
  readonly cotizacion?: number;
  /** El de quien lo emitió, 11 números. */
  readonly cuit: string;
  /** `AAAA-MM-DD`. */
  readonly fecha: string;
  /** El código de ARCA, como `PES` o `DOL`. Falta si el QR no la trae. */
  readonly moneda?: string;
  readonly numero: number;
  readonly puntoVenta: number;
  /** Falta si es un consumidor final sin identificar. `tipo` es el código de ARCA: 80 CUIT, 86 CUIL, 96 DNI. */
  readonly receptor?: { readonly numero: string; readonly tipo: number };
  /** El código de ARCA: 1 factura A, 6 B, 11 C. */
  readonly tipo: number;
  /** En la moneda del comprobante. */
  readonly total: number;
}

/** ARCA acepta esta dirección y la nueva, `www.arca.gob.ar`. */
const QR_URL = 'https://www.afip.gob.ar/fe/qr/';
const QR_HOSTS: ReadonlySet<string> = new Set(['www.afip.gob.ar', 'www.arca.gob.ar']);
const UNIDENTIFIED = { number: 0, type: 99 } as const;

const invalid = (mensaje: string, causa?: unknown): ArcaError =>
  new ArcaError('ENTRADA_INVALIDA', mensaje, { causa, enviado: false });

/**
 * El enlace que va adentro del QR (RG 4892/2020). Dibujarlo queda para quien lo usa.
 */
export function armarQr(comprobante: ComprobanteQr): string {
  const {
    autorizacion,
    cotizacion = 1,
    cuit,
    fecha,
    moneda = 'PES',
    numero,
    puntoVenta,
    receptor,
    tipo,
    total,
  } = comprobante;
  const json = {
    ver: 1,
    fecha,
    cuit: Number(cuit),
    ptoVta: puntoVenta,
    tipoCmp: tipo,
    nroCmp: numero,
    importe: total,
    moneda,
    ctz: cotizacion,
    tipoDocRec: receptor?.tipo ?? UNIDENTIFIED.type,
    nroDocRec: Number(receptor?.numero ?? UNIDENTIFIED.number),
    tipoCodAut: autorizacion.tipo === 'CAEA' ? 'A' : 'E',
    codAut: Number(autorizacion.codigo),
  };

  // Lo mismo que se exige al leerlo: un QR impreso no se corrige.
  readFields(json);

  return `${QR_URL}?p=${Buffer.from(JSON.stringify(json)).toString('base64')}`;
}

/** Los datos del enlace de un QR. No lo abre ni consulta nada: que se lea no quiere decir que el comprobante exista. */
export function leerQr(enlace: string): ComprobanteQr {
  const text = enlace.trim();
  const url = URL.canParse(text) ? new URL(text) : undefined;

  if (url?.protocol !== 'https:' || !QR_HOSTS.has(url.hostname) || !/^\/fe\/qr\/?$/.test(url.pathname)) {
    throw invalid('No es el enlace del QR de un comprobante de ARCA.');
  }

  // Sin `searchParams`, que convierte en espacio el `+` del Base64.
  const parameter = /[?&]p=([^&#]+)/.exec(url.search)?.[1];
  let json: unknown;

  try {
    json = JSON.parse(Buffer.from(decodeURIComponent(parameter ?? ''), 'base64').toString('utf8'));
  } catch (error) {
    throw invalid('El QR no trae los datos del comprobante.', error);
  }

  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    throw invalid('El QR no trae los datos del comprobante.');
  }

  return readFields(json);
}

function readFields(json: object): ComprobanteQr {
  const values = new Map<string, unknown>(Object.entries(json));
  const wrong = (field: string): ArcaError => invalid(`El dato ${field} del QR falta o no es válido.`);
  /** Hay quienes escriben los números como texto. */
  const digits = (field: string, maximum: number): string => {
    const value = values.get(field);
    const text = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;

    if (typeof text !== 'string' || !/^\d+$/.test(text) || text.length > maximum) {
      throw wrong(field);
    }

    return text;
  };
  const positive = (field: string, maximum: number): number => {
    const value = Number(digits(field, maximum));

    if (value === 0) throw wrong(field);

    return value;
  };
  const decimal = (field: string): number => {
    const value = values.get(field);
    const number = typeof value === 'string' && /^\d+(\.\d+)?$/.test(value) ? Number(value) : value;

    if (typeof number !== 'number' || !Number.isFinite(number) || number < 0) throw wrong(field);

    return number;
  };

  if (digits('ver', 3) !== '1') {
    throw invalid('El QR es de una versión que el SDK no conoce.');
  }

  const cuit = digits('cuit', 11);
  const fecha = values.get('fecha');
  const mode = values.get('tipoCodAut');
  const codigo = digits('codAut', 14);
  const moneda = values.get('moneda');

  if (!isCuit(cuit)) throw wrong('cuit');
  if (typeof fecha !== 'string' || !isDate(fecha)) throw wrong('fecha');
  if (mode !== 'A' && mode !== 'E') throw wrong('tipoCodAut');
  if (codigo.length !== 14) throw wrong('codAut');

  const given = (field: string): boolean => (values.get(field) ?? undefined) !== undefined;
  const receptor =
    given('tipoDocRec') || given('nroDocRec')
      ? { numero: digits('nroDocRec', 20), tipo: Number(digits('tipoDocRec', 2)) }
      : undefined;
  const identified = receptor && receptor.tipo !== UNIDENTIFIED.type && Number(receptor.numero) > 0;

  return {
    autorizacion: { codigo, tipo: mode === 'A' ? 'CAEA' : 'CAE' },
    ...(given('ctz') ? { cotizacion: decimal('ctz') } : {}),
    cuit,
    fecha,
    ...(typeof moneda === 'string' && /^\w{3}$/.test(moneda) ? { moneda } : {}),
    numero: positive('nroCmp', 8),
    puntoVenta: positive('ptoVta', 5),
    ...(identified ? { receptor } : {}),
    tipo: positive('tipoCmp', 3),
    total: decimal('importe'),
  };
}
