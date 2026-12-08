import type { FceObligationGateway } from '../fce/fce-obligation';
import type { PadronGateway } from '../padron/padron';

import { exchangeRateWarnings } from './billing.currency';
import { DUE_DAY_DEPRECATION_WARNING, DUE_DAY_FILE_DEPRECATION_WARNING } from './billing.date-range';
import { ignoredHabitualWarnings } from './billing.saved-client';
import type { BillingCommandInput } from './billing.schemas';
import type { BillingService } from './billing.service';
import type { BillingGateway, BillingRuntime } from './billing.types.internal';

/** Lo que consulta la preparacion: ninguna de estas llamadas emite. */
export interface BillingPreparationGateways {
  readonly billing: Pick<BillingGateway, 'getCurrencyCodes' | 'getQuotation'>;
  readonly padron: PadronGateway;
}

export interface PreparedBillingInput {
  readonly input: BillingCommandInput;
  /** Avisos de la entrada: `--dia` deprecado, cotizacion oficial (o que no se pudo comparar) y lo que encontro el padron. */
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
      ...ignoredHabitualWarnings(resolved),
      ...exchangeRateWarnings(resolved),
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
