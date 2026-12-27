import { parseFullArgentineDateAsArcaDate } from '../../lib/dates/arca-date';
import { EXPORT_VOUCHER_KIND } from '../catalog/export-kinds';
import { voucherKindsOf } from '../catalog/voucher-kind-map';
import { voucherKindOfType } from '../catalog/voucher-types';
import { isoDate } from '../vouchers/voucher-record.values';

import type { StoredPending } from './pending-store';

/** El comprobante que ajusta una nota. Sin enviar, puede no saberse si es el A común o el sujeto a retención. */
interface AssociatedVoucher {
  readonly atajo: string | null;
  readonly numero: number;
  readonly puntoVenta: number;
  readonly tipoArca: number | null;
}

const byType = (tipoArca: number, puntoVenta: number, numero: number): AssociatedVoucher => ({
  atajo: voucherKindOfType(tipoArca)?.shortcut ?? null,
  numero,
  puntoVenta,
  tipoArca,
});

interface PendingAssociated {
  readonly comprobantesAsociados: readonly AssociatedVoucher[];
  /** `YYYY-MM-DD`. */
  readonly periodoAsociado: { readonly desde: string | null; readonly hasta: string | null } | null;
}

function associatedVouchers({ entrada, puntoVenta, servicio, solicitud }: StoredPending): AssociatedVoucher[] {
  if (solicitud) {
    return 'CbteTipo' in solicitud
      ? (solicitud.CbtesAsoc ?? []).map(({ Nro, PtoVta, Tipo }) => byType(Tipo, PtoVta, Nro))
      : (solicitud.Cmps_asoc?.Cmp_asoc ?? []).map(({ Cbte_nro, Cbte_punto_vta, Cbte_tipo }) =>
          byType(Cbte_tipo, Cbte_punto_vta, Cbte_nro),
        );
  }

  const { atajo, numero, puntoVenta: own = puntoVenta, tipo } = entrada?.comprobanteAsociado ?? {};

  if (numero === undefined) {
    return [];
  }

  if (tipo !== undefined || servicio === 'wsfex') {
    return [byType(tipo ?? EXPORT_VOUCHER_KIND.arcaType, own, numero)];
  }

  const [kind, other] = voucherKindsOf(atajo);

  return [{ atajo: atajo ?? null, numero, puntoVenta: own, tipoArca: kind && !other ? kind.arcaType : null }];
}

function associatedPeriod({ entrada, solicitud }: StoredPending): PendingAssociated['periodoAsociado'] {
  const toIso = (date: string | undefined) => isoDate(date && parseFullArgentineDateAsArcaDate(date)) ?? null;

  if (solicitud) {
    const period = 'PeriodoAsoc' in solicitud ? solicitud.PeriodoAsoc : undefined;

    return period ? { desde: isoDate(period.FchDesde) ?? null, hasta: isoDate(period.FchHasta) ?? null } : null;
  }

  const period = entrada && 'periodoAsociado' in entrada ? entrada.periodoAsociado : undefined;

  return period ? { desde: toIso(period.desde), hasta: toIso(period.hasta) } : null;
}

/** Sobre qué va una nota pendiente: sale de la solicitud o, si nunca se mandó, de lo que se cargó. */
export const pendingAssociated = (pending: StoredPending): PendingAssociated => ({
  comprobantesAsociados: associatedVouchers(pending),
  periodoAsociado: associatedPeriod(pending),
});
