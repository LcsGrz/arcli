import { onceUntilFailure } from '../../lib/concurrency/once';
import type { FceObligationGateway } from '../fce/fce-obligation';
import type { PadronGateway } from '../padron/padron';
import { itemsDescriptionWarning } from '../vouchers/voucher-item';

import {
  exchangeRateWarnings,
  needsOfficialExchangeRate,
  type OfficialRate,
  officialRateNotice,
} from './billing.currency';
import { DUE_DAY_DEPRECATION_WARNING, DUE_DAY_FILE_DEPRECATION_WARNING } from './billing.date-range';
import { emptyVoucherDateWarning } from './billing.dates';
import { passportWithoutNameWarnings } from './billing.passport-name';
import { ignoredHabitualWarnings } from './billing.saved-client';
import type { BillingCommandInput } from './billing.schemas';
import type { BillingService } from './billing.service';
import type { BillingGateway, BillingRuntime } from './billing.types.internal';

/** Lo que consulta la preparacion: ninguna de estas llamadas emite. */
export interface BillingPreparationGateways {
  readonly billing: Pick<BillingGateway, 'getCurrencyCodes' | 'getQuotation'>;
  readonly padron: PadronGateway;
}

/**
 * Los mismos gateways, con la cotizacion oficial consultada una vez por moneda y fecha: para un lote, que si no la pide a
 * ARCA una vez por comprobante. `FEParamGetCotizacion` solo recibe `MonId` y, con `--misma-moneda`, `FchCotiz` (WSFEv1
 * v4.8, p. 120): esa es la clave. Una consulta que falla no se guarda (`onceUntilFailure`): el comprobante siguiente
 * vuelve a consultar, como cuando cada uno consultaba la suya.
 */
export function withQuotationsOncePerBatch<G extends BillingPreparationGateways>(
  gateways: G,
): Omit<G, 'billing'> & BillingPreparationGateways {
  const { billing } = gateways;
  const queries = new Map<string, () => Promise<number>>();

  const getQuotation = (currencyCode: string, arcaDate?: string): Promise<number> => {
    const key = `${currencyCode}|${arcaDate ?? ''}`;
    let query = queries.get(key);

    if (!query) {
      query = onceUntilFailure(() =>
        arcaDate === undefined ? billing.getQuotation(currencyCode) : billing.getQuotation(currencyCode, arcaDate),
      );
      queries.set(key, query);
    }

    return query();
  };

  return {
    ...gateways,
    billing: { getCurrencyCodes: billing.getCurrencyCodes?.bind(billing), getQuotation },
  };
}

export interface PreparedBillingInput {
  readonly input: BillingCommandInput;
  /**
   * Avisos de la entrada: `--dia` deprecado, la fecha vacia, cotizacion oficial (o que no se pudo comparar) y lo que
   * encontro el padron.
   */
  readonly warnings: readonly string[];
}

/**
 * Lo que pasa entre leer la entrada y mostrar la vista previa, igual con flags que en el modo interactivo: valida lo
 * que no necesita ARCA, completa
 * la condicion IVA desde el padron, pide la cotizacion oficial si hace falta y junta los avisos de la entrada. Los
 * avisos de quien llama (certificado, flags salteados) y los del regimen FCE se suman aparte: el FCE se consulta
 * recien con el lote validado.
 */
export async function prepareBillingInput(
  service: BillingService,
  input: BillingCommandInput,
  gateways: BillingPreparationGateways,
  runtime: BillingRuntime,
  { officialRate, namesOptions = true }: { readonly officialRate?: OfficialRate; readonly namesOptions?: boolean } = {},
): Promise<PreparedBillingInput> {
  service.assertLocalFields(input, runtime);

  const padron = await service.resolveIvaConditionFromPadron(input, gateways.padron);

  await service.assertKnownCurrency(padron.input, gateways.billing);

  const resolved = await service.resolveExchangeRate(padron.input, gateways.billing);
  const exchangeRateRange = await service.checkExchangeRateRange(resolved, gateways.billing);

  return {
    input: resolved,
    warnings: [
      ...(resolved.dueDay
        ? [resolved.fromFile?.includes('dueDay') ? DUE_DAY_FILE_DEPRECATION_WARNING : DUE_DAY_DEPRECATION_WARNING]
        : []),
      ...(resolved.billingDate === ''
        ? [emptyVoucherDateWarning(resolved.fromFile?.includes('billingDate') ? 'file' : 'flag', service.today())]
        : []),
      ...(resolved.items && resolved.pdfDescription
        ? [
            itemsDescriptionWarning({
              description: resolved.fromFile?.includes('pdfDescription') === true,
              items: resolved.fromFile?.includes('items') === true,
            }),
          ]
        : []),
      ...ignoredHabitualWarnings(resolved),
      ...passportWithoutNameWarnings(resolved, { namesOptions }),
      ...(officialRate && needsOfficialExchangeRate(padron.input) && resolved.exchangeRate !== undefined
        ? [officialRateNotice(officialRate, resolved.exchangeRate)]
        : exchangeRateWarnings(resolved)),
      ...exchangeRateRange,
      ...padron.warnings,
    ],
  };
}

/** Los avisos del regimen FCE de cada comprobante. En orden: cada consulta a wsfecred reutiliza el mismo ticket WSAA. */
export async function resolveFceWarningsInOrder(
  service: BillingService,
  inputs: readonly BillingCommandInput[],
  gateway: FceObligationGateway,
): Promise<string[][]> {
  const warnings: string[][] = [];

  for (const input of inputs) {
    warnings.push(await service.resolveFceWarnings(input, gateway));
  }

  return warnings;
}
