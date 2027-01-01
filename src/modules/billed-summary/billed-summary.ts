import { centsInPesos } from '../../lib/numbers/pesos';
import { ARCA_LOCAL_CURRENCY_CODE } from '../catalog/currency-codes';
import type { FacturaA } from '../catalog/voucher-values';
import {
  findMonotributoCategory,
  MONOTRIBUTO_CATEGORY_LETTERS,
  type MonotributoCategoryLetter,
} from '../monotributo/monotributo';
import type { Taxpayer } from '../padron/padron';
import { signedCents } from '../period-vouchers/period-vouchers';
import { toCents } from '../vouchers/voucher-record.values';
import type { StoredVoucherRecord, VoucherPeriod } from '../vouchers/voucher-record-store';
import { consultCommand, IMPORT_COMMAND, type VoucherDateRange } from '../vouchers/voucher-series';

import { type MeasuredRecord, type MeasuredVoucher, percentageOf, sumCents } from './billed-summary.amounts';
import { findBestClient } from './billed-summary.clients';
import { buildSummaryCommand } from './billed-summary.command-line';
import { compareWithYearBefore, rangeYearBefore } from './billed-summary.comparison';
import { type AskedNumbers, askLastNumbers, numberingGaps } from './billed-summary.numbering';
import { isRecategorizationMonth, lastTwelveMonths, monthOf, summaryPeriod, yearBefore } from './billed-summary.period';
import { projectPeriod } from './billed-summary.projection';
import type {
  BilledSummary,
  BilledSummaryInput,
  ExclusionRisk,
  MonotributoStatus,
  SummaryGap,
  SummaryLimit,
} from './billed-summary.types';

/*
 * El caso de uso de `arcli resumen`: cuánto se facturó en los 12 meses que ARCA mira en la recategorización y, solo si se
 * comprobó que no falta ningún comprobante, cuánto queda del tope. Lee la base, no escribe y no emite. Ante la duda no
 * hay tope: un número incompleto puede hacer que alguien se pase creyendo que tiene lugar.
 */

/** Desde qué parte del tope de la categoría más alta se avisa de la exclusión, en décimos. */
const EXCLUSION_WARNING_TENTHS = 9;

/** La categoría más alta: pasar su tope en 12 meses corridos excluye del monotributo. */
export const TOP_CATEGORY = MONOTRIBUTO_CATEGORY_LETTERS.at(-1) as MonotributoCategoryLetter;

export async function buildBilledSummary(input: BilledSummaryInput): Promise<BilledSummary> {
  const { anterior, commandEnvironment, environment, loadTable, now, store } = input;
  const isTesting = environment === 'testing';
  const periodo = summaryPeriod(now, anterior);
  // Hasta el cierre y no hasta hoy: uno ya emitido con fecha de la semana que viene también gasta tope.
  const wholePeriod = { desde: periodo.desde, hasta: periodo.cierre };
  const window = lastTwelveMonths(now);
  // La base antes que ARCA: si en el medio se emite otro, ARCA dice un número más y queda incompleto.
  const saved = await store.readPeriod(wholePeriod.desde, wholePeriod.hasta);
  const savedInWindow = await store.readPeriod(window.desde, window.hasta);
  const self = buildSummaryCommand({ anterior });
  const [asked, status] = isTesting
    ? [{ gaps: [], lastNumbers: saved.lastNumbers, web: [] }, undefined]
    : await Promise.all([askLastNumbers(input, saved, self), input.status()]);
  const main = await measure(input, saved, wholePeriod, asked);
  const withEnvironment = (gap: SummaryGap): SummaryGap =>
    commandEnvironment === undefined ? gap : { ...gap, comando: `${gap.comando} --${commandEnvironment}` };
  const faltantes = [
    ...(isTesting
      ? [{ comando: buildSummaryCommand({ anterior, environment: 'produccion' }), motivo: 'testing' } as const]
      : []),
    ...[
      ...asked.gaps,
      ...main.gaps,
      ...confirmationGap(input, buildSummaryCommand({ anterior, todoImportado: true })),
    ].map(withEnvironment),
  ];
  const completo = faltantes.length === 0;
  const counted = main.vouchers.filter(({ fecha }) => fecha <= periodo.hasta);
  const later = main.vouchers.filter(({ fecha }) => fecha > periodo.hasta);
  const mejorCliente = completo ? await findBestClient(counted, input.findClient) : undefined;
  const summary = {
    anterior,
    cantidad: counted.length,
    ...(!anterior && isRecategorizationMonth(now) ? { cerrado: closedPeriod(now, commandEnvironment) } : {}),
    comparacion: completo
      ? await compareWithYearBefore({
          measure: async (older, range) => {
            const { gaps, vouchers } = await measure(input, older, range, asked);

            return { gaps: gaps.map(withEnvironment), vouchers };
          },
          periodo,
          store,
          vouchers: counted,
        })
      : { faltantes: [], motivo: 'incompleto' as const, periodo: rangeYearBefore(periodo) },
    completo,
    dueDates: input.dueDates(
      status === undefined || status.kind === 'desconocida' ? undefined : status.kind === 'monotributista',
    ),
    environment,
    faltantes,
    ...(mejorCliente ? { mejorCliente } : {}),
    periodo,
    posteriores: { cantidad: later.length, totalCentavos: sumCents(later) },
    ...(status ? { status } : {}),
    tableNotices: [],
    totalCentavos: sumCents(counted),
  };

  if (!completo || status?.kind !== 'monotributista') {
    return summary;
  }

  const { notices, table } = await loadTable();
  const limitCents = (letter: MonotributoCategoryLetter) =>
    toCents(findMonotributoCategory(table, letter)?.grossIncomeLimit ?? 0);
  const limite = limitFor(
    status.letter,
    input.configuredLimit === undefined ? undefined : toCents(input.configuredLimit),
    limitCents(status.letter),
    sumCents(main.vouchers),
  );
  const categoriaDesde = startsWithin(status.desde, periodo) ? status.desde : undefined;
  const recent = await measure(input, savedInWindow, window, asked);
  const exclusion =
    recent.gaps.length > 0 ? undefined : exclusionRisk(recent.vouchers, window, limitCents(TOP_CATEGORY));

  return {
    ...summary,
    ...(categoriaDesde ? { categoriaDesde } : {}),
    ...(exclusion ? { exclusion } : {}),
    limite,
    ...(anterior
      ? {}
      : {
          proyeccion: projectPeriod({
            categoriaDesde,
            firstDate: firstKnownDate(saved, periodo),
            limite,
            periodo,
            table,
            vouchers: main.vouchers,
          }),
        }),
    tableNotices: notices,
  };
}

function closedPeriod(
  now: Date,
  environment: BilledSummaryInput['commandEnvironment'],
): NonNullable<BilledSummary['cerrado']> {
  const { desde, hasta } = summaryPeriod(now, true);

  return { comando: buildSummaryCommand({ anterior: true, environment }), desde, hasta };
}

/**
 * Desde cuándo se sabe que factura: el primero del período o, si hay, uno de los 12 meses de antes. Algo más viejo no
 * dice que venía facturando.
 */
function firstKnownDate({ boundaries, records }: VoucherPeriod, { desde }: VoucherDateRange): string | undefined {
  const before = boundaries.flatMap(({ previous }) => (previous ? [previous.fecha] : []));

  return [...before.filter((fecha) => fecha >= yearBefore(desde)), ...records.map(({ fecha }) => fecha)].sort()[0];
}

/** Lo que dice el padrón, en lo que le importa al resumen. Con lo que no alcanza para saberlo, no se adivina. */
export function monotributoStatusOf(taxpayer: Taxpayer | null): MonotributoStatus {
  const condition = taxpayer?.ivaCondition;

  if (condition === 'responsable-inscripto' || condition === 'sujeto-exento') {
    return { condicion: condition, kind: 'no-monotributista' };
  }

  return condition === 'responsable-monotributo' && taxpayer?.monotributoCategoryLetter
    ? {
        ...(taxpayer.monotributoCategorySince ? { desde: taxpayer.monotributoCategorySince } : {}),
        kind: 'monotributista',
        letter: taxpayer.monotributoCategoryLetter,
      }
    : { kind: 'desconocida' };
}

/** Los de un período en pesos y lo que les falta: números, cotizaciones o totales. */
async function measure(
  input: BilledSummaryInput,
  saved: VoucherPeriod,
  periodo: VoucherDateRange,
  asked: AskedNumbers,
): Promise<{ readonly gaps: readonly SummaryGap[]; readonly vouchers: readonly MeasuredRecord[] }> {
  const measured = saved.records.map((record) => ({ record, ...measureRecord(record, input.facturaA) }));

  return {
    gaps: [
      ...(await numberingGaps(input, saved, periodo, asked)),
      ...measured.flatMap(({ gap }) => (gap ? [gap] : [])),
    ],
    vouchers: measured.flatMap(({ cents, record }) =>
      cents === undefined ? [] : [{ cents, fecha: record.fecha, record }],
    ),
  };
}

/** Lo que hace falta de un comprobante, guardado o por emitir, para sumarlo. `fecha`, en `YYYY-MM-DD`. */
export type VoucherAmount = Pick<StoredVoucherRecord, 'cotizacion' | 'fecha' | 'moneda' | 'tipo' | 'totalCentavos'>;

/**
 * El total en pesos con la cotización del comprobante y el signo con que suma. Sin la moneda, la cotización o el total
 * (ARCA no lo informó: se guarda en 0) no se inventa.
 */
export function signedPesoCents({
  cotizacion,
  moneda,
  tipo,
  totalCentavos,
}: Omit<VoucherAmount, 'fecha'>): number | undefined {
  if (totalCentavos === 0) {
    return undefined;
  }

  if (moneda === ARCA_LOCAL_CURRENCY_CODE) {
    return signedCents(tipo, totalCentavos);
  }

  return moneda === undefined || !(Number(cotizacion) > 0)
    ? undefined
    : signedCents(tipo, centsInPesos(totalCentavos, cotizacion as string));
}

function measureRecord(
  record: StoredVoucherRecord,
  facturaA: FacturaA | undefined,
): { readonly cents?: number; readonly gap?: SummaryGap } {
  const { numero, puntoVenta, tipo, totalCentavos } = record;
  const cents = signedPesoCents(record);
  const command = consultCommand({ facturaA, puntoVenta, tipo }, numero);

  return cents === undefined
    ? {
        gap: {
          comando: `${command} --arca`,
          desde: numero,
          hasta: numero,
          motivo: totalCentavos === 0 ? 'sin-total' : 'sin-cotizacion',
          puntoVenta,
          tipo,
        },
      }
    : { cents };
}

/**
 * Lo que no se emitió con ARCLI en esta computadora no se ve: que no falte nada de ahí lo tiene que decir la persona.
 * `confirm`: el comando que lo afirma. Lo usa también `arcli cierre`.
 */
export function confirmationGap(
  { confirmation, environment }: Pick<BilledSummaryInput, 'confirmation' | 'environment'>,
  confirm: string,
): SummaryGap[] {
  if (environment === 'testing' || confirmation === 'todo-importado') {
    return [];
  }

  return [
    {
      comando: confirmation === 'falta-importar' ? IMPORT_COMMAND : confirm,
      motivo: 'sin-confirmar',
    },
  ];
}

function limitFor(
  categoria: MonotributoCategoryLetter,
  configuredCents: number | undefined,
  categoryCents: number,
  usedCents: number,
): SummaryLimit {
  const topeCentavos = configuredCents ?? categoryCents;

  return {
    categoria,
    origen: configuredCents === undefined ? 'categoria' : 'config',
    porcentaje: percentageOf(usedCents, topeCentavos),
    restoCentavos: topeCentavos - usedCents,
    topeCentavos,
  };
}

function exclusionRisk(
  vouchers: readonly MeasuredVoucher[],
  window: VoucherDateRange,
  topeCentavos: number,
): ExclusionRisk | undefined {
  const totalCentavos = sumCents(vouchers);

  return totalCentavos * 10 >= topeCentavos * EXCLUSION_WARNING_TENTHS
    ? { ...window, cantidad: vouchers.length, categoria: TOP_CATEGORY, topeCentavos, totalCentavos }
    : undefined;
}

/** Si el mes (`yyyymm`) cae en los 12 meses. */
function startsWithin(
  month: string | undefined,
  { cierre, desde }: { readonly cierre: string; readonly desde: string },
) {
  return month !== undefined && month >= monthOf(desde) && month <= monthOf(cierre);
}
