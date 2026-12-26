import { arcaDateToIsoDate } from '../../lib/dates/arca-date';
import type { VoucherAmount } from '../billed-summary/billed-summary';
import type { BillingExecutionResult } from '../billing/billing.types.internal';
import type { ExportVoucherPayload } from '../export/export.types';
import type { SaleRequest } from '../pending/pending-request';
import { isoDate, text, toCents } from '../vouchers/voucher-record.values';
import type { VoucherRecord } from '../vouchers/voucher-record-store';

/** Un comprobante que se va a emitir, con los nombres de lo guardado, para compararlo o sumarlo con eso. */
export interface VoucherToIssue
  extends
    VoucherAmount,
    Pick<
      VoucherRecord,
      | 'concepto'
      | 'receptorCuitPais'
      | 'receptorDomicilio'
      | 'receptorIdImpositivo'
      | 'receptorNombre'
      | 'receptorNumeroDocumento'
      | 'receptorPais'
      | 'receptorTipoDocumento'
      | 'servicioDesde'
      | 'servicioHasta'
    > {
  /** Su lugar en el lote, desde 1. */
  readonly index: number;
  /** Lo que se va a mandar. */
  readonly request: SaleRequest;
}

export const billingToIssue = (
  { payload, receiver }: Pick<BillingExecutionResult, 'payload' | 'receiver'>,
  index: number,
): VoucherToIssue => ({
  concepto: payload.Concepto,
  cotizacion: String(payload.MonCotiz),
  fecha: arcaDateToIsoDate(payload.CbteFch),
  index,
  moneda: payload.MonId,
  receptorNombre: text(receiver?.name),
  receptorNumeroDocumento: String(payload.DocNro),
  receptorTipoDocumento: payload.DocTipo,
  request: payload,
  servicioDesde: isoDate(payload.FchServDesde),
  servicioHasta: isoDate(payload.FchServHasta),
  tipo: payload.CbteTipo,
  totalCentavos: toCents(payload.ImpTotal),
});

/** La E va siempre de a una. */
export const exportToIssue = (payload: ExportVoucherPayload): VoucherToIssue => ({
  cotizacion: String(payload.Moneda_ctz),
  fecha: arcaDateToIsoDate(payload.Fecha_cbte),
  index: 1,
  moneda: payload.Moneda_Id,
  receptorCuitPais: payload.Cuit_pais_cliente === undefined ? undefined : String(payload.Cuit_pais_cliente),
  receptorDomicilio: text(payload.Domicilio_cliente),
  receptorIdImpositivo: text(payload.Id_impositivo),
  receptorNombre: text(payload.Cliente),
  receptorPais: payload.Dst_cmp,
  request: payload,
  tipo: payload.Cbte_Tipo,
  totalCentavos: toCents(payload.Imp_total),
});
