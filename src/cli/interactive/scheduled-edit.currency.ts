import { formatArgentineAmountInput } from '../../lib/numbers/argentine-amount';
import { expected } from '../../lib/objects/expected';
import { isForeignCurrency } from '../../modules/billing/billing.currency';
import { resolveExportType } from '../../modules/export/export.catalogs';
import { readExportJsonInput } from '../../modules/export/export.json-input';
import type { ExchangeRateSuggestion } from '../../modules/interactive/billing-optionals';
import { exportAsksExchangeRate } from '../../modules/interactive/steps/currency';
import { BACK, type Back, type WizardStep } from '../../modules/interactive/wizard';
import type { StoredPending } from '../../modules/pending/pending-store';
import { scheduledBillingInput } from '../../modules/pending/scheduled-edit';
import { REPEAT_FLAG } from '../commands/schedule-flag.texts';
import { WITHOUT_REPEAT_FLAG } from '../commands/scheduled-edit.options';
import { createExportVoucherGateway } from '../export-voucher-gateway';

import {
  exchangeRateSuggestionLoader,
  exportExchangeRateLoader,
  officialExchangeRateLoader,
} from './official-exchange-rate';
import { chooseStep } from './prompts';
import { REPEAT_CHOICES, REPEAT_QUESTION } from './schedule.flow';
import { answerOf, defineField, type Editing, type Field, type Flags } from './scheduled-edit.field';
import { exchangeRateStep } from './steps/currency';

/*
 * La moneda y si se repite, juntas porque se exigen: algo en moneda extranjera que sale una sola vez lleva la cotización
 * escrita, salvo donde ARCA solo acepta la suya, y lo que se repite usa la oficial de cada mes. La comparten A, B, C y la E.
 */

/** La moneda de un comprobante, como la guardan las preguntas de A, B, C y la E. */
interface CurrencyState {
  readonly currencyCode?: string;
  readonly exchangeRate?: number;
  readonly sameCurrency?: boolean;
}

const repeats = (pending: StoredPending): boolean => pending.contexto?.programada?.serie !== undefined;

const exportTypeOf = ({ entrada }: StoredPending) => resolveExportType(readExportJsonInput(entrada).tipoExpo);

/** Lo que hay programado: la moneda, cómo pagan y la cotización escrita. */
function currencyOf(pending: StoredPending): CurrencyState {
  if (pending.servicio === 'wsfex') {
    const { cotizacionMoneda, mismaMoneda } = readExportJsonInput(pending.entrada);

    return { currencyCode: pending.moneda, exchangeRate: cotizacionMoneda, sameCurrency: mismaMoneda };
  }

  const { currencyCode, exchangeRate, sameCurrency } = scheduledBillingInput(pending);

  return { currencyCode, exchangeRate, sameCurrency };
}

/** Si sale una sola vez y hay que escribir la cotización, como al programarlo. En la E de servicios, la pone ARCA (2053). */
function needsRate(
  { currencyCode = '', sameCurrency }: CurrencyState,
  monthly: boolean,
  pending: StoredPending,
): boolean {
  if (monthly) {
    return false;
  }

  return pending.servicio === 'wsfex'
    ? exportAsksExchangeRate({ currencyCode, exportType: exportTypeOf(pending), sameCurrency })
    : !sameCurrency && isForeignCurrency({ currencyCode });
}

function currencyFlags(answer: CurrencyState, original: CurrencyState, monthly: boolean): Flags {
  const code = expected(answer.currencyCode, 'la moneda');
  const foreign = isForeignCurrency({ currencyCode: code });

  // La misma moneda no se saca con un flag: el archivo la conserva. Con la cotización escrita, `--cm` la descarta.
  if (
    answer.exchangeRate === undefined &&
    code === original.currencyCode &&
    original.sameCurrency &&
    !answer.sameCurrency
  ) {
    return [];
  }

  return [
    '--moneda',
    foreign ? code : 'PES',
    ...(foreign && answer.sameCurrency ? ['--misma-moneda'] : []),
    ...(!monthly && foreign && answer.exchangeRate ? ['--cm', formatArgentineAmountInput(answer.exchangeRate)] : []),
  ];
}

/** La cotización con que arranca la pregunta, la que tomaría el CLI sin `--cm`. */
function suggestionOf({ session, shown }: Editing, currencyCode: string): Promise<ExchangeRateSuggestion | undefined> {
  if (shown.servicio === 'wsfex') {
    const load = exportExchangeRateLoader(createExportVoucherGateway(session.runtime));

    return load({ currencyCode, exportType: exportTypeOf(shown) });
  }

  return exchangeRateSuggestionLoader(session.runtime.config, officialExchangeRateLoader(session))(currencyCode);
}

/** La cotización de algo que sale una sola vez: va escrita, también si se deja la propuesta. */
async function askOnceRate(editing: Editing, currencyCode: string, previous?: number): Promise<Back | number> {
  let suggested: ExchangeRateSuggestion | undefined;
  const step = exchangeRateStep<CurrencyState>({
    currency: () => currencyCode,
    rate: { get: (state) => state, set: (rate) => ({ ...rate }) },
    suggestion: async () => {
      suggested = await suggestionOf(editing, currencyCode);

      return suggested;
    },
  });
  const state = await answerOf<CurrencyState>([step], {}, { cotizacion: { exchangeRate: previous } });

  return state === BACK ? BACK : expected(state.exchangeRate ?? suggested?.rate, 'la cotización');
}

/** La fila "Moneda": cuál y cómo pagan (`steps`, las del alta) y, si sale una sola vez, la cotización. */
export function currencyField<S extends CurrencyState>(
  editing: Editing,
  def: {
    readonly current: S;
    readonly steps: ReadonlyArray<WizardStep<S>>;
    readonly value: string;
  },
): Field {
  const { current, steps } = def;
  const monthly = repeats(editing.shown);

  return defineField<CurrencyState>({
    ask: async () => {
      const state = await answerOf(steps, current, Object.fromEntries(steps.map(({ name }) => [name, current])));

      if (state === BACK) {
        return BACK;
      }

      if (!needsRate(state, monthly, editing.shown)) {
        return { ...state, exchangeRate: undefined };
      }

      const code = expected(state.currencyCode, 'la moneda');
      // La de otra moneda no se propone.
      const rate = await askOnceRate(editing, code, code === current.currencyCode ? current.exchangeRate : undefined);

      return rate === BACK ? BACK : { ...state, exchangeRate: rate };
    },
    current,
    flags: (answer) => currencyFlags(answer, currencyOf(editing.original), monthly),
    id: 'moneda',
    label: 'Moneda',
    original: currencyOf(editing.original),
    value: def.value,
  });
}

/** La fila "Se repite". Pasar a "Solo una vez" algo en moneda extranjera pide ahí mismo la cotización. */
export function repeatField(editing: Editing): Field {
  const { shown, original } = editing;
  const current = { monthly: repeats(shown), rate: currencyOf(shown).exchangeRate };

  return defineField<{ readonly monthly: boolean; readonly rate?: number }>({
    ask: async () => {
      const monthly = await chooseStep(REPEAT_QUESTION, REPEAT_CHOICES, current.monthly);

      if (monthly === BACK) {
        return BACK;
      }

      const currency = currencyOf(shown);

      if (!repeats(original) || !needsRate(currency, monthly, shown)) {
        return { monthly };
      }

      const rate = await askOnceRate(editing, expected(currency.currencyCode, 'la moneda'), current.rate);

      return rate === BACK ? BACK : { monthly, rate };
    },
    current,
    flags: ({ monthly, rate }) =>
      monthly
        ? [REPEAT_FLAG, 'mensual']
        : [WITHOUT_REPEAT_FLAG, ...(rate ? ['--cm', formatArgentineAmountInput(rate)] : [])],
    id: 'repite',
    label: 'Se repite',
    original: { monthly: repeats(original) },
    same: (answer, before) => answer.monthly === before.monthly,
    value: REPEAT_CHOICES.find(({ value }) => value === current.monthly)?.name ?? '',
  });
}
