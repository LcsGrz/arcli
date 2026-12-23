import type { BillingIvaCondition } from '../../../modules/billing/billing.schemas';
import type { HabitualFamily } from '../../../modules/clients/client-habitual';
import type { ClientInput } from '../../../modules/clients/client-input';
import type { BankAccounts } from '../../../modules/config/bank-accounts';
import { BACK, type Back } from '../../../modules/interactive/wizard';
import { EDIT_LABELS } from '../client-edit.flow';
import { askNewHabitual } from '../client-habitual';
import { ivaConditionChoices, splitEmails, validateEmails } from '../clients-shared';
import { askTextStep, chooseStep } from '../prompts';
import { SKIP_HINT } from '../text-hints';

/*
 * "¿Agregás más datos?" de Agregar un cliente: la lista de datos, sus preguntas y lo respondido al volver a ella.
 */

/** Los datos de "¿Agregás más datos?", en el orden en que se preguntan. */
export type ExtraField =
  'condicionIva' | 'contacto' | 'domicilio' | 'emails' | 'habitual' | 'nombreFantasia' | 'notas' | 'telefono';

export const EXTRA_FIELDS: ReadonlyArray<{
  readonly description?: string;
  readonly id: ExtraField;
  readonly label: string;
}> = [
  { id: 'nombreFantasia', label: EDIT_LABELS.nombreFantasia },
  { id: 'condicionIva', label: EDIT_LABELS.condicionIva },
  { id: 'domicilio', label: EDIT_LABELS.domicilio },
  { id: 'emails', label: EDIT_LABELS.emails },
  { id: 'telefono', label: EDIT_LABELS.telefono },
  { id: 'contacto', label: EDIT_LABELS.contacto },
  { id: 'notas', label: EDIT_LABELS.notas },
  { description: 'Lo que casi siempre le facturás', id: 'habitual', label: 'Valores habituales' },
];

/** Lo respondido en "¿Agregás más datos?", por dato: vuelve escrito si se vuelve a la lista y se marca otra vez. */
export type ExtraAnswers = Partial<Pick<ClientInput, ExtraField>>;

interface ExtraDefaults {
  /** Las cuentas de la config, para la cuenta bancaria habitual. */
  readonly bankAccounts: BankAccounts;
  readonly condicionIva?: BillingIvaCondition;
  readonly domicilio?: string;
}

/** Lo marcado y respondido en "¿Agregás más datos?", para volver a la lista. */
export interface ExtrasMemo {
  readonly answers: ExtraAnswers;
  readonly marked: readonly ExtraField[];
}

/** La pregunta de un dato extra, con lo respondido antes (o lo del padrón) escrito. Vacío, no se carga. */
async function askExtra(
  field: ExtraField,
  answers: ExtraAnswers,
  defaults: ExtraDefaults,
  family: HabitualFamily,
): Promise<Back | ExtraAnswers> {
  if (field === 'habitual') {
    const habitual = await askNewHabitual(family, defaults.bankAccounts, answers.habitual);

    return habitual === BACK ? BACK : { habitual: Object.keys(habitual).length > 0 ? habitual : undefined };
  }

  if (field === 'condicionIva') {
    const condition = await chooseStep(
      'Condición frente al IVA:',
      ivaConditionChoices(),
      answers.condicionIva ?? defaults.condicionIva,
      undefined,
      { filter: true },
    );

    return condition === BACK ? BACK : { condicionIva: condition };
  }

  const answered = field === 'emails' ? answers.emails?.join(', ') : answers[field];
  const answer = await askTextStep(`${field === 'emails' ? 'Emails, separados por coma' : EDIT_LABELS[field]}:`, {
    hint: SKIP_HINT,
    previousAnswer: answered ?? (field === 'domicilio' ? defaults.domicilio : undefined),
    validate: field === 'emails' ? validateEmails : undefined,
  });

  if (answer === BACK) {
    return BACK;
  }

  if (field === 'emails') {
    return { emails: answer.trim() ? splitEmails(answer) : undefined };
  }

  return { [field]: answer.trim() || undefined };
}

/**
 * Los datos marcados, de a uno: Esc vuelve al anterior y, desde el primero, a "¿Qué datos agregás?" (`back`). Lo
 * respondido vuelve en `answers` en los dos casos, para no escribirlo de nuevo.
 */
export async function askExtras(
  fields: readonly ExtraField[],
  answers: ExtraAnswers,
  defaults: ExtraDefaults,
  family: HabitualFamily,
): Promise<{ readonly answers: ExtraAnswers; readonly back: boolean }> {
  let current = answers;
  let index = 0;

  while (index >= 0 && index < fields.length) {
    const answer = await askExtra(fields[index] as ExtraField, current, defaults, family);

    if (answer === BACK) {
      index -= 1;
      continue;
    }

    current = { ...current, ...answer };
    index += 1;
  }

  return { answers: current, back: index < 0 };
}
