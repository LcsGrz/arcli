import { formatMoneyLabel } from '../../../modules/catalog/labels';
import { amountInputText, parseAmountInput } from '../../../modules/interactive/amount-input';
import { correctionDifference, expectedTotalProblem } from '../../../modules/interactive/correction';
import type { NoteKind } from '../../../modules/interactive/note-input';
import { validateAmount } from '../../../modules/interactive/validators';
import { BACK, type WizardDependency, type WizardStep } from '../../../modules/interactive/wizard';
import { noticePanel, writeTerminalOutput } from '../../../ui';
import { askTextStep } from '../prompts';

/** "De más" o "de menos": cuánto tendría que haber sido la factura, para calcular el monto de la nota. */
export function expectedTotalStep<S extends { readonly expectedTotal?: number }>(options: {
  readonly note: (state: S) => NoteKind;
  readonly invoiced: (state: S) => { readonly currency: string | undefined; readonly total: number };
  /** Lo que la nota toma de la diferencia. */
  readonly write: (difference: number, state: S) => Partial<S>;
  readonly dependsOn: readonly WizardDependency[];
  readonly skip: (state: S) => boolean;
}): WizardStep<S> {
  return {
    dependsOn: options.dependsOn,
    edit: {
      describe: (state) =>
        formatMoneyLabel(state.expectedTotal, options.invoiced(state).currency) ?? 'sin indicar todavía',
      id: 'monto',
      label: 'Cuánto tendría que haber sido',
    },
    name: 'total-esperado',
    run: async (state, { previous }) => {
      const { currency, total } = options.invoiced(state);
      const note = options.note(state);
      const answer = await askTextStep(
        `La factura salió por ${formatMoneyLabel(total, currency)}. ¿Cuánto tendría que haber sido?`,
        {
          previousAnswer: previous?.expectedTotal === undefined ? undefined : amountInputText(previous.expectedTotal),
          validate: (value) => {
            const valid = validateAmount(value);

            return valid === true ? (expectedTotalProblem(note, total, parseAmountInput(value) ?? 0) ?? true) : valid;
          },
        },
      );

      if (answer === BACK) {
        return BACK;
      }

      const expectedTotal = parseAmountInput(answer) ?? 0;
      const difference = correctionDifference(total, expectedTotal);

      writeTerminalOutput(
        noticePanel(`La nota va por la diferencia: ${formatMoneyLabel(difference, currency)}.`, 'info'),
      );

      return { ...options.write(difference, state), expectedTotal };
    },
    skip: options.skip,
  };
}
