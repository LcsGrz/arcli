import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { AppError, InputValidationError } from '../../lib/errors/app-error';
import { describeInvalidInput } from '../../lib/errors/input-issue';
import { isPositiveInteger, parseStrictInteger, POSITIVE_INTEGER_REASON } from '../../lib/numbers/strict-integer';
import { INVALID_POINT_OF_SALE_MESSAGE } from '../billing/billing.schemas';
import { EXPORT_VOUCHER_KINDS, type ExportVoucherKind, getExportVoucherKindByShortcut } from '../catalog/export-kinds';
import type { VoucherKindDefinition } from '../catalog/voucher-kind.types';
import { getVoucherKindByShortcut, VOUCHER_SHORTCUTS } from '../catalog/voucher-kind-map';
import { formatSavedVoucher, formatVoucherWithArticle } from '../catalog/voucher-names';
import { type ArcliEnvironment, formatEnvironmentLabel, MISSING_POINT_OF_SALE_MESSAGE } from '../config/config.schemas';
import type { ExportGateway } from '../export/export.gateway';
import type { ExportIssuedVoucher } from '../export/export.types';

import {
  type IssuedVoucher,
  type ListedVoucher,
  MAX_RECENT_VOUCHERS,
  type VoucherHistoryGateway,
} from './voucher-history';
import { formatVoucherNumber } from './voucher-number';
import type { VoucherRecord } from './voucher-record-store';

/** A, B, C, FCE y recibos se consultan por wsfe. */
interface WsfeVoucher {
  readonly service: 'wsfe';
  readonly voucherKind: VoucherKindDefinition;
}

/** La E y sus notas, por wsfex. */
interface WsfexVoucher {
  readonly service: 'wsfex';
  readonly voucherKind: ExportVoucherKind;
}

interface VoucherScope {
  readonly environment: ArcliEnvironment;
  readonly pointOfSale: number;
}

export type QueryableVoucher = WsfeVoucher | WsfexVoucher;

/** El tipo con el gateway de su servicio. */
export type VoucherSource =
  | (WsfeVoucher & { readonly gateway: VoucherHistoryGateway })
  | (WsfexVoucher & { readonly gateway: Pick<ExportGateway, 'getLastVoucherNumber' | 'getVoucher'> });

export type VoucherList =
  | (VoucherScope & WsfeVoucher & { readonly vouchers: ReadonlyArray<ListedVoucher<IssuedVoucher>> })
  | (VoucherScope & WsfexVoucher & { readonly vouchers: ReadonlyArray<ListedVoucher<ExportIssuedVoucher>> });

export type VoucherDetail =
  | (VoucherScope & WsfeVoucher & { readonly voucher: IssuedVoucher })
  | (VoucherScope & WsfexVoucher & { readonly voucher: ExportIssuedVoucher });

/** El tipo de un atajo (`fb`, `nca`, `fe`), sin importar mayusculas ni espacios. */
export function resolveQueryableVoucher(shortcut: string): QueryableVoucher {
  const normalized = shortcut.trim().toLowerCase();
  const voucherKind = getVoucherKindByShortcut(normalized);

  if (voucherKind) {
    return { service: 'wsfe', voucherKind };
  }

  const exportKind = getExportVoucherKindByShortcut(normalized);

  if (exportKind) {
    return { service: 'wsfex', voucherKind: exportKind };
  }

  throw new InputValidationError(
    `El tipo "${shortcut}" no es válido. Usá un atajo: ${[...VOUCHER_SHORTCUTS, ...EXPORT_VOUCHER_KINDS.map((kind) => kind.shortcut)].join(', ')}.`,
  );
}

/** Cuantos listar. Sin pedir una cantidad no hay nada que validar: la decide la config. */
export function validateVoucherQuantity(quantity: number | undefined): void {
  if (quantity !== undefined && (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_RECENT_VOUCHERS)) {
    throw new InputValidationError(`\`--cantidad\` tiene que ser un número entre 1 y ${MAX_RECENT_VOUCHERS}.`);
  }
}

export function parseQueriedNumber(raw: string): number {
  const number = parseStrictInteger(raw);

  if (!isPositiveInteger(number)) {
    throw new InputValidationError(describeInvalidInput('El número', POSITIVE_INTEGER_REASON, raw));
  }

  return number;
}

/** El punto de venta pedido o, si no, el de la config. */
export function resolveQueryPointOfSale(requested: number | undefined, configured: number | undefined): number {
  const pointOfSale = requested ?? configured;

  if (pointOfSale === undefined) {
    throw new InputValidationError(MISSING_POINT_OF_SALE_MESSAGE);
  }

  if (!Number.isInteger(pointOfSale) || pointOfSale <= 0) {
    throw new InputValidationError(INVALID_POINT_OF_SALE_MESSAGE);
  }

  return pointOfSale;
}

/** Un comprobante emitido, o `undefined` si ARCA dice que no existe. */
export async function findVoucher(
  source: VoucherSource,
  { environment, number, pointOfSale }: VoucherScope & { readonly number: number },
): Promise<VoucherDetail | undefined> {
  if (source.service === 'wsfex') {
    const { gateway, service, voucherKind } = source;
    const voucher = await gateway.getVoucher({ arcaType: voucherKind.arcaType, number, pointOfSale });

    return voucher ? { environment, pointOfSale, service, voucher, voucherKind } : undefined;
  }

  const { gateway, service, voucherKind } = source;
  const voucher = await gateway.getVoucher(number, pointOfSale, voucherKind.arcaType);

  return voucher ? { environment, pointOfSale, service, voucher, voucherKind } : undefined;
}

/**
 * `VOUCHER_NOT_FOUND`: ARCA dice que no existe (`findVoucher` dio `undefined`). Con `saved`, lo guardado que no alcanza
 * para contestar: `No existe` haría creer que no es válido. El motivo no se sabe y no se dice.
 */
export function voucherNotFoundError(
  voucher: Pick<VoucherSource, 'voucherKind'>,
  { environment, number, pointOfSale }: VoucherScope & { readonly number: number },
  saved?: Pick<VoucherRecord, 'fecha'>,
): AppError {
  const label = formatVoucherNumber(pointOfSale, number);

  if (saved) {
    const { shortcut } = voucher.voucherKind;

    return new AppError(
      `${formatSavedVoucher(voucher.voucherKind, label)}, pero ARCA (${formatEnvironmentLabel(environment)}) no da su detalle.`,
      {
        code: 'VOUCHER_NOT_FOUND',
        // Con el entorno, porque el de la config puede ser otro.
        suggestion: `Lo guardado se ve con \`arcli comprobantes ${shortcut} --periodo ${formatArgentineDate(saved.fecha)} --pv ${pointOfSale} --${environment}\`.`,
      },
    );
  }

  return new AppError(
    `No existe ${formatVoucherWithArticle(voucher.voucherKind)} N° ${label} en ARCA (${formatEnvironmentLabel(environment)}).`,
    { code: 'VOUCHER_NOT_FOUND' },
  );
}
