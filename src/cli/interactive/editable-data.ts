import { ivaConditionCode } from '../../modules/billing/arca-codes';
import { formatIvaConditionLabel, formatMoneyLabel } from '../../modules/billing/billing.labels';
import type { BillingCommandInput } from '../../modules/billing/billing.schemas';
import type { AdvancedOptions } from '../../modules/interactive/billing-optionals';
import { choiceName, conceptChoices } from '../../modules/interactive/choices';
import { describeConsumerIdentity } from '../../modules/interactive/consumer-identification';
import { describeOptionalGroup, type OptionalGroupDef } from '../../modules/interactive/optional-group';
import type { WizardStep } from '../../modules/interactive/wizard';

/**
 * Los datos de "¿Qué datos cambiamos?" (TUI-29) que comparten los flujos de A, B y C: el `edit` de cada paso, con su
 * etiqueta y su valor actual. Cada flujo los declara con spread sobre los pasos de `steps/` (`{ ...step, edit }`), asi
 * esos pasos no quedan atados a un flujo. Lo que no se edita (el tipo de comprobante, el asociado, el comprobante que se
 * repite) no declara `edit`.
 */
export type StepEdit<S> = NonNullable<WizardStep<S>['edit']>;

/** `step` como dato editable: los pasos con el mismo `edit.id` se editan juntos. */
export function editable<S>(step: WizardStep<S>, edit: StepEdit<S>): WizardStep<S> {
  return { ...step, edit };
}

interface ReceiverData {
  readonly documentNumber?: number;
  readonly documentType?: BillingCommandInput['documentType'];
}

/**
 * "Consumidor final", o el documento como lo muestra el opcional del consumidor final (`describeConsumerIdentity`):
 * "CUIT 30-70996581-2", "CUIL 20-30123456-3", "DNI 30.123.456".
 */
function describeReceiver(state: ReceiverData): string {
  if (state.documentType === 'consumidor-final' || state.documentType === undefined) {
    return 'Consumidor final';
  }

  return describeConsumerIdentity({
    consumerDocumentNumber: state.documentNumber ?? 0,
    consumerDocumentType: state.documentType,
  });
}

/** A quien va el comprobante: el tipo de receptor y el documento, un solo dato. */
export const receiverEdit = <S extends ReceiverData>(): StepEdit<S> => ({
  describe: describeReceiver,
  id: 'receptor',
  label: 'Receptor',
});

/** La condicion frente al IVA del receptor, con el mismo texto que la lista. */
export const ivaConditionEdit = <
  S extends { readonly ivaCondition?: BillingCommandInput['ivaCondition'] },
>(): StepEdit<S> => ({
  describe: (state) => (state.ivaCondition ? formatIvaConditionLabel(ivaConditionCode(state.ivaCondition)) : ''),
  id: 'iva-receptor',
  label: 'Condición frente al IVA',
});

/** El concepto, con el nombre de la opcion. */
export const conceptEdit = <S extends { readonly concept?: BillingCommandInput['concept'] }>(): StepEdit<S> => ({
  describe: (state) => choiceName(conceptChoices(), state.concept) ?? '',
  id: 'concepto',
  label: 'Concepto',
});

/**
 * Un monto, con su moneda (`$ 1.000`, `1.000 USD`); `label` es la etiqueta de la fila y `describe` reemplaza el valor
 * (por ejemplo, "el total de la factura" en una nota que la anula).
 */
export const amountEdit = <S extends { readonly totalAmount?: number }>(
  label: string,
  currency: (state: S) => string | undefined,
  describe?: (state: S) => string | undefined,
): StepEdit<S> => ({
  describe: (state) => describe?.(state) ?? formatMoneyLabel(state.totalAmount, currency(state)) ?? '',
  id: 'monto',
  label,
});

/** Los datos del consumidor final (el par `cf:*` y `cf-final:*`): el documento, o "sin identificar". */
export const consumerEdit = <S>(advanced: (state: S) => AdvancedOptions): StepEdit<S> => ({
  describe: (state) => describeConsumerIdentity(advanced(state)),
  id: 'consumidor',
  label: 'Datos del consumidor final',
});

/** El CBU de la FCE escrito a mano y su alias, un solo dato. */
export const cbuEdit = <S extends { readonly cbu?: string; readonly cbuAlias?: string }>(): StepEdit<S> => ({
  describe: (state) => `${state.cbu ?? ''}${state.cbuAlias ? ` (${state.cbuAlias})` : ''}`,
  id: 'cbu',
  label: 'CBU y alias',
});

/** Los opcionales aplicados como `Etiqueta: valor`, separados con "; ", o "ninguno": una sola fila. */
export const optionalsEdit = <S, K extends string, O, C>(group: OptionalGroupDef<S, K, O, C>): StepEdit<S> => ({
  describe: (state, memo) => {
    const applied = describeOptionalGroup(group, state, memo);

    // Con "; ": los valores ya llevan comas ("dólares, cotización 1.420,50").
    return applied.length > 0 ? applied.map(({ label, value }) => `${label}: ${value}`).join('; ') : 'ninguno';
  },
  id: 'opcionales',
  label: 'Opcionales',
});
