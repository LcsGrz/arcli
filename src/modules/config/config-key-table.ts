import { z } from 'zod';

import type { ArcliConfig } from './config.schemas';

/**
 * Las rutas de los datos de un objeto: `cuit`, `exportacion.cert.testing`. Los grupos, como `emisor`, no. Una lista,
 * como `cuentas`, es un dato entero.
 */
type DataPath<T> = {
  [Key in keyof T & string]-?: NonNullable<T[Key]> extends readonly unknown[]
    ? Key
    : NonNullable<T[Key]> extends object
      ? `${Key}.${DataPath<NonNullable<T[Key]>>}`
      : Key;
}[keyof T & string];

export interface ConfigKeyRow {
  /** Dónde se guarda en el `config.json`. */
  readonly stored: DataPath<ArcliConfig>;
}

/** Las claves públicas. El orden es contrato: es el de `detalles` cuando una clave no existe. */
const CONFIG_KEY_TABLE = {
  alicuota: { stored: 'alicuotaPorDefecto' },
  'cert.produccion': { stored: 'cert.produccion' },
  'cert.testing': { stored: 'cert.testing' },
  concepto: { stored: 'conceptoPorDefecto' },
  condicionVenta: { stored: 'condicionVenta' },
  /** Guarda además `aliasCbu`, con sus propias reglas. */
  cuenta: { stored: 'cbu' },
  cuit: { stored: 'cuit' },
  cotizacion: { stored: 'cotizacionPorDefecto' },
  'emisor.condicionIva': { stored: 'emisor.condicionIva' },
  'emisor.domicilio': { stored: 'emisor.domicilio' },
  'emisor.iibb': { stored: 'emisor.iibb' },
  'emisor.inicioActividades': { stored: 'emisor.inicioActividades' },
  'emisor.logo': { stored: 'emisor.logo' },
  'emisor.pagoEnCbuInformada': { stored: 'emisor.pagoEnCbuInformada' },
  'emisor.razonSocial': { stored: 'emisor.razonSocial' },
  entorno: { stored: 'entornoPorDefecto' },
  emitir: { stored: 'output.emitirPorDefecto' },
  'exportacion.actividad': { stored: 'exportacion.actividad' },
  'exportacion.cert.produccion': { stored: 'exportacion.cert.produccion' },
  'exportacion.cert.testing': { stored: 'exportacion.cert.testing' },
  'exportacion.key.produccion': { stored: 'exportacion.key.produccion' },
  'exportacion.key.testing': { stored: 'exportacion.key.testing' },
  filasPorLista: { stored: 'filasPorLista' },
  ivaReceptor: { stored: 'ivaReceptorPorDefecto' },
  json: { stored: 'output.jsonPorDefecto' },
  'key.produccion': { stored: 'key.produccion' },
  'key.testing': { stored: 'key.testing' },
  moneda: { stored: 'monedaPorDefecto' },
  'monotributo.tope': { stored: 'monotributo.tope' },
  bruto: { stored: 'output.brutoPorDefecto' },
  pdf: { stored: 'pdf' },
  pdfCarpeta: { stored: 'pdfCarpeta' },
  pdfNavegador: { stored: 'pdfNavegador' },
  puntoVenta: { stored: 'puntoVentaPorDefecto' },
  ticketPath: { stored: 'ticketPath' },
  verificarFce: { stored: 'verificarFce' },
  consultarPadron: { stored: 'consultarPadron' },
  'asistente.comandoEquivalente': { stored: 'asistente.comandoEquivalente' },
  'asistente.ofrecerGuardarCliente': { stored: 'asistente.ofrecerGuardarCliente' },
  copias: { stored: 'copias' },
  'email.servidor': { stored: 'email.servidor' },
  'email.puerto': { stored: 'email.puerto' },
  'email.usuario': { stored: 'email.usuario' },
  /** La ruta del archivo con la contraseña: la contraseña nunca va en la config. */
  'email.claveArchivo': { stored: 'email.claveArchivo' },
  'email.remitente': { stored: 'email.remitente' },
  'email.asunto': { stored: 'email.asunto' },
  'email.cuerpo': { stored: 'email.cuerpo' },
  'email.copia': { stored: 'email.copia' },
} as const satisfies Record<string, ConfigKeyRow>;

export type ConfigPublicKey = keyof typeof CONFIG_KEY_TABLE;

/** Lo que guarda `cuenta`, cada uno en su clave del archivo. Como claves de `config establecer` están deprecadas. */
export type AccountStoredKey = 'aliasCbu' | 'cbu';

/** La lista de cuentas bancarias, que también guarda `cuenta` (`bank-accounts.ts`). */
type AccountListKey = 'cuentas';

type StoredKey = AccountListKey | AccountStoredKey | (typeof CONFIG_KEY_TABLE)[ConfigPublicKey]['stored'];

/** Datos del esquema sin clave pública a propósito: `comprobantesPorLista` está deprecada y solo se lee. */
type StoredWithoutKey = 'comprobantesPorLista';

/**
 * Los datos de una config que ninguna clave guarda.
 *
 * @internal Exportado solo para su test de tipos.
 */
export type UncoveredData<Config> = Exclude<DataPath<Config>, StoredKey | StoredWithoutKey>;

/**
 * `Keys`, y no compila si queda un dato sin clave: el error lo nombra.
 *
 * @internal Exportado solo para su test de tipos.
 */
export type CoveringKeys<Keys, Uncovered extends never> = Keys | Uncovered;

/** La ruta de un dato en el `config.json`. */
export type CanonicalConfigKey = CoveringKeys<StoredKey, UncoveredData<ArcliConfig>>;

export const configPublicKeySchema = z.enum(Object.keys(CONFIG_KEY_TABLE) as ConfigPublicKey[]);

/** Las claves de sí o no: aceptan true/false, si/no o 1/0 (`parseBoolean`). La ayuda y el autocompletado salen de acá. */
export const BOOLEAN_CONFIG_KEYS: readonly ConfigPublicKey[] = [
  'asistente.comandoEquivalente',
  'asistente.ofrecerGuardarCliente',
  'bruto',
  'consultarPadron',
  'copias',
  'email.copia',
  'emisor.pagoEnCbuInformada',
  'emitir',
  'json',
  'verificarFce',
];

/** Los datos que se guardan con un valor escrito (`cuentas` es una lista y la arma `cuenta`). */
export type ValueConfigKey = Exclude<CanonicalConfigKey, AccountListKey>;

/** Dónde se guarda cada clave en el `config.json`. */
export function storedKeyOf(key: AccountStoredKey | ConfigPublicKey): ValueConfigKey {
  return key === 'aliasCbu' || key === 'cbu' ? key : CONFIG_KEY_TABLE[key].stored;
}
