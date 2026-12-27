import { formatArcaDateAsArgentineDate } from '../../lib/dates/arca-date';
import { defined } from '../../lib/objects/defined';
import { isForeignCurrency } from '../../modules/billing/billing.currency';
import type { UnnumberedVoucherRequest } from '../../modules/billing/voucher-request';
import { conceptFromCode, ivaConditionFromCode, ivaRateFromId } from '../../modules/catalog/arca-codes';
import { getVoucherKindByArcaType, isWithheld } from '../../modules/catalog/voucher-kind-map';

import type { VoucherInput } from './voucher-flags';

export type Receiver = Pick<VoucherInput, 'receptorDomicilio' | 'receptorNombre'>;

const dateText = (date: string | undefined) => (date ? formatArcaDateAsArgentineDate(date) : undefined);

/**
 * Lo confirmado, con lo que salió de la fecha, la config, el cliente guardado o el padrón ya escrito: si algo de eso cambia
 * o no contesta al emitir, sale lo que se vio.
 */
export function confirmedVoucher(
  comprobante: VoucherInput,
  solicitud: UnnumberedVoucherRequest,
  fromPadron: Receiver,
): VoucherInput {
  const { comprobanteAsociado: associated, mismaMoneda, periodoAsociado: period } = comprobante;
  const isForeign = isForeignCurrency({ currencyCode: solicitud.MonId });
  const [rate] = solicitud.Iva ?? [];
  const [sent] = solicitud.CbtesAsoc ?? [];

  return defined<VoucherInput>({
    ...comprobante,
    ...fromPadron,
    // Con `alicuotas`, cada una ya está escrita. La C no informa IVA.
    alicuotaIva: rate && !comprobante.alicuotas ? ivaRateFromId(rate.Id) : comprobante.alicuotaIva,
    codigoMoneda: solicitud.MonId,
    comprobanteAsociado:
      associated &&
      defined({
        ...associated,
        fecha: associated.fecha && (dateText(sent?.CbteFch) ?? associated.fecha),
        tipo: sent && isWithheld(getVoucherKindByArcaType(sent.Tipo)) ? sent.Tipo : associated.tipo,
      }),
    concepto: conceptFromCode(solicitud.Concepto),
    // Con la misma moneda la pone ARCA, según la fecha.
    cotizacionMoneda: isForeign && !mismaMoneda ? solicitud.MonCotiz : comprobante.cotizacionMoneda,
    dia: undefined,
    fechaComprobante: dateText(solicitud.CbteFch),
    ivaReceptor: ivaConditionFromCode(solicitud.CondicionIVAReceptorId) ?? comprobante.ivaReceptor,
    periodoAsociado:
      period && solicitud.PeriodoAsoc
        ? { desde: dateText(solicitud.PeriodoAsoc.FchDesde), hasta: dateText(solicitud.PeriodoAsoc.FchHasta) }
        : period,
    puntoVenta: solicitud.PtoVta,
    servicioDesde: dateText(solicitud.FchServDesde),
    servicioHasta: dateText(solicitud.FchServHasta),
    vencimientoPago: dateText(solicitud.FchVtoPago),
  });
}

/**
 * Lo mismo, para programarlo. Las fechas van como se escribieron: se cuentan desde el día en que sale, que ya está fijo, y
 * así queda guardado igual que con el comando.
 */
export const scheduledVoucher = (
  ...[comprobante, solicitud, fromPadron]: Parameters<typeof confirmedVoucher>
): VoucherInput =>
  defined<VoucherInput>({
    ...confirmedVoucher(comprobante, solicitud, fromPadron),
    dia: comprobante.dia,
    fechaComprobante: undefined,
    servicioDesde: comprobante.servicioDesde,
    servicioHasta: comprobante.servicioHasta,
    vencimientoPago: comprobante.vencimientoPago,
  });
