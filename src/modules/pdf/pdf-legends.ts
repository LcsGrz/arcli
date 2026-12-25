import { formatArgentineAmountWithCents } from '../../lib/numbers/argentine-amount';
import type { BillingExecutionResult } from '../billing/billing.types.internal';
import { isMonotributoIvaCondition, ivaConditionCode } from '../catalog/arca-codes';
import { ARCA_DOLLAR_CODE, ARCA_LOCAL_CURRENCY_CODE, toIsoCurrencyCode } from '../catalog/currency-codes';
import { billingIvaConditionSchema } from '../catalog/voucher-values';

/** RG 5614 (Ley 27.743): titulo y datos del regimen de transparencia fiscal, en comprobantes a consumidor final. */
const TRANSPARENCY_TITLE = 'Régimen de Transparencia Fiscal al Consumidor (Ley 27.743)';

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
export const INFORMED_CBU_LEGEND = 'PAGO EN CBU INFORMADA';

const MONOTRIBUTO_CONDITION_CODES: ReadonlySet<number> = new Set(
  billingIvaConditionSchema.options.filter(isMonotributoIvaCondition).map(ivaConditionCode),
);

/** ARCA tiene dos códigos para el dólar: `DOL` y `002` ("Dólar libre EEUU"), que no tiene ISO en la lista de ARCLI. */
const DOLLAR_CODES: ReadonlySet<string> = new Set([ARCA_DOLLAR_CODE, '002']);

/** La moneda como en el resto del PDF (`currencySymbol` de `@arcli/pdf`): `$`, `US$` o el código ISO. */
function formatAmount(value: number, currency: string): string {
  const symbol =
    currency === ARCA_LOCAL_CURRENCY_CODE ? '$' : DOLLAR_CODES.has(currency) ? 'US$' : toIsoCurrencyCode(currency);

  return `${symbol} ${formatArgentineAmountWithCents(value)}`;
}

/**
 * Leyendas que la normativa exige en el comprobante y `@arcli/pdf` no arma solo.
 * Van en texto plano: el PDF las muestra como observaciones, debajo del CAE.
 */
export function buildPdfLegends(result: BillingExecutionResult): string | undefined {
  const { payload, voucherKind } = result;

  if (voucherKind.letter === 'b') {
    // arcli no informa tributos: no hay impuestos internos ni otros nacionales indirectos que mostrar.
    return [
      TRANSPARENCY_TITLE,
      `IVA Contenido: ${formatAmount(payload.ImpIVA, payload.MonId)}`,
      `Otros Impuestos Nacionales Indirectos: ${formatAmount(0, payload.MonId)}`,
    ].join(' · ');
  }

  if (voucherKind.letter === 'a' && MONOTRIBUTO_CONDITION_CODES.has(payload.CondicionIVAReceptorId)) {
    return MONOTRIBUTO_CREDIT_LEGEND;
  }

  return undefined;
}
