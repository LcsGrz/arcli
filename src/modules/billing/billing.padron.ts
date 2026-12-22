import { AppError, InputValidationError } from '../../lib/errors/app-error';
import { causeDetails } from '../../lib/errors/error-summary';
import { padronFailureParts, type PadronGateway, type Taxpayer } from '../padron/padron';

import { ivaConditionCode, ivaConditionLabel } from './arca-codes';
import { missingIvaReceiverMessage } from './billing.iva-receptor';
import type { BillingCommandInput } from './billing.schemas';

export interface PadronResolution {
  readonly input: BillingCommandInput;
  /** Avisos para la vista previa: el padron no respondio o no informa la condicion y se uso la config. */
  readonly warnings: string[];
}

/**
 * Hay que consultar el padron: un CUIT sin IVA receptor explicito (vino de la config o falta).
 *
 * @internal Exportado para los tests.
 */
export function needsPadronLookup(input: BillingCommandInput): boolean {
  return (
    input.documentType === 'cuit' &&
    input.documentNumber !== undefined &&
    (input.ivaConditionSource === 'default' || input.ivaConditionSource === 'missing')
  );
}

/**
 * `failure` es la falla de la consulta, si la hubo: sin ella, el padron contesto. Su `rest` es lo que el error dice
 * despues del motivo (que hacer): va despues de la condicion que se usa.
 */
function fallBack(
  input: BillingCommandInput,
  reason: string,
  failure?: { readonly error: unknown; readonly rest?: string },
): PadronResolution {
  // La condición del cliente guardado no sirve y el padrón no trajo otra: su error, nunca la de la config.
  if (input.ivaConditionUnfit) {
    const { error, suggestion } = input.ivaConditionUnfit;

    throw new InputValidationError(
      error,
      { campo: 'cliente', ...(failure && causeDetails(failure.error)) },
      suggestion,
      failure?.error,
    );
  }

  const rest = failure?.rest;

  if (input.ivaConditionSource === 'missing') {
    const why = rest ? `${reason}. ${rest.replace(/\.$/, '')}` : reason;

    throw new InputValidationError(
      missingIvaReceiverMessage(why),
      failure && causeDetails(failure.error),
      undefined,
      failure?.error,
    );
  }

  const warning = `${reason}. Se usa el IVA receptor de la config: ${ivaConditionLabel(ivaConditionCode(input.ivaCondition))}.`;

  const hint = failure && lookupErrorHint(failure.error);

  return { input, warnings: [[warning, rest, hint].filter(Boolean).join(' ')] };
}

function lookupErrorHint(error: unknown): string | undefined {
  return error instanceof AppError && error.code === 'PADRON_SERVICE_NOT_AUTHORIZED'
    ? 'Para no consultarlo al facturar: `arcli config establecer consultarPadron false`.'
    : undefined;
}

/**
 * Completa el IVA receptor (y, si faltan, nombre y domicilio para el PDF) con el padron de ARCA. Si el padron no
 * responde o no informa la condicion, sigue con la de la config y avisa; sin config, es un error de entrada.
 */
export async function resolveIvaConditionFromPadron(
  input: BillingCommandInput,
  gateway: PadronGateway,
): Promise<PadronResolution> {
  if (!needsPadronLookup(input)) {
    return { input, warnings: [] };
  }

  const cuit = input.documentNumber as number;
  let taxpayer: Taxpayer | null;

  try {
    taxpayer = await gateway.getTaxpayer(cuit);
  } catch (error) {
    // Como en clientes: el motivo después de dos puntos y, lo que dice qué hacer, después de lo que se usó.
    const { reason, rest } = error instanceof Error ? padronFailureParts(error) : { reason: 'error desconocido' };

    return fallBack(input, `No se pudo consultar el padrón de ARCA: ${reason}`, { error, rest });
  }

  if (!taxpayer) {
    return fallBack(input, `El CUIT ${cuit} no figura en el padrón de ARCA`);
  }

  const fromPadron = [
    ...(!input.receiverAddress && taxpayer.address ? (['address'] as const) : []),
    ...(!input.receiverName && taxpayer.name ? (['name'] as const) : []),
  ];
  const withReceiver: BillingCommandInput = {
    ...input,
    receiverAddress: input.receiverAddress ?? taxpayer.address ?? undefined,
    receiverFromPadron: fromPadron.length > 0 ? fromPadron : undefined,
    receiverName: input.receiverName ?? taxpayer.name ?? undefined,
  };

  if (!taxpayer.ivaCondition) {
    return fallBack(withReceiver, `El padrón de ARCA no informa la condición IVA del CUIT ${cuit}`);
  }

  return {
    input: { ...withReceiver, ivaCondition: taxpayer.ivaCondition, ivaConditionSource: 'padron' },
    warnings: [],
  };
}
