import { formatArcaDateAsArgentineDate } from '../../lib/dates/arca-date';
import { InputValidationError } from '../../lib/errors/app-error';
import { toArcaCurrencyCode } from '../billing/currency-codes';

/** Tablas de referencia de ARCA (wsfe) que se pueden consultar con `arcli parametros <tabla>`. */
export const PARAMETER_TABLES = {
  alicuotas: 'Alícuotas de IVA',
  comprobantes: 'Tipos de comprobante',
  conceptos: 'Conceptos',
  documentos: 'Tipos de documento',
  'iva-receptor': 'Condiciones de IVA del receptor',
  monedas: 'Monedas',
  opcionales: 'Datos opcionales',
  'puntos-venta': 'Puntos de venta',
  tributos: 'Tributos',
} as const;

export type ParameterTable = keyof typeof PARAMETER_TABLES;

export const PARAMETER_TABLE_NAMES = Object.keys(PARAMETER_TABLES) as ParameterTable[];

export interface ParameterEntry {
  /** Dato propio de la tabla: clase de comprobante en iva-receptor, "bloqueado" en puntos de venta. */
  readonly detail?: string;
  /**
   * El detalle en texto, si no es el mismo que el del `--json`: `de baja desde 01/03/2025`, cuando en `detalle` va
   * con la fecha de ARCA (`yyyymmdd`).
   */
  readonly detailText?: string;
  readonly description: string;
  readonly id: string;
  /** yyyymmdd; sin definir si no vence. */
  readonly validTo?: string;
}

export interface Quotation {
  readonly currency: string;
  /** yyyymmdd */
  readonly date?: string;
  readonly rate: number;
}

export interface ServerStatus {
  readonly app: string;
  readonly auth: string;
  readonly db: string;
}

export interface SalesPoint {
  readonly blocked: boolean;
  /** yyyymmdd */
  readonly closedOn?: string;
  /** El tipo de emision (`CAE - RECE`): WSFE lo informa siempre; WSFEX no lo trae. */
  readonly emissionType?: string;
  readonly number: number;
}

export interface ParametersGateway {
  getQuotation(currency: string): Promise<Quotation>;
  getSalesPoints(): Promise<SalesPoint[]>;
  getServerStatus(): Promise<ServerStatus>;
  listTable(table: Exclude<ParameterTable, 'puntos-venta'>): Promise<ParameterEntry[]>;
}

export function resolveParameterTable(value: string): ParameterTable {
  const normalized = value.trim().toLowerCase();

  if (normalized in PARAMETER_TABLES) {
    return normalized as ParameterTable;
  }

  throw new InputValidationError(
    `La tabla "${value}" no existe. Usá una de estas: ${PARAMETER_TABLE_NAMES.join(', ')}, o "cotizacion <moneda>".`,
  );
}

/** ARCA devuelve tambien valores dados de baja: solo quedan los vigentes a `today` (yyyymmdd). */
export function filterCurrentEntries(entries: readonly ParameterEntry[], today: string): ParameterEntry[] {
  return entries.filter((entry) => !entry.validTo || entry.validTo >= today);
}

export function salesPointToEntry(point: SalesPoint): ParameterEntry {
  const closed = !point.blocked && point.closedOn;

  return {
    description: point.emissionType ?? '',
    // En el `--json`, `detalle` sigue con la fecha como la manda ARCA; en texto, como en el resto de ARCLI.
    detail: point.blocked ? 'bloqueado' : closed ? `de baja desde ${closed}` : 'habilitado',
    ...(closed ? { detailText: `de baja desde ${formatArcaDateAsArgentineDate(closed)}` } : {}),
    id: String(point.number),
    validTo: point.closedOn,
  };
}

/**
 * Las monedas que tienen cotizacion, para elegir una en el asistente: sin pesos y con el dolar primero, el resto en
 * el orden de ARCA.
 */
export function quotableCurrencies(entries: readonly ParameterEntry[]): ParameterEntry[] {
  const pesos = toArcaCurrencyCode('ARS');
  const dollar = toArcaCurrencyCode('USD');
  const foreign = entries.filter((entry) => entry.id !== pesos);

  return [...foreign.filter((entry) => entry.id === dollar), ...foreign.filter((entry) => entry.id !== dollar)];
}
