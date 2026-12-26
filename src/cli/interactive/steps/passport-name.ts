import { needsPassportName } from '../../../modules/billing/billing.passport-name';
import type { VoucherLetter } from '../../../modules/catalog/voucher-kind.types';
import { type ConsumerIdentity, resolveReceiverIdentity } from '../../../modules/interactive/consumer-identification';
import { type PassportName, receiverInputFields } from '../../../modules/interactive/receiver-document';
import { validateReceiverName } from '../../../modules/interactive/validators';
import { BACK, type Back, type WizardDependency, type WizardStep } from '../../../modules/interactive/wizard';
import { editable, receiverNameEdit } from '../editable-data';
import { askTextStep } from '../prompts';
import { SKIP_HINT } from '../text-hints';

type PassportNameState = Parameters<typeof receiverInputFields>[0] & {
  readonly advanced?: ConsumerIdentity;
  readonly passportName?: PassportName;
};

/** La pregunta del nombre del PDF (`askReceiverName`), antes de emitir: Esc vuelve. */
export function askPassportName(previous: string | undefined): Promise<Back | string> {
  return askTextStep('Nombre o razón social del receptor:', {
    hint: SKIP_HINT,
    previousAnswer: previous,
    validate: validateReceiverName,
  });
}

/** El documento del consumidor final, escrito desde el tope o en los opcionales. */
const consumerDocument = (step: string): WizardDependency => ({
  fields: ['advanced.consumerDocumentNumber', 'advanced.consumerDocumentType'],
  step,
});

/**
 * El nombre de un receptor con pasaporte en la B, opcional: sin él no se arma el Libro IVA (`needsPassportName`). Va
 * último, porque el pasaporte también puede ser el del consumidor final. Con otro documento, el nombre se olvida.
 */
export function passportNameStep<S extends PassportNameState>(options: {
  /** La respuesta, con el tipo del estado de cada flujo. */
  readonly answer: (passportName: PassportName) => Partial<S>;
  /** Los pasos del flujo de donde sale el receptor. */
  readonly dependsOn: readonly string[];
  readonly letter: (state: S) => VoucherLetter;
  /** Los pasos de los opcionales del flujo. */
  readonly optionals: string;
}): WizardStep<S> {
  const identityOf = (state: S) => resolveReceiverIdentity(state, state.advanced);

  return editable<S>(
    {
      dependsOn: [
        ...options.dependsOn,
        ...['cf:consumidor-numero', options.optionals, 'cf-final:consumidor-numero'].map(consumerDocument),
      ],
      name: 'nombre-pasaporte',
      run: async (state, { previous }) => {
        const name = await askPassportName(previous?.passportName?.name);

        return name === BACK ? BACK : options.answer({ documentNumber: identityOf(state).documentNumber ?? 0, name });
      },
      // Uno que ya trae el nombre (el de un cliente guardado sin documento) no lo pregunta.
      skip: (state) =>
        !needsPassportName({ letter: options.letter(state) }, identityOf(state).documentType) ||
        Boolean(receiverInputFields({ ...state, passportName: undefined }, identityOf(state)).receiverName),
    },
    receiverNameEdit((state) => receiverInputFields(state, identityOf(state)).receiverName),
  );
}
