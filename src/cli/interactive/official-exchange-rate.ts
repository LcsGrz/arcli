import { formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { resolveBillingCurrencyCode } from '../../modules/catalog/currency-codes';
import type { ExportType } from '../../modules/catalog/export-values';
import type { ArcliConfig } from '../../modules/config/config.schemas';
import {
  readExportQuotations,
  resolveExportQuotation,
  resolveExportQuotationDate,
} from '../../modules/export/export.currency';
import { resolveExportVoucherDate } from '../../modules/export/export.dates';
import type { ExportGateway } from '../../modules/export/export.gateway';
import { configExchangeRateFor, type ExchangeRateSuggestion } from '../../modules/interactive/billing-optionals';
import { isPromptCancellation } from '../prompt-cancellation';

import { waitForArca } from './arca-wait';
import type { InteractiveSession } from './session';

/** De que moneda y, con `--misma-moneda`, de que fecha (la 10038 pide la del dia habil anterior a una pasada). */
interface OfficialExchangeRateQuery {
  readonly billingDate?: string;
  readonly currencyCode: string;
  readonly sameCurrency?: boolean;
}

export interface OfficialExchangeRate {
  (query: OfficialExchangeRateQuery): Promise<number | undefined>;
  /** La ya consultada, sin consultar: `undefined` si todavia no se consulto, si la consulta sigue o si fallo. */
  readonly known: (query: OfficialExchangeRateQuery) => number | undefined;
}

/**
 * Una consulta de cotizacion por clave en el flujo, con su spinner: la segunda vez sale de lo ya consultado. Si falla
 * (sin red, ARCA caido), `undefined` y no se reintenta. Cortada con Ctrl+C no cuenta como fallida: vuelve al menu y la
 * proxima vez se consulta de nuevo.
 */
function cachedRateLoader<Q>(
  keyOf: (query: Q) => string,
  quote: (query: Q) => Promise<number | undefined>,
): ((query: Q) => Promise<number | undefined>) & { readonly known: (query: Q) => number | undefined } {
  const loaded = new Map<string, Promise<number | undefined>>();
  const resolved = new Map<string, number | undefined>();
  /** Las consultas que ya terminaron: salen sin esperar. Las que siguen se esperan con su spinner. */
  const settled = new WeakSet<Promise<number | undefined>>();

  const start = (key: string, query: Q): Promise<number | undefined> => {
    const rate = (async () => {
      try {
        const quoted = await quote(query);

        resolved.set(key, quoted);

        return quoted;
      } catch {
        return undefined;
      }
    })();

    loaded.set(key, rate);
    void rate.then(() => settled.add(rate));

    return rate;
  };

  const load = async (query: Q): Promise<number | undefined> => {
    const key = keyOf(query);
    const cached = loaded.get(key);

    // Lo ya consultado, aunque haya fallado, sale sin esperar.
    if (cached && settled.has(cached)) {
      return cached;
    }

    try {
      return await waitForArca('Consultando la cotización oficial...', () => cached ?? start(key, query));
    } catch (error) {
      if (isPromptCancellation(error)) {
        loaded.delete(key);
      }

      throw error;
    }
  };

  return Object.assign(load, { known: (query: Q) => resolved.get(keyOf(query)) });
}

/**
 * La cotizacion oficial de ARCA, como la consulta el CLI sin `--cm` (`resolveExchangeRate`), una vez por moneda (y
 * fecha, con `--misma-moneda`) en el flujo: la pregunta de la cotizacion y el tope del consumidor final ven la misma. Si
 * la consulta falla (sin red, ARCA caido), `undefined` y no se reintenta: la pregunta arranca vacia y la vista previa
 * vuelve a intentar.
 */
export function officialExchangeRateLoader(
  session: Pick<InteractiveSession, 'billingGateway' | 'service'>,
): OfficialExchangeRate {
  return cachedRateLoader<OfficialExchangeRateQuery>(
    (query) =>
      query.sameCurrency ? `${query.currencyCode}|misma-moneda|${query.billingDate ?? ''}` : query.currencyCode,
    async (query) =>
      (
        await session.service.resolveExchangeRate(
          {
            billingDate: query.billingDate,
            currencyCode: query.currencyCode,
            exchangeRate: undefined,
            sameCurrency: query.sameCurrency ?? false,
          },
          session.billingGateway,
        )
      ).exchangeRate,
  );
}

/** De que E es la cotizacion: la fecha de la consulta sale de estos datos, como en `ExportService`. */
interface ExportExchangeRateQuery {
  readonly currencyCode: string;
  readonly exportType: ExportType;
  readonly sameCurrency?: boolean;
  /** La fecha del comprobante (dd/mm/aaaa), si ya se eligio; si no, hoy. */
  readonly voucherDate?: string;
}

export interface ExportExchangeRateLoader {
  (query: ExportExchangeRateQuery): Promise<ExchangeRateSuggestion | undefined>;
  /** ARCA contesto con las cotizaciones y la de esa moneda no esta; una consulta que fallo o vino vacia no cuenta. */
  readonly unpublished: (query: ExportExchangeRateQuery) => Promise<boolean>;
}

/**
 * La cotizacion de aduana que toma `arcli fe` sin `--cotizacion-moneda`: la de WSFEX (`FEXGetPARAM_MON_CON_COTIZACION`)
 * del dia que pide ARCA (`resolveExportQuotationDate` y `readExportQuotations`), una vez por moneda, dia y regla en el
 * flujo, como sugerencia de la pregunta. Si falla o ARCA no la informa, `undefined`: la pregunta arranca vacia y la
 * vista previa vuelve a intentar.
 */
export function exportExchangeRateLoader(gateway: Pick<ExportGateway, 'getQuotations'>): ExportExchangeRateLoader {
  const quotationDateOf = (query: ExportExchangeRateQuery) => {
    const now = new Date();

    return resolveExportQuotationDate({
      currencyCode: query.currencyCode,
      exportType: query.exportType,
      isNote: false,
      sameCurrency: query.sameCurrency ?? false,
      today: formatDateAsArcaDate(now),
      voucherDate: resolveExportVoucherDate(query.voucherDate, now),
    });
  };
  const codeOf = (query: ExportExchangeRateQuery) => resolveBillingCurrencyCode(query.currencyCode);

  // Con la regla: pedida al mismo dia, la del dia habil anterior y la de bienes pueden ser distintas.
  const keyOf = (query: ExportExchangeRateQuery) => {
    const { date, rule } = quotationDateOf(query);

    return `${codeOf(query)}|${date}|${rule}`;
  };
  const unpublished = new Set<string>();

  const load = cachedRateLoader<ExportExchangeRateQuery>(keyOf, async (query) => {
    const quotationDate = quotationDateOf(query);
    const quotations = await readExportQuotations(gateway, codeOf(query), quotationDate);

    try {
      return resolveExportQuotation(codeOf(query), quotations, quotationDate.date).rate;
    } catch (error) {
      if (quotations.length > 0) {
        unpublished.add(keyOf(query));
      }

      throw error;
    }
  });

  return Object.assign(
    async (query: ExportExchangeRateQuery): Promise<ExchangeRateSuggestion | undefined> => {
      const rate = await load(query);

      return rate === undefined ? undefined : { rate, source: 'arca' };
    },
    {
      unpublished: async (query: ExportExchangeRateQuery) => {
        await load(query);

        return unpublished.has(keyOf(query));
      },
    },
  );
}

/**
 * Con que cotizacion arranca escrita la pregunta si te pagan en pesos: la de la config (`cotizacion`, deprecada) si el
 * CLI la tomaria sin `--cm`, y si no, la oficial de ARCA. Asi, sin tocarla, el comando equivalente sin `--cm` emite lo
 * mismo que el asistente.
 */
export function exchangeRateSuggestionLoader(
  config: Pick<ArcliConfig, 'cotizacionPorDefecto' | 'monedaPorDefecto'>,
  official: (query: OfficialExchangeRateQuery) => Promise<number | undefined>,
): (currencyCode: string) => Promise<ExchangeRateSuggestion | undefined> {
  return async (currencyCode) => {
    const configured = configExchangeRateFor(config, currencyCode);

    if (configured !== undefined) {
      return { rate: configured, source: 'config' };
    }

    const rate = await official({ currencyCode });

    return rate === undefined ? undefined : { rate, source: 'arca' };
  };
}
