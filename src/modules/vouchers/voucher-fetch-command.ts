import { getExportVoucherKindByArcaType } from '../catalog/export-kinds';
import { getVoucherKindByArcaType, isAmbiguousShortcut } from '../catalog/voucher-kind-map';
import type { FacturaA } from '../catalog/voucher-values';

import { MAX_RECENT_VOUCHERS } from './voucher-history';

/** El atajo de `consultar` y `ultimos` de un código de ARCA (`1` → `fa`, `19` → `fe`), de A/B/C o de la E. */
export function voucherShortcutByArcaType(arcaType: number): string | undefined {
  return getVoucherKindByArcaType(arcaType)?.shortcut ?? getExportVoucherKindByArcaType(arcaType)?.shortcut;
}

/** El atajo para los comandos sugeridos (`fa`, `ncb`, `fe`); el código de ARCA si no tiene. */
export function voucherShortcut(tipo: number): string {
  return voucherShortcutByArcaType(tipo) ?? String(tipo);
}

/**
 * El tipo para un comando sugerido: el atajo, o el código de ARCA si el atajo no alcanza para decir cuál es (`51`, y `1`
 * con `emisor.facturaA` configurada).
 */
export function voucherCommandType(tipo: number, facturaA?: FacturaA): string {
  return isAmbiguousShortcut(tipo, facturaA) ? String(tipo) : voucherShortcut(tipo);
}

interface FetchRange {
  /** El primero que hay que traer. */
  readonly from: number;
  /** El último emitido que se conoce: `ultimos` lista desde ahí para atrás. Sin conocerlo, de a uno. */
  readonly latest?: number;
  readonly pointOfSale: number;
  /** El atajo o el código (`voucherCommandType`). */
  readonly shortcut: string;
}

/**
 * El comando que trae de ARCA de `from` en adelante: `ultimos --cantidad` si llega dentro de su máximo, con uno más
 * por si se emitió otro después de `latest`; si no, `consultar` de a uno. Sin el entorno: lo agrega quien lo muestra.
 */
export function fetchRangeCommand({ from, latest, pointOfSale, shortcut }: FetchRange): string {
  const quantity = latest === undefined ? undefined : latest - from + 2;

  return quantity !== undefined && quantity <= MAX_RECENT_VOUCHERS
    ? `arcli ultimos ${shortcut} --pv ${pointOfSale} --cantidad ${quantity}`
    : `arcli consultar ${shortcut} <número> --pv ${pointOfSale}`;
}
