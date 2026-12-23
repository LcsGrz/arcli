import { Separator } from '@inquirer/core';

import { ivaConditionCode } from '../../modules/billing/arca-codes';
import { formatIvaConditionLabel } from '../../modules/billing/billing.labels';
import type { BillingIvaCondition } from '../../modules/billing/billing.schemas';
import type { ClientInput } from '../../modules/clients/client-input';
import { BACK, type Back } from '../../modules/interactive/wizard';
import { colorize, uiSymbol } from '../../ui';

import { actionChoice } from './action-choice';
import { askEditedValue, EDIT_FIELDS, type EditField } from './client-edit.flow';
import { splitEmails } from './clients-shared';
import { type Choice, chooseStep, fitPageSize } from './prompts';

/*
 * "¿Qué querés corregir?" de Agregar un cliente: después de un guardado que falló, lo cargado en una lista como la de
 * Editar, para cambiar el dato del error sin volver a empezar.
 */

const SAVE = 'guardar';

/** Un dato de lo cargado, como texto para la lista y la pregunta: los emails separados por coma, la condición por nombre. */
function inputValue(input: ClientInput, field: EditField): string | undefined {
  if (field === 'emails') {
    return input.emails?.join(', ');
  }

  return input[field];
}

/** Lo cargado con un dato cambiado: vacío lo saca, como en las preguntas de Agregar. */
function withInputValue(input: ClientInput, field: EditField, value: string): ClientInput {
  const rest: Record<string, unknown> = { ...input };

  delete rest[field];

  if (!value.trim()) {
    return rest as ClientInput;
  }

  return { ...rest, [field]: field === 'emails' ? splitEmails(value) : value.trim() };
}

/**
 * "¿Qué querés corregir?", después de un guardado que falló: una fila por dato con lo cargado (como Editar), con el
 * cursor en el del error, y "✓ Guardar" al pie, que vuelve a probar. El documento no está: con otro es otro cliente.
 * Esc vuelve sin guardar, a la última pregunta de Agregar.
 */
export async function correctClientInput(
  input: ClientInput,
  failedField: string | undefined,
  foreign: boolean,
): Promise<Back | ClientInput> {
  // Uno del exterior no tiene condición; uno de acá no tiene país, CUIT del país ni ID impositivo.
  const fields = EDIT_FIELDS.filter((field) => (foreign ? field.id !== 'condicionIva' : !field.foreign));
  // Uno del exterior va con nombre y país, como los pide Agregar; el resto se puede dejar vacío.
  const required = (field: EditField) =>
    field === 'condicionIva' || (foreign && (field === 'nombre' || field === 'paisDestino'));
  let current = input;
  let last: string = fields.some((field) => field.id === failedField) ? (failedField as string) : SAVE;

  for (;;) {
    const shown = (field: EditField) => {
      const value = inputValue(current, field);

      if (!value) {
        return colorize('sin cargar', 'muted');
      }

      return field === 'condicionIva' ? formatIvaConditionLabel(ivaConditionCode(value as BillingIvaCondition)) : value;
    };
    const choices: Array<Choice<string> | Separator> = [
      ...fields.map((field) => ({
        name: `${field.label} ${uiSymbol('dash')} ${shown(field.id)}`,
        short: field.label,
        value: field.id,
      })),
      new Separator(' '),
      actionChoice('check', 'Guardar', SAVE, { description: 'Guardar el cliente con lo corregido' }),
    ];
    const answer = await chooseStep('¿Qué querés corregir?', choices, last, fitPageSize(choices.length));

    if (answer === BACK || answer === SAVE) {
      return answer === BACK ? BACK : current;
    }

    last = answer;

    const field = fields.find((entry) => entry.id === answer);

    if (field) {
      const value = await askEditedValue(field, inputValue(current, field.id), !required(field.id));

      if (value !== BACK) {
        current = withInputValue(current, field.id, value);
      }
    }
  }
}
