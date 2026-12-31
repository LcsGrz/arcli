import type { BillingExecutionResult } from '../billing/billing.types.internal';
import { isMonotributoIvaCondition, ivaConditionCode } from '../catalog/arca-codes';
import type { VoucherKindDefinition } from '../catalog/voucher-kind.types';
import { isWithheld } from '../catalog/voucher-kind-map';
import { billingIvaConditionSchema, type FacturaA } from '../catalog/voucher-values';

import type { InvoicePdfData } from './pdf.types';

/** RG 5003 (RG 1415, art. 15, inc. a): comprobante A a un sujeto adherido al monotributo. */
const MONOTRIBUTO_CREDIT_LEGEND =
  'El crédito fiscal discriminado en el presente comprobante, sólo podrá ser computado a efectos del Régimen de Sostenimiento e Inclusión Fiscal para Pequeños Contribuyentes de la Ley Nº 27.618';

/** Leyenda de IVA de la factura de exportacion E, con el mismo texto que la E de Comprobantes en linea. */
export const EXPORT_IVA_LEGEND = 'IVA EXENTO OPERACIÓN DE EXPORTACIÓN';

/**
 * RG 5762/2025, art. 21: junto a la letra, en los A de quien los emite con pago en CBU informada. Alcanza a facturas,
 * notas y recibos (RG 5782/2025, art. 3) y a la FCE A (RG 4367, art. 3); la norma no nombra las notas FCE A, que van por
 * ser clase A. ARCA no informa a quién le corresponde ni rechaza si falta: sale de la config.
 */
const INFORMED_CBU_LEGEND = 'PAGO EN CBU INFORMADA';

/** RG 5762/2025, art. 10: junto a la letra, en los A sujetos a retención. */
const WITHHELD_LEGEND = 'OPERACIÓN SUJETA A RETENCIÓN';

/** La leyenda junto a la letra, una sola: la de la retención sale del código; la del CBU, de la config. */
export function voucherLetterLegend(
  voucherKind: VoucherKindDefinition,
  facturaA: FacturaA | undefined,
): string | undefined {
  if (isWithheld(voucherKind)) {
    return WITHHELD_LEGEND;
  }

  return voucherKind.letter === 'a' && facturaA === 'cbu-informada' ? INFORMED_CBU_LEGEND : undefined;
}

const MONOTRIBUTO_CONDITION_CODES: ReadonlySet<number> = new Set(
  billingIvaConditionSchema.options.filter(isMonotributoIvaCondition).map(ivaConditionCode),
);

/** Las leyendas que la normativa exige en el comprobante y `@arcli/pdf` dibuja si vienen: no deduce a quién le tocan. */
export function buildPdfLegends({
  payload,
  voucherKind,
}: BillingExecutionResult): Pick<InvoicePdfData, 'leyendas' | 'transparenciaFiscal'> {
  if (voucherKind.letter === 'b') {
    // RG 5614 (Ley 27.743). arcli no informa tributos: no hay impuestos internos ni otros nacionales indirectos.
    return { transparenciaFiscal: { ivaContenido: payload.ImpIVA, otrosImpuestosNacionalesIndirectos: 0 } };
  }

  if (voucherKind.letter === 'a' && MONOTRIBUTO_CONDITION_CODES.has(payload.CondicionIVAReceptorId)) {
    return { leyendas: [MONOTRIBUTO_CREDIT_LEGEND] };
  }

  return {};
}
