import { arcaDateToIsoDate } from '../../lib/dates/arca-date';
import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import type { BillingExecutionResult } from '../billing/billing.types.internal';
import { isMonotributoIvaCondition } from '../catalog/arca-codes';
import { formatMoneyLabel } from '../catalog/labels';
import type { ArcliConfig, ArcliEnvironment } from '../config/config.schemas';
import type { ExportVoucherPayload } from '../export/export.types';
import { findMonotributoCategory, type MonotributoCategoryLetter } from '../monotributo/monotributo';
import { currentKnownTable, savedOwnCategory } from '../monotributo/monotributo.service';
import type { MonotributoStore } from '../monotributo/monotributo.store';
import { fromCents, toCents } from '../vouchers/voucher-record.values';
import type { VoucherRecordStore } from '../vouchers/voucher-record-store';

import { signedPesoCents, sumCents, TOP_CATEGORY, type VoucherAmount } from './billed-summary';
import { C_TYPES, E_TYPES } from './billed-summary.numbering';
import { confirmationRange, lastTwelveMonths, summaryPeriod } from './billed-summary.period';

/*
 * El aviso de la vista previa: lo guardado de los 12 meses más lo que se va a emitir pasa el tope. Usa los períodos y la
 * suma de `arcli resumen`, pero solo con lo que hay en esta computadora: nunca consulta ARCA. Es una ayuda: lo que no
 * se sabe o no se puede leer es silencio, nunca un error.
 */

/** El aviso para lo que se va a emitir, si corresponde. Lo arma quien llama a la vista previa. */
export type LimitWarning = (vouchers: readonly VoucherAmount[]) => Promise<string | undefined>;

export interface LimitWarningInput {
  readonly config: Partial<Pick<ArcliConfig, 'emisor' | 'monotributo'>>;
  readonly cuit: number;
  readonly environment: ArcliEnvironment;
  readonly now: Date;
  /** Lo que guardaron `arcli monotributo` y `arcli resumen`. */
  readonly openCategories: () => Pick<MonotributoStore, 'readOwnCategory' | 'readTable'>;
  readonly records: Pick<VoucherRecordStore, 'readPeriod'>;
  /** Los del lote, o el único. */
  readonly vouchers: readonly VoucherAmount[];
}

interface Limit {
  readonly cents: number;
  readonly desde: string;
  readonly hasta?: string;
  readonly name: string;
}

export const amountOfBilling = ({
  CbteFch,
  CbteTipo,
  ImpTotal,
  MonCotiz,
  MonId,
}: BillingExecutionResult['payload']): VoucherAmount => ({
  cotizacion: String(MonCotiz),
  fecha: arcaDateToIsoDate(CbteFch),
  moneda: MonId,
  tipo: CbteTipo,
  totalCentavos: toCents(ImpTotal),
});

export const amountOfExport = ({
  Cbte_Tipo,
  Fecha_cbte,
  Imp_total,
  Moneda_ctz,
  Moneda_Id,
}: ExportVoucherPayload): VoucherAmount => ({
  cotizacion: String(Moneda_ctz),
  fecha: arcaDateToIsoDate(Fecha_cbte),
  moneda: Moneda_Id,
  tipo: Cbte_Tipo,
  totalCentavos: toCents(Imp_total),
});

export async function findLimitWarning(input: LimitWarningInput): Promise<string | undefined> {
  try {
    return await limitWarning(input);
  } catch {
    return undefined;
  }
}

async function limitWarning(input: LimitWarningInput): Promise<string | undefined> {
  const { environment, now, records, vouchers } = input;

  // Un monotributista solo emite C y E.
  if (
    environment === 'testing' ||
    sumPesos(vouchers) <= 0 ||
    vouchers.some(({ tipo }) => !C_TYPES.includes(tipo) && !E_TYPES.includes(tipo))
  ) {
    return undefined;
  }

  const limits = limitsFor(input);

  if (limits.length === 0) {
    return undefined;
  }

  const saved = await records.readPeriod(confirmationRange(now, false).desde, summaryPeriod(now, false).cierre);

  for (const { cents, desde, hasta, name } of limits) {
    const counts = ({ fecha }: VoucherAmount) => fecha >= desde && (hasta === undefined || fecha <= hasta);
    const before = sumPesos(saved.records.filter(counts));
    const adding = sumPesos(vouchers.filter(counts));

    if (adding > 0 && before + adding > cents) {
      const what = vouchers.length === 1 ? 'este comprobante' : `los ${vouchers.length} de este lote`;

      return `Con lo guardado en esta computadora llevás ${pesos(before)} desde el ${formatArgentineDate(desde)}; con ${what}, ${pesos(before + adding)}. Pasa ${name}, de ${pesos(cents)}. Puede faltar algo: miralo con \`arcli resumen\`.`;
    }
  }

  return undefined;
}

const pesos = (cents: number): string => formatMoneyLabel(fromCents(cents));

/** Lo que no se puede pasar a pesos no suma. */
const sumPesos = (vouchers: readonly VoucherAmount[]): number =>
  sumCents(vouchers.map((voucher) => ({ cents: signedPesoCents(voucher) ?? 0 })));

/**
 * Los topes que se conocen, primero el que excluye del monotributo (la categoría más alta, en los últimos 12 meses). El
 * de la categoría va con el período de la recategorización. Ninguno si no consta que está en el monotributo.
 */
function limitsFor({ config, cuit, environment, now, openCategories }: LimitWarningInput): Limit[] {
  const condition = config.emisor?.condicionIva;
  const configured = config.monotributo?.tope;
  const store = openCategories();
  const own = savedOwnCategory({ cuit: String(cuit), environment, now, store });
  const isMonotributista =
    condition === undefined ? Boolean(own?.letter) || configured !== undefined : isMonotributoIvaCondition(condition);

  // `letter` en null: el padrón dijo que no tiene categoría.
  if (!isMonotributista || own?.letter === null) {
    return [];
  }

  const table = currentKnownTable(store, now);
  const limitOf = (letter: MonotributoCategoryLetter | undefined) =>
    table && letter && findMonotributoCategory(table, letter)?.grossIncomeLimit;
  const top = limitOf(TOP_CATEGORY);
  const category = configured ?? limitOf(own?.letter);
  const { cierre, desde } = summaryPeriod(now, false);

  return [
    ...(top === undefined
      ? []
      : [
          {
            cents: toCents(top),
            desde: lastTwelveMonths(now).desde,
            name: `el tope de la categoría ${TOP_CATEGORY}, la más alta del monotributo`,
          },
        ]),
    ...(category === undefined
      ? []
      : [
          {
            cents: toCents(category),
            desde,
            hasta: cierre,
            name:
              configured === undefined ? `el tope de tu categoría, la ${own?.letter}` : 'el tope de `monotributo.tope`',
          },
        ]),
  ];
}
