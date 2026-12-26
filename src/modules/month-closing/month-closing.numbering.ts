import { isPromptCancellation } from '../../lib/errors/prompt-cancellation';
import { type AskedNumbers, askLastNumbers, C_TYPES, numberingGaps } from '../billed-summary/billed-summary.numbering';
import type { BilledSummaryInput, SummaryArca, SummaryGap } from '../billed-summary/billed-summary.types';
import { isMonotributoIvaCondition } from '../catalog/arca-codes';
import { VOUCHER_KIND_MAP, voucherKindsOf } from '../catalog/voucher-kind-map';
import { isExportVoucherType } from '../catalog/voucher-types';
import type { BillingIvaCondition } from '../catalog/voucher-values';
import { padronFailureParts } from '../padron/padron';
import type { LocalLookupReport } from '../vouchers/voucher-lookup';
import { failureOf, isLasting } from '../vouchers/voucher-record-saving';
import type { LastNumber, VoucherRecordStore } from '../vouchers/voucher-record-store';
import type { VoucherDateRange } from '../vouchers/voucher-series';

import type { NumberingCheck } from './month-closing.types';

/*
 * Que no falte ningún número del mes, con la misma comprobación de `arcli resumen`: el último de cada tipo y punto de
 * venta se le pregunta a ARCA ahora. Acá, además, se anota, como hace `arcli ultimos`: el Libro IVA lo necesita para dar
 * el mes por completo.
 */

/** Los A y los B, con los A sujetos a retención, que ARCA numera aparte. */
const AB_TYPES: readonly number[] = Object.values(VOUCHER_KIND_MAP)
  .filter(({ letter }) => letter !== 'c')
  .flatMap(({ shortcut }) => voucherKindsOf(shortcut))
  .map(({ arcaType }) => arcaType);

/** Los que puede emitir quien factura con esa condición; sin saberla, todos. Lo guardado se pregunta siempre. */
function typesOf(condition: BillingIvaCondition | undefined): readonly number[] {
  if (condition === undefined) {
    return [...AB_TYPES, ...C_TYPES];
  }

  return isMonotributoIvaCondition(condition) || condition === 'sujeto-exento' ? C_TYPES : AB_TYPES;
}

export interface CheckMonthNumberingInput extends Pick<BilledSummaryInput, 'environment' | 'facturaA' | 'now'> {
  readonly issuerIvaCondition?: BillingIvaCondition;
  /** Puede fallar (sin certificado, por ejemplo): entonces se mira solo lo guardado. */
  readonly openArca: () => SummaryArca;
  readonly periodo: VoucherDateRange;
  /** El comando que repite el cierre. */
  readonly retry: string;
  readonly store: Pick<VoucherRecordStore, 'findByNumbers' | 'readPeriod' | 'recordLastNumber'>;
}

export async function checkMonthNumbering(input: CheckMonthNumberingInput): Promise<NumberingCheck> {
  const { openArca, periodo, retry, store } = input;
  // La base antes que ARCA: si en el medio se emite otro, ARCA dice un número más y se ve que falta.
  const saved = await store.readPeriod(periodo.desde, periodo.hasta);
  let arca: SummaryArca;

  try {
    arca = openArca();
  } catch (error) {
    if (isPromptCancellation(error)) {
      throw error;
    }

    const known: AskedNumbers = { gaps: [], lastNumbers: saved.lastNumbers, web: [] };

    return {
      faltantes: await numberingGaps(input, saved, periodo, known),
      local: {},
      sinArca: padronFailureParts(error).reason,
    };
  }

  const asked = await askLastNumbers({ ...input, arca }, saved, retry, typesOf(input.issuerIvaCondition));
  const missing = await numberingGaps(input, saved, periodo, asked);

  return {
    // Si ARCA no dio el último de una serie, ya está dicho: "puede haber más" es lo mismo, con el mismo comando.
    faltantes: [
      ...asked.gaps,
      ...missing.filter((gap) => gap.hasta !== undefined || !asked.gaps.some((failed) => isSameSeries(failed, gap))),
    ],
    local: await recordAll(store, asked.lastNumbers),
  };
}

/** Sin punto de venta, falló la lista de todo un servicio: con `tipo`, el de la E. */
const isSameSeries = (failed: SummaryGap, gap: SummaryGap): boolean =>
  failed.puntoVenta === undefined
    ? (failed.tipo !== undefined) === (gap.tipo !== undefined && isExportVoucherType(gap.tipo))
    : failed.puntoVenta === gap.puntoVenta && (failed.tipo === undefined || failed.tipo === gap.tipo);

/** Un 0 no se anota: esa serie no se usa. Que no se puedan anotar no frena el cierre: se avisa. */
async function recordAll(
  store: Pick<VoucherRecordStore, 'recordLastNumber'>,
  lastNumbers: readonly LastNumber[],
): Promise<LocalLookupReport> {
  let report: LocalLookupReport = {};

  for (const { numero, puntoVenta, tipo } of lastNumbers.filter((last) => last.numero > 0)) {
    try {
      report = { ...(await store.recordLastNumber(tipo, puntoVenta, numero)), ...report };
    } catch (error) {
      const { reason } = failureOf(error);

      report = { ...report, saveFailed: reason };

      if (isLasting(reason)) {
        break;
      }
    }
  }

  return report;
}
