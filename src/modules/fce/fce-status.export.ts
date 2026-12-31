import { arcaVoucherName } from '../catalog/voucher-types';
import type { ArcliEnvironment } from '../config/config.schemas';
import { signedCents } from '../period-vouchers/period-vouchers';
import { orNull } from '../period-vouchers/period-vouchers.export';
import { voucherShortcutByArcaType } from '../vouchers/voucher-fetch-command';
import { fromCents } from '../vouchers/voucher-record.values';

import { FCE_REGISTRY_STATE_WORDS } from './fce-registry';
import type { FceStatusListing } from './fce-status';

/** El `--json` de `arcli fce estado`. Sin el CBU ni el alias, que ARCA también manda. */
export function serializeFceStatus(
  { query, vouchers }: FceStatusListing,
  { cuit, environment }: { readonly cuit: number; readonly environment: ArcliEnvironment },
): object {
  const { periodo, rol } = query;

  return {
    comprobantes: vouchers.map((voucher) => ({
      aceptacion: orNull(voucher.aceptacion),
      atajo: orNull(voucherShortcutByArcaType(voucher.tipo)),
      comprobante: arcaVoucherName(voucher.tipo),
      contestarHasta: orNull(voucher.contestarHasta),
      [rol === 'emisor' ? 'receptor' : 'emisor']: {
        cuit: voucher.contraparte.cuit,
        nombre: orNull(voucher.contraparte.nombre),
      },
      estado: FCE_REGISTRY_STATE_WORDS[voucher.estado],
      estadoDesde: voucher.estadoDesde,
      fecha: voucher.fecha,
      moneda: voucher.moneda,
      numero: voucher.numero,
      puntoVenta: voucher.puntoVenta,
      tipoArca: voucher.tipo,
      total: fromCents(signedCents(voucher.tipo, voucher.totalCentavos)),
    })),
    cuit: String(cuit),
    entorno: environment,
    filtros: {
      cuit: orNull(query.cuit),
      estado: query.estado === undefined ? null : FCE_REGISTRY_STATE_WORDS[query.estado],
    },
    periodo: { desde: periodo.desde, hasta: periodo.hasta },
    recibidas: rol === 'receptor',
  };
}
