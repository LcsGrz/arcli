import { isDeepStrictEqual } from 'node:util';

import { resolveBankAccountChoice } from '../../../modules/config/bank-account-choice';
import {
  type BankAccount,
  findBankAccount,
  listBankAccounts,
  type SavedBankAccounts,
} from '../../../modules/config/bank-accounts';
import { formatBankAccountLine, formatBankAccountOption } from '../../../modules/config/config.presenter';
import {
  type HabitualBankAccount,
  missingHabitualBankAccountNotice,
} from '../../../modules/interactive/habitual-prefill';
import { type InvoiceState, isFceInvoiceState } from '../../../modules/interactive/invoice-input';
import { bankAccountToSave } from '../../../modules/interactive/steps/config-offer';
import { validateCbu, validateOptionalCbuAlias } from '../../../modules/interactive/validators';
import { BACK, type WizardDependency, type WizardStep } from '../../../modules/interactive/wizard';
import { noticePanel, writeTerminalOutput } from '../../../ui';
import { editable, type StepEdit } from '../editable-data';
import { askTextStep, type Choice, chooseStep } from '../prompts';
import { offerSavingBankAccount } from '../save-to-config';
import { SKIP_HINT } from '../text-hints';

/** "Otra cuenta (escribir el CBU)" en la lista de cuentas. */
const OTHER = Symbol('otra cuenta');

export interface CbuStepsOptions<S> {
  /**
   * Pasos de los que sale `startAt`: si cambia su respuesta, la lista olvida la cuenta elegida y vuelve a arrancar en
   * la de `startAt` (en "Repetir", el comprobante que se repite).
   */
  readonly dependsOn?: readonly WizardDependency[];
  /**
   * La cuenta habitual del cliente guardado que es el receptor (`habitualBankAccountOf`): la lista arranca en ella. Si
   * ya no está guardada, se avisa y arranca en la predeterminada (o la única).
   */
  readonly habitual?: (state: S) => HabitualBankAccount | undefined;
  /** Un CBU con el que arranca la lista si está guardado: en "Repetir", el del original (P8). */
  readonly startAt?: (state: S) => string | undefined;
}

/**
 * La cuenta bancaria de la FCE, para "Emitir factura" y "Repetir". Sin cuentas guardadas, el CBU y su alias (Enter lo
 * omite, como sin `--alias`), como en la 2.7. Con dos o más (o con una que no es la predeterminada), "¿En qué cuenta te
 * pagan?" con cada una y "Otra cuenta", que sigue con el CBU y el alias; arranca en la elegida, en la de `startAt` si
 * está guardada, en la habitual del cliente (`habitual`) si está guardada o en la predeterminada. Con una sola, no se pregunta, pero "Cuenta bancaria" de "¿Qué datos
 * cambiamos?" abre la misma lista. Las reglas de qué cuenta va son las de `--cuenta` y `--cbu` (`buildInvoiceInput`).
 */
export function cbuSteps<S extends InvoiceState>(
  config: SavedBankAccounts,
  options: CbuStepsOptions<S> = {},
): Array<WizardStep<S>> {
  const { accounts, predeterminada } = listBankAccounts(config);
  const isDefault = (account: BankAccount) => account.cbu === predeterminada?.cbu;
  // Con una sola cuenta, que es la predeterminada, no hay nada que elegir: la lista se abre solo al editar.
  const listed = accounts.length > 1 || (accounts.length === 1 && !predeterminada);
  const asksCbu = (state: S): boolean =>
    isFceInvoiceState(state) && (accounts.length === 0 || state.bankAccount?.kind === 'otra');
  const choices: Array<Choice<string | typeof OTHER>> = [
    ...accounts.map((account) => ({
      name: formatBankAccountOption(account, isDefault(account)),
      value: account.nombre,
    })),
    { name: 'Otra cuenta (escribir el CBU)', value: OTHER },
  ];
  /**
   * Sin respuesta, la cuenta con la que arranca: la habitual del receptor si está guardada o la predeterminada, con la
   * regla de `--cuenta` (`resolveBankAccountChoice`), y la habitual que ya no está, para avisarla.
   */
  const implied = (state: S) => {
    const habitual = isFceInvoiceState(state) ? options.habitual?.(state) : undefined;
    const { account, missingHabitual } = resolveBankAccountChoice(
      { accounts, predeterminada },
      { habitual: habitual?.cuenta },
    );

    return { account, missing: missingHabitual === undefined ? undefined : habitual };
  };
  const marked = (state: S, previous: Partial<S> | undefined): string | typeof OTHER | undefined => {
    const answer = previous?.bankAccount;

    if (answer?.kind === 'otra') {
      return OTHER;
    }

    const startAt = options.startAt?.(state);

    return (
      (answer && findBankAccount(accounts, answer.nombre)) ??
      (startAt === undefined ? undefined : findBankAccount(accounts, startAt)) ??
      implied(state).account ??
      accounts[0]
    )?.nombre;
  };
  const edit: StepEdit<S> = {
    describe: (state) => {
      const chosen = state.bankAccount?.kind === 'guardada' ? state.bankAccount.nombre : undefined;
      const account = chosen === undefined ? undefined : findBankAccount(accounts, chosen);

      if (account) {
        return formatBankAccountLine(account, isDefault(account));
      }

      if (state.cbu) {
        return `${state.cbu}${state.cbuAlias ? ` (${state.cbuAlias})` : ''}`;
      }

      const start = implied(state).account;

      return start ? formatBankAccountLine(start, isDefault(start)) : '';
    },
    id: 'cbu',
    label: accounts.length > 0 ? 'Cuenta bancaria' : 'CBU y alias',
  };

  const habitualNotice: WizardStep<S> = {
    // No pregunta: solo el aviso de una cuenta habitual que ya no está, antes de la lista (o sin ella, con una sola).
    name: 'cuenta-habitual',
    run: async () => ({}) as Partial<S>,
    skip: () => true,
    skipNotice: async (state, { before }) => {
      const habitual = implied(state).missing;

      // Al editar, solo si cambió (otro cliente u otro comprobante).
      if (!habitual || (before !== undefined && isDeepStrictEqual(implied(before).missing, habitual))) {
        return;
      }

      writeTerminalOutput(
        noticePanel(
          missingHabitualBankAccountNotice(habitual, { asked: listed, start: predeterminada ?? accounts[0] }),
          'warning',
        ),
      );
    },
  };
  const steps: Array<WizardStep<S>> = [
    {
      name: 'cuenta',
      ...(options.dependsOn ? { dependsOn: options.dependsOn } : {}),
      onlyWhenEdited: () => !listed,
      run: async (state, { previous }) => {
        const choice = await chooseStep('¿En qué cuenta te pagan?', choices, marked(state, previous), undefined, {
          filter: true,
        });

        if (choice === BACK) {
          return BACK;
        }

        return (
          choice === OTHER
            ? { bankAccount: { kind: 'otra' } }
            : { bankAccount: { kind: 'guardada', nombre: choice }, cbu: undefined, cbuAlias: undefined }
        ) as Partial<S>;
      },
      skip: (state) => !isFceInvoiceState(state) || accounts.length === 0,
    },
    {
      name: 'cbu',
      run: async (_state, { previous }) => {
        const cbu = await askTextStep('CBU del emisor (22 dígitos):', {
          previousAnswer: previous?.cbu,
          validate: validateCbu,
        });

        return cbu === BACK ? BACK : ({ cbu, cbuAlias: undefined } as Partial<S>);
      },
      skip: (state) => !asksCbu(state),
    },
    {
      name: 'alias-cbu',
      run: async (_state, { previous }) => {
        const alias = await askTextStep('Alias del CBU:', {
          hint: SKIP_HINT,
          previousAnswer: previous?.cbuAlias,
          validate: validateOptionalCbuAlias,
        });

        return alias === BACK ? BACK : ({ cbuAlias: alias.trim() || undefined } as Partial<S>);
      },
      skip: (state) => !asksCbu(state),
    },
  ];

  return [habitualNotice, ...steps.map((step) => editable(step, edit))];
}

/**
 * Si ARCA autorizo la FCE con un CBU escrito a mano que no esta guardado, ofrece sumarlo a las cuentas, con el alias si
 * se escribio (REV-74, #16): dejada sin emitir o rechazada, no.
 */
export async function offerSavingCbu(
  config: SavedBankAccounts,
  state: InvoiceState,
  authorized: boolean,
): Promise<void> {
  await offerSavingBankAccount(bankAccountToSave(state, config, authorized));
}
