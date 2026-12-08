import { BILLING_RULES } from '../../../modules/billing/billing.rules';
import type { BillingCommandInput } from '../../../modules/billing/billing.schemas';
import type { VoucherKindDefinition, VoucherLetter } from '../../../modules/billing/billing.types';
import type { BillingHabitual } from '../../../modules/clients/client-habitual';
import { clientDisplayName } from '../../../modules/clients/client-rules';
import type { StoredClient } from '../../../modules/clients/client-store';
import { clientDocumentType } from '../../../modules/clients/saved-client';
import type { AdvancedOptions, BillingRuleScope } from '../../../modules/interactive/billing-optionals';
import { availableChoice, type InteractiveChoice, receiverChoices } from '../../../modules/interactive/choices';
import { advancedWithHabitual, habitualOfReceiver } from '../../../modules/interactive/habitual-prefill';
import type { ReceiverFromPadron } from '../../../modules/interactive/receiver-document';
import { scopedRuleValidator } from '../../../modules/interactive/rule-validator';
import {
  activeSavedClient,
  type SavedClientChoice,
  savedClientChoice,
  savedClientConditionProblem,
  savedClientFitsReceiver,
  savedIvaConditionFor,
} from '../../../modules/interactive/saved-client-choice';
import { normalizeDocumentNumber } from '../../../modules/interactive/validators';
import {
  BACK,
  type Back,
  NOT_ASKED,
  type WizardDependency,
  type WizardStep,
} from '../../../modules/interactive/wizard';
import { noticePanel, writeTerminalOutput } from '../../../ui';
import { SAVED_CLIENTS_HELP, savedClientRows } from '../client-rows';
import { chooseFromFilterList, chooseStep, confirm } from '../prompts';
import { askDocumentNumber, askReceiverIvaCondition, type PadronCache } from '../receiver-padron';
import type { AssistantClients } from '../saved-clients';
import type { InteractiveSession } from '../session';

interface ReceiverStepState {
  readonly documentNumber?: number;
  readonly documentType?: BillingCommandInput['documentType'];
  readonly ivaCondition?: BillingCommandInput['ivaCondition'];
  /** El cliente guardado elegido (CLIENTES-1 PR 4): vale mientras sea el receptor (`activeSavedClient`). */
  readonly savedClient?: SavedClientChoice;
  /** Sus valores habituales que sirven para el comprobante (`withHabitualAdvanced`), para `HABITUAL_DEPENDENCIES`. */
  readonly savedClientHabitual?: BillingHabitual;
}

/** Los clientes guardados en el receptor (CLIENTES-1 PR 4): "Cliente guardado…" y el documento ya guardado (P4 b). */
interface ReceiverSavedClients<S> {
  readonly clients: AssistantClients;
  /** El comprobante que se emite: la regla de la condición guardada lo nombra ("no va en una Factura A"). */
  readonly voucherKind: (state: S) => VoucherKindDefinition | undefined;
  /**
   * Si se ofrecen en este comprobante; por defecto, sí. Una nota sobre un comprobante asociado (también uno de otro
   * sistema) no: `--cliente` no va con un asociado.
   */
  readonly offered?: (state: S) => boolean;
}

/** Los clientes guardados del paso, si se ofrecen en este comprobante. */
const offeredClients = <S>(saved: ReceiverSavedClients<S> | undefined, state: S) =>
  saved && (saved.offered?.(state) ?? true) ? saved : undefined;

interface ReceiverStepOptions<S> {
  /** Los pasos de los que salen la letra y si es FCE: si cambian, el tipo de receptor elegido antes no se ofrece. */
  readonly dependsOn?: readonly string[];
  /** Si es una FCE: como la A, solo admite CUIT (10015). */
  readonly electronicCredit?: (state: S) => boolean;
  /** La letra del comprobante: la A solo admite CUIT. */
  readonly letter: (state: S) => VoucherLetter;
  readonly message: (state: S) => string;
  /** Cuando no se pregunta el receptor (ya vino cargado, o la nota va sobre una factura). */
  readonly skip: (state: S) => boolean;
  /** Las reglas del flujo, para el numero: no puede ser el CUIT emisor (10069). */
  readonly rules: (state: S) => BillingRuleScope;
  /** Con los clientes guardados, "Cliente guardado…" arriba de todo y la pregunta del documento ya guardado. */
  readonly savedClients?: ReceiverSavedClients<S>;
}

/** El valor de "Cliente guardado…" entre los tipos de receptor. */
const SAVED_CLIENT = 'cliente-guardado';

type ReceiverAnswer = BillingCommandInput['documentType'] | typeof SAVED_CLIENT;

/**
 * Lo que el receptor toma de un cliente guardado: documento, condición (la guardada, si sirve) y el cliente. Sin
 * documento va como consumidor final, que solo admite esa condición (`validateDocumentIdentity`): uno sin documento con
 * otra condición guardada no llega acá (`savedClientConditionProblem` lo frena al elegirlo).
 */
function receiverFromSavedClient(choice: SavedClientChoice, letter: VoucherLetter): Partial<ReceiverStepState> {
  const receiver = { documentNumber: choice.documentNumber, documentType: choice.documentType, savedClient: choice };
  const saved = savedIvaConditionFor(receiver, letter);

  return {
    ...receiver,
    ivaCondition: choice.documentType === 'consumidor-final' ? 'consumidor-final' : saved,
  };
}

/**
 * La lista de "Cliente guardado…": solo los que sirven para la letra. Uno con una condición guardada que no sirve
 * muestra la regla del comando (decidida el 4/12) y vuelve a la lista. Esc vuelve a "¿A quién…?".
 */
async function chooseSavedClient(
  clients: readonly StoredClient[],
  voucherKind: VoucherKindDefinition | undefined,
  previous: SavedClientChoice | undefined,
): Promise<Back | StoredClient> {
  const rows = savedClientRows(clients);
  let marked = clients.find((client) => client.id === previous?.link.id);

  for (;;) {
    const client = await chooseFromFilterList('¿A qué cliente?', rows, {
      defaultValue: marked,
      help: SAVED_CLIENTS_HELP,
    });

    if (client === BACK) {
      return BACK;
    }

    const problem = voucherKind && savedClientConditionProblem(client, voucherKind);

    if (!problem) {
      return client;
    }

    writeTerminalOutput(
      noticePanel(`${problem.error} Elegí otro cliente, o volvé para cargar el receptor a mano.`, 'warning'),
    );
    marked = client;
  }
}

/** Arriba de los tipos de receptor, si hay algún cliente guardado que sirva para la letra. */
function withSavedClientChoice(
  choices: ReadonlyArray<InteractiveChoice<BillingCommandInput['documentType']>>,
  offered: boolean,
): Array<InteractiveChoice<ReceiverAnswer>> {
  return offered
    ? [
        { description: 'Uno de tus clientes, con sus datos', name: 'Cliente guardado…', value: SAVED_CLIENT },
        ...choices,
      ]
    : [...choices];
}

/**
 * P4 b: el documento escrito es el de un cliente guardado que sirve para el comprobante. "Sí, usar sus datos" es como
 * elegirlo de la lista; "No, seguir a mano", como siempre. Uno que no sirve (otro tipo de documento, del exterior o
 * con una condición que no va en la letra) no se ofrece: se sigue a mano.
 */
async function offerTypedSavedClient<S extends ReceiverStepState>(
  savedClients: ReceiverSavedClients<S>,
  state: S,
  receiver: { readonly electronicCredit: boolean; readonly letter: VoucherLetter },
  documentNumber: number,
): Promise<Partial<ReceiverStepState>> {
  const byHand = { documentNumber, savedClient: undefined };
  const client = await savedClients.clients.findByDocument(String(documentNumber));
  const voucherKind = savedClients.voucherKind(state);

  if (
    !client ||
    clientDocumentType(client) !== state.documentType ||
    !savedClientFitsReceiver(client, receiver.letter, receiver.electronicCredit) ||
    (voucherKind && savedClientConditionProblem(client, voucherKind))
  ) {
    return byHand;
  }

  const name = clientDisplayName(client);
  const use = await confirm(
    `Es tu cliente ${name}${/[.!?]$/.test(name) ? '' : '.'} ¿Usamos sus datos?`,
    'Sí, usar sus datos',
    'No, seguir a mano',
    undefined,
    // Sigue con otras preguntas: sin íconos (UI-49).
    { icons: { no: null, yes: null } },
  );

  return use ? receiverFromSavedClient(savedClientChoice(client, 'documento'), receiver.letter) : byHand;
}

/**
 * A quien va el comprobante (consumidor final, CUIT, DNI o CUIL, segun la letra) y, si no es consumidor final, el
 * numero. Cambiar el tipo descarta el numero anterior. Los comparten "Emitir factura" y las notas por periodo. Con
 * `savedClients`, "Cliente guardado…" carga documento y condicion y saltea el numero.
 */
export function receiverSteps<S extends ReceiverStepState>(
  options: ReceiverStepOptions<S>,
): [WizardStep<S>, WizardStep<S>] {
  return [
    {
      dependsOn: options.dependsOn,
      name: 'receptor',
      run: async (state, { previous }) => {
        const letter = options.letter(state);
        const electronicCredit = options.electronicCredit?.(state) ?? false;
        const saved = offeredClients(options.savedClients, state);
        const clients = saved
          ? (await saved.clients.list()).filter((client) => savedClientFitsReceiver(client, letter, electronicCredit))
          : [];
        const choices = withSavedClientChoice(receiverChoices(letter, electronicCredit), clients.length > 0);
        const previousSaved = previous?.savedClient?.from === 'lista' ? previous.savedClient : undefined;
        let marked: ReceiverAnswer | undefined = previousSaved ? SAVED_CLIENT : previous?.documentType;

        for (;;) {
          const answer = await chooseStep(options.message(state), choices, availableChoice(choices, marked));

          if (answer === BACK) {
            return BACK;
          }

          if (answer !== SAVED_CLIENT) {
            return {
              documentNumber: undefined,
              documentType: answer,
              ivaCondition: answer === 'consumidor-final' ? 'consumidor-final' : undefined,
              savedClient: undefined,
            } as Partial<S>;
          }

          const client = await chooseSavedClient(clients, saved?.voucherKind(state), previousSaved);

          if (client !== BACK) {
            return receiverFromSavedClient(savedClientChoice(client, 'lista'), letter) as Partial<S>;
          }

          marked = SAVED_CLIENT;
        }
      },
      skip: options.skip,
    },
    {
      // El texto y la validacion cambian con el tipo: un DNI escrito antes no se ofrece como CUIT.
      dependsOn: ['receptor'],
      name: 'documento',
      run: async (state, { previous }) => {
        const answer = await askDocumentNumber(state.documentType, previous?.documentNumber, undefined, (validate) =>
          scopedRuleValidator(
            BILLING_RULES,
            'documentNumber',
            options.rules(state),
            (value) => ({ documentNumber: normalizeDocumentNumber(value), documentType: state.documentType }),
            validate,
          ),
        );

        if (answer === BACK) {
          return BACK;
        }

        const documentNumber = normalizeDocumentNumber(answer);

        const saved = offeredClients(options.savedClients, state);

        if (!saved) {
          return { documentNumber, savedClient: undefined } as Partial<S>;
        }

        return (await offerTypedSavedClient(
          saved,
          state,
          { electronicCredit: options.electronicCredit?.(state) ?? false, letter: options.letter(state) },
          documentNumber,
        )) as Partial<S>;
      },
      // Un cliente de la lista ya trae su documento.
      skip: (state) =>
        state.documentType === 'consumidor-final' || state.savedClient?.from === 'lista' || options.skip(state),
      writes: ['documentNumber'],
    },
  ];
}

const HABITUAL_STEP = 'valores-habituales';

/**
 * Los pasos que precargan un valor habitual del cliente guardado (el concepto, la alícuota de la nota): si cambia ese
 * valor habitual del receptor (otro cliente, o ninguno), olvidan su respuesta y vuelven a precargar con los del
 * nuevo o con la config. Lo que se respondió a mano se conserva si el cambio no los toca (otro comprobante, el mismo
 * cliente u otro receptor sin valores habituales).
 */
export const habitualDependency = (key: keyof BillingHabitual): WizardDependency => ({
  fields: [`savedClientHabitual.${key}`],
  step: HABITUAL_STEP,
});

/**
 * Los valores habituales del receptor, sin preguntar nada: va después de los pasos del receptor. Si cambian, olvidan su
 * respuesta los pasos con `habitualDependency`. No depende del receptor: que este se vuelva a preguntar (por otro
 * comprobante) no los hace olvidar si el cliente es el mismo.
 */
export function habitualReceiverStep<S extends ReceiverStepState>(
  voucherKind: (state: S) => VoucherKindDefinition | undefined,
): WizardStep<S> {
  return {
    auto: (state) => ({ savedClientHabitual: habitualOfReceiver(state, voucherKind(state)) }) as Partial<S>,
    name: HABITUAL_STEP,
    run: async () => NOT_ASKED as Partial<S>,
  };
}

/**
 * Un paso del receptor que, si elige un cliente guardado (de la lista o por su documento), carga en los opcionales su
 * moneda y su alícuota habituales, como `--cliente`. Parte de los opcionales que llegan al paso (los de la config): otro
 * receptor no se lleva los del cliente anterior, y lo que se marque después en "¿Agregamos algo más?" les gana.
 */
export function withHabitualAdvanced<S extends ReceiverStepState>(
  step: WizardStep<S>,
  options: {
    readonly config: Parameters<typeof advancedWithHabitual>[3];
    readonly read: (state: S) => AdvancedOptions;
    readonly voucherKind: (state: S) => VoucherKindDefinition | undefined;
  },
): WizardStep<S> {
  return {
    ...step,
    run: async (state, runOptions) => {
      const answer = await step.run(state, runOptions);

      if (answer === BACK || answer === NOT_ASKED) {
        return answer;
      }

      const chosen = activeSavedClient({ ...state, ...answer });

      if (!chosen || chosen.link.id === activeSavedClient(state)?.link.id) {
        return answer;
      }

      return {
        ...answer,
        advanced: advancedWithHabitual(options.read(state), chosen, options.voucherKind(state), options.config),
      } as Partial<S>;
    },
  };
}

interface ReceiverIvaState extends ReceiverStepState {
  readonly receiver?: ReceiverFromPadron;
}

/**
 * La condicion frente al IVA del receptor, filtrada por la letra; con un CUIT propone la del padron. ARCA no la
 * devuelve de una factura emitida, asi que tambien se pregunta al repetirla o al hacerle una nota. Con consumidor final
 * no se pregunta. La comparten "Emitir factura", "Repetir" y las notas.
 *
 * Con un cliente guardado cuya condicion sirve para la letra (CLIENTES-1 PR 4), sin respuesta (la primera vez, o si un
 * `dependsOn` la olvido) no se pregunta, pero queda respondida: se cambia desde "No, editar datos" y, volviendo con
 * Esc, se pregunta con la guardada marcada. Al cliente guardado no se le consulta el padron.
 */
export function receiverIvaStep<S extends ReceiverIvaState>(options: {
  readonly session: InteractiveSession;
  readonly letter: (state: S) => VoucherLetter;
  /** Los pasos de donde salen la letra y el receptor: si cambian, la condicion elegida antes no se ofrece. */
  readonly dependsOn: readonly WizardDependency[];
  /** Ademas de consumidor final, cuando no se pregunta (por ejemplo, la del padron ya sirve para la letra). */
  readonly skip?: (state: S) => boolean;
}): WizardStep<S> {
  const { config } = options.session.runtime;
  // Uno por flujo (los pasos se arman en cada corrida): "Volver" y "No, editar datos" no consultan de nuevo el padron.
  const padron: PadronCache = new Map();

  return {
    dependsOn: options.dependsOn,
    name: 'iva-receptor',
    run: async (state, { previous }) => {
      const letter = options.letter(state);
      const saved = activeSavedClient(state);
      const silent = previous === undefined ? savedIvaConditionFor(state, letter) : undefined;

      if (silent !== undefined) {
        return { ivaCondition: silent } as Partial<S>;
      }

      const answer = await askReceiverIvaCondition(
        options.session,
        state,
        letter,
        config.ivaReceptorPorDefecto,
        previous?.ivaCondition ?? saved?.ivaCondition,
        padron,
        saved,
      );

      if (answer === BACK) {
        return BACK;
      }

      return (saved ? { ivaCondition: answer.ivaCondition } : answer) as Partial<S>;
    },
    skip: (state) => state.documentType === 'consumidor-final' || Boolean(options.skip?.(state)),
  };
}
