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

/** De quién es un dato: de cada CUIT, o de quien usa ARCLI, igual con cualquiera de sus CUIT (`config-scope.ts`). */
export type ConfigScope = 'issuer' | 'user';

/** @internal Exportado solo para su test de tipos. */
export interface ConfigKeyRow {
  /** Dónde se guarda en el `config.json`. */
  readonly stored: DataPath<ArcliConfig>;
}

interface ScopedKeyRow extends ConfigKeyRow {
  readonly scope: ConfigScope;
}

/** Las claves públicas. El orden es contrato: es el de `detalles` cuando una clave no existe. */
const CONFIG_KEY_TABLE = {
  alicuota: { scope: 'issuer', stored: 'alicuotaPorDefecto' },
  'cert.produccion': { scope: 'issuer', stored: 'cert.produccion' },
  'cert.testing': { scope: 'issuer', stored: 'cert.testing' },
  concepto: { scope: 'issuer', stored: 'conceptoPorDefecto' },
  condicionVenta: { scope: 'issuer', stored: 'condicionVenta' },
  /** Guarda además `aliasCbu`, con sus propias reglas. */
  cuenta: { scope: 'issuer', stored: 'cbu' },
  cuit: { scope: 'issuer', stored: 'cuit' },
  cotizacion: { scope: 'issuer', stored: 'cotizacionPorDefecto' },
  'emisor.condicionIva': { scope: 'issuer', stored: 'emisor.condicionIva' },
  'emisor.domicilio': { scope: 'issuer', stored: 'emisor.domicilio' },
  'emisor.facturaA': { scope: 'issuer', stored: 'emisor.facturaA' },
  'emisor.iibb': { scope: 'issuer', stored: 'emisor.iibb' },
  'emisor.inicioActividades': { scope: 'issuer', stored: 'emisor.inicioActividades' },
  'emisor.logo': { scope: 'issuer', stored: 'emisor.logo' },
  'emisor.razonSocial': { scope: 'issuer', stored: 'emisor.razonSocial' },
  entorno: { scope: 'issuer', stored: 'entornoPorDefecto' },
  emitir: { scope: 'issuer', stored: 'output.emitirPorDefecto' },
  'exportacion.actividad': { scope: 'issuer', stored: 'exportacion.actividad' },
  'exportacion.cert.produccion': { scope: 'issuer', stored: 'exportacion.cert.produccion' },
  'exportacion.cert.testing': { scope: 'issuer', stored: 'exportacion.cert.testing' },
  'exportacion.key.produccion': { scope: 'issuer', stored: 'exportacion.key.produccion' },
  'exportacion.key.testing': { scope: 'issuer', stored: 'exportacion.key.testing' },
  filasPorLista: { scope: 'user', stored: 'filasPorLista' },
  ivaReceptor: { scope: 'issuer', stored: 'ivaReceptorPorDefecto' },
  json: { scope: 'user', stored: 'output.jsonPorDefecto' },
  'key.produccion': { scope: 'issuer', stored: 'key.produccion' },
  'key.testing': { scope: 'issuer', stored: 'key.testing' },
  moneda: { scope: 'issuer', stored: 'monedaPorDefecto' },
  'monotributo.tope': { scope: 'issuer', stored: 'monotributo.tope' },
  bruto: { scope: 'user', stored: 'output.brutoPorDefecto' },
  pdf: { scope: 'issuer', stored: 'pdf' },
  pdfCarpeta: { scope: 'issuer', stored: 'pdfCarpeta' },
  /** Una cuenta de `cuentas`, `predeterminada` o `no` (`pdf-account.ts`): nunca un CBU suelto. */
  pdfCuenta: { scope: 'issuer', stored: 'pdfCuenta' },
  pdfNavegador: { scope: 'issuer', stored: 'pdfNavegador' },
  puntoVenta: { scope: 'issuer', stored: 'puntoVentaPorDefecto' },
  ticketPath: { scope: 'issuer', stored: 'ticketPath' },
  verificarFce: { scope: 'issuer', stored: 'verificarFce' },
  consultarPadron: { scope: 'issuer', stored: 'consultarPadron' },
  'asistente.comandoEquivalente': { scope: 'user', stored: 'asistente.comandoEquivalente' },
  'asistente.ofrecerGuardarCliente': { scope: 'user', stored: 'asistente.ofrecerGuardarCliente' },
  copias: { scope: 'user', stored: 'copias' },
  'email.servidor': { scope: 'issuer', stored: 'email.servidor' },
  'email.puerto': { scope: 'issuer', stored: 'email.puerto' },
  'email.usuario': { scope: 'issuer', stored: 'email.usuario' },
  /** La ruta del archivo con la contraseña: la contraseña nunca va en la config. */
  'email.claveArchivo': { scope: 'issuer', stored: 'email.claveArchivo' },
  'email.remitente': { scope: 'issuer', stored: 'email.remitente' },
  'email.asunto': { scope: 'issuer', stored: 'email.asunto' },
  'email.cuerpo': { scope: 'issuer', stored: 'email.cuerpo' },
  'email.copia': { scope: 'issuer', stored: 'email.copia' },
  tema: { scope: 'user', stored: 'tema' },
  'mcp.confirmacion': { scope: 'user', stored: 'mcp.confirmacion' },
  'whatsapp.mensaje': { scope: 'issuer', stored: 'whatsapp.mensaje' },
  'monotributo.avisos': { scope: 'issuer', stored: 'monotributo.avisos' },
} as const satisfies Record<string, ScopedKeyRow>;

export type ConfigPublicKey = keyof typeof CONFIG_KEY_TABLE;

/** Lo que guarda `cuenta`, cada uno en su clave del archivo. Como claves de `config establecer` están deprecadas. */
export type AccountStoredKey = 'aliasCbu' | 'cbu';

/** La lista de cuentas bancarias, que también guarda `cuenta` (`bank-accounts.ts`). */
type AccountListKey = 'cuentas';

type StoredKey = AccountListKey | AccountStoredKey | (typeof CONFIG_KEY_TABLE)[ConfigPublicKey]['stored'];

/** Datos del esquema sin clave pública a propósito: `comprobantesPorLista` está deprecada y solo se lee. */
type StoredWithoutKey = 'comprobantesPorLista';

/** Los datos que no son una clave pública de la tabla, con su lado. */
const OTHER_STORED_SCOPES: Readonly<Record<AccountListKey | AccountStoredKey | StoredWithoutKey, ConfigScope>> = {
  aliasCbu: 'issuer',
  cbu: 'issuer',
  comprobantesPorLista: 'user',
  cuentas: 'issuer',
};

/** El lado de cada dato del `config.json`, por su ruta: la única fuente del reparto con varios CUIT. */
export const STORED_SCOPES: ReadonlyMap<string, ConfigScope> = new Map([
  ...Object.values(CONFIG_KEY_TABLE).map(({ scope, stored }) => [stored, scope] as const),
  ...Object.entries(OTHER_STORED_SCOPES),
]);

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
  'emitir',
  'json',
  'monotributo.avisos',
  'verificarFce',
];

/** Los datos que se guardan con un valor escrito (`cuentas` es una lista y la arma `cuenta`). */
export type ValueConfigKey = Exclude<CanonicalConfigKey, AccountListKey>;

/** Dónde se guarda cada clave en el `config.json`. */
export function storedKeyOf(key: AccountStoredKey | ConfigPublicKey): ValueConfigKey {
  return key === 'aliasCbu' || key === 'cbu' ? key : CONFIG_KEY_TABLE[key].stored;
}
