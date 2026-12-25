import Big from 'big.js';

import { AppError } from '../../lib/errors/app-error';
import type { ErrorCode } from '../../lib/errors/error-codes';
import { errorText } from '../../lib/files/file-error';
import { BILLING_IVA_RATES, documentTypeFromCode, ivaRateFactor } from '../catalog/arca-codes';
import type { BillingDocumentType, BillingIvaRate } from '../catalog/voucher-values';

/** Un comprobante asociado (`CbtesAsoc`): el que ajusta una nota. */
export interface IssuedAssociatedVoucher {
  readonly arcaType: number;
  /** CUIT del emisor del asociado; ARCA lo devuelve como texto. */
  readonly cuit?: string;
  readonly date?: string;
  readonly number: number;
  readonly pointOfSale: number;
}

/** Una alicuota de IVA (`Iva.AlicIva`), con el codigo de ARCA (`5` es 21%). */
export interface IssuedIvaAliquot {
  readonly amount: number;
  readonly base: number;
  readonly id: number;
}

/** Un tributo (`Tributos.Tributo`). */
export interface IssuedTax {
  readonly amount: number;
  readonly base: number;
  readonly description?: string;
  readonly id: number;
  readonly rate: number;
}

/** Un dato opcional (`Opcionales.Opcional`): en FCE, CBU, alias, transferencia o anulacion. */
export interface IssuedOptional {
  readonly id: string;
  readonly value: string;
}

/** Comprobante ya emitido, tal como lo devuelve ARCA (FECompConsultar). Fechas en formato yyyymmdd. */
export interface IssuedVoucher {
  readonly associatedPeriod?: { readonly from: string; readonly to: string };
  readonly associatedVouchers?: readonly IssuedAssociatedVoucher[];
  readonly cae?: string;
  readonly caeExpiration?: string;
  readonly concept?: number;
  readonly currency?: string;
  readonly date: string;
  readonly documentNumber: number;
  readonly documentTypeCode: number;
  /**
   * `EmisionTipo` de FECompConsultar (WSFEv1): autorizado con `CAE` o con `CAEA`. Sin definir si ARCA no lo informa o
   * informa otra cosa. Solo lo autorizado con CAE se guarda en esta computadora (LIBRO-1, decisión 3).
   */
  readonly emissionType?: 'CAE' | 'CAEA';
  readonly exchangeRate?: number;
  readonly exemptAmount?: number;
  readonly ivaAliquots?: readonly IssuedIvaAliquot[];
  readonly ivaAmount: number;
  readonly netAmount: number;
  readonly number: number;
  readonly observations?: readonly string[];
  readonly optionals?: readonly IssuedOptional[];
  readonly paymentDueDate?: string;
  readonly receiverIvaConditionCode?: number;
  /**
   * La razón social del receptor. ARCA no la informa al consultar: solo la tiene lo guardado en esta computadora (al
   * emitir, del padrón o de `--receptor-nombre`). No va en el `--json`.
   */
  readonly receiverName?: string;
  readonly result?: string;
  /** `CanMisMonExt`: `true` si se cobra en la misma moneda extranjera; `undefined` si ARCA no lo informa. */
  readonly sameCurrency?: boolean;
  readonly serviceFrom?: string;
  readonly serviceTo?: string;
  readonly taxes?: readonly IssuedTax[];
  readonly taxesAmount?: number;
  readonly total: number;
  /**
   * Los datos que ARCA no informó y el gateway completó (documento 99 número 0, importes en 0): para comparar no son
   * lo mismo que un 0 informado. Sin definir si vinieron todos.
   */
  readonly uninformed?: ReadonlyArray<
    | 'documentNumber'
    | 'documentTypeCode'
    | 'exemptAmount'
    | 'ivaAmount'
    | 'netAmount'
    | 'taxesAmount'
    | 'total'
    | 'untaxedAmount'
  >;
  /** Solo en los que no se pudieron leer (`UnreadableVoucher`). */
  readonly unreadable?: undefined;
  readonly untaxedAmount?: number;
}

/** Lo que se sabe de un comprobante que existe (vino con su numero y su CAE) y no se pudo leer. */
export interface ExistingVoucher {
  readonly cae: string;
  readonly number: number;
}

export interface UnreadableVoucher extends ExistingVoucher {
  readonly unreadable: true;
}

/** Un comprobante de una lista, de wsfe o de wsfex: leido, o que existe y no se pudo leer. */
export type ListedVoucher<T> = T | UnreadableVoucher;

/** ARCA contesto la consulta de un comprobante y no se sabe si existe. `reason` es el motivo solo, para otra frase. */
export class VoucherQueryError extends AppError {
  declare public readonly details: Record<string, unknown>;
  declare public readonly suggestion: string;
  /** Existe, pero no se entiende: una lista no falla entera. Sin definir, no se sabe si existe. */
  public readonly existing?: ExistingVoucher;

  public constructor(
    message: string,
    details: Record<string, unknown>,
    suggestion: string,
    public readonly reason: string,
    options: {
      readonly cause?: unknown;
      /** La `E` sale con `ARCA_EXPORT_ERROR` si ARCA contesta con un error: el codigo es contrato (ARQ-22). */
      readonly code?: ErrorCode;
      readonly existing?: ExistingVoucher;
    } = {},
  ) {
    super(message, { cause: options.cause, code: options.code ?? 'ARCA_VOUCHER_QUERY_ERROR', details, suggestion });
    this.name = 'VoucherQueryError';
    this.existing = options.existing;
  }

  public get exists(): boolean {
    return this.existing !== undefined;
  }
}

/** El motivo de un fallo de ARCA, para otra frase. */
export function reasonOf(error: unknown): string {
  if (error instanceof VoucherQueryError) {
    return error.reason;
  }

  return error instanceof Error ? errorText(error) : 'error desconocido';
}

/** ARCA contesto con un error. `voucher`, como va en la frase: `el comprobante 00003-00000012`. */
export function voucherQueryErrorMessage(voucher: string, reason: string): string {
  return `ARCA devolvió un error al consultar ${voucher} y no se sabe si existe: ${reason}`;
}

export interface VoucherHistoryGateway {
  getLastNumber(pointOfSale: number, voucherType: number): Promise<number>;
  /** `undefined` solo si ARCA dice que no existe; si contesta otra cosa, falla con `VoucherQueryError`. */
  getVoucher(number: number, pointOfSale: number, voucherType: number): Promise<IssuedVoucher | undefined>;
}

/** Cuantos comprobantes listar si no se pide otra cantidad; se cambia con `config.filasPorLista`. */
export const RECENT_VOUCHERS_LIMIT = 15;
export const MAX_RECENT_VOUCHERS = 50;

export function resolveDocumentType(code: number): BillingDocumentType | undefined {
  return documentTypeFromCode(code);
}

/** Medio centavo: lo más lejos que puede quedar un IVA redondeado a centavos de la cuenta exacta. */
const HALF_CENT = new Big('0.005');

/**
 * ARCA no devuelve la alicuota de la factura; se deduce del neto y el IVA. Una tasa coincide si el IVA sale de
 * redondear a centavos el neto por la tasa: a medio centavo o menos de la cuenta exacta. La cuenta va en decimal
 * exacto (Big), no en punto flotante, y en el medio centavo justo vale para los dos lados, porque quien emitio pudo
 * redondear para arriba (como ARCLI) o para abajo. Con montos chicos la proporcion IVA / neto se aleja de la tasa por
 * el redondeo; si coinciden varias, gana la mas cercana a esa proporcion (empate: la primera de la tabla).
 */
export function inferIvaRate(netAmount: number, ivaAmount: number): BillingIvaRate | undefined {
  if (!(netAmount > 0) || !Number.isFinite(netAmount) || !Number.isFinite(ivaAmount)) {
    return undefined;
  }

  const net = new Big(netAmount);
  const iva = new Big(ivaAmount).round(2, Big.roundHalfUp);
  const ratio = iva.div(net);
  const factor = (rate: BillingIvaRate) => new Big(ivaRateFactor(rate));
  const matches = BILLING_IVA_RATES.filter((rate) => net.times(factor(rate)).minus(iva).abs().lte(HALF_CENT));

  return matches.reduce<BillingIvaRate | undefined>(
    (best, candidate) =>
      !best || factor(candidate).minus(ratio).abs().lt(factor(best).minus(ratio).abs()) ? candidate : best,
    undefined,
  );
}

export interface ListVouchersOptions {
  readonly concurrency?: number;
}

/** Los numeros de una lista desde `fromNumber` hacia atras (incluido), sin pasar del 1. */
export function recentVoucherNumbers(fromNumber: number, limit = RECENT_VOUCHERS_LIMIT): number[] {
  return Array.from({ length: Math.max(0, Math.min(limit, fromNumber)) }, (_, index) => fromNumber - index);
}

/**
 * Pide esos numeros y devuelve uno por numero, en el mismo orden: `undefined` si no existe, `UnreadableVoucher` si no
 * se entiende y, si no se sabe si uno existe, falla la lista.
 */
export async function fetchVoucherNumbers<T extends { readonly unreadable?: undefined }>(
  numbers: readonly number[],
  fetch: (number: number) => Promise<T | null | undefined>,
  options: Pick<ListVouchersOptions, 'concurrency'> = {},
): Promise<Array<ListedVoucher<T> | undefined>> {
  const concurrency = options.concurrency ?? 4;
  const vouchers: Array<ListedVoucher<T> | undefined> = [];
  const orUnreadable = (error: unknown): UnreadableVoucher => {
    if (!(error instanceof VoucherQueryError && error.existing)) {
      throw error;
    }

    return { ...error.existing, unreadable: true };
  };

  // Lotes chicos: cada consulta tarda ~0,5 s y no conviene saturar el web service.
  for (let start = 0; start < numbers.length; start += concurrency) {
    const batch = numbers.slice(start, start + concurrency);

    const fetched = await Promise.all(batch.map((number) => fetch(number).catch(orUnreadable)));

    vouchers.push(...fetched.map((voucher) => voucher ?? undefined));
  }

  return vouchers;
}
