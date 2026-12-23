import { Separator } from '@inquirer/core';

import { formatCuit } from '../../lib/identity/format-cuit';
import { ivaConditionCode, ivaConditionFromCode } from '../../modules/billing/arca-codes';
import { formatIvaConditionLabel } from '../../modules/billing/billing.labels';
import type { BillingIvaCondition } from '../../modules/billing/billing.schemas';
import { editClient } from '../../modules/clients/client-actions';
import {
  billingHabitualOf,
  exportHabitualOf,
  habitualFamilyOf,
  type HabitualKey,
  parseHabitualInput,
} from '../../modules/clients/client-habitual';
import {
  CLEARABLE_CLIENT_FIELDS,
  type ClearableClientField,
  type ClientEditInput,
  type ClientInput,
} from '../../modules/clients/client-input';
import { padronCuitOf } from '../../modules/clients/client-padron';
import { normalizeClientAlias } from '../../modules/clients/client-rules';
import type { StoredClient } from '../../modules/clients/client-store';
import { formatHabitualValue, HABITUAL_LABELS } from '../../modules/clients/clients.presenter';
import { type BankAccounts, listBankAccounts } from '../../modules/config/bank-accounts';
import { BACK, type Back } from '../../modules/interactive/wizard';
import { bold, colorize, noticePanel, uiSymbol, writeTerminalOutput } from '../../ui';

import { actionChoice } from './action-choice';
import { askHabitualValue, editableHabitualKeys } from './client-habitual';
import {
  clientErrorField,
  type ClientsContext,
  countriesOf,
  isCorrectableClientError,
  ivaConditionChoices,
  padronOptions,
  splitEmails,
  validateEmails,
  writeClientSaveError,
} from './clients-shared';
import { askTextStep, type Choice, chooseStep, fitPageSize } from './prompts';

/*
 * "Editar" desde la ficha de un cliente (CLIENTES-1 PR 4), como "Modificar configuración": cada dato con su valor, y
 * "Listo" guarda con `editClient`, lo mismo que `arcli clientes editar`.
 */

export type EditField =
  | 'alias'
  | 'condicionIva'
  | 'contacto'
  | 'cuitPais'
  | 'domicilio'
  | 'emails'
  | 'idImpositivo'
  | 'nombre'
  | 'nombreFantasia'
  | 'notas'
  | 'paisDestino'
  | 'telefono';

export interface EditFieldDef {
  readonly id: EditField;
  readonly label: string;
  /** Solo en un cliente del exterior. */
  readonly foreign?: boolean;
  readonly value: (client: StoredClient) => string | undefined;
}

/** Lo que dice un dato que no se puede vaciar, con su concordancia (la razón social es femenina). */
const NOT_EMPTY: Partial<Record<EditField, string>> = {
  nombre: 'La razón social no se puede dejar vacía.',
};

/** El nombre de cada dato en Agregar, Editar y "¿Qué querés corregir?". */
export const EDIT_LABELS: Readonly<Record<EditField, string>> = {
  alias: 'Alias',
  condicionIva: 'Condición frente al IVA',
  contacto: 'Persona de contacto',
  cuitPais: 'CUIT del país',
  domicilio: 'Domicilio',
  emails: 'Emails',
  idImpositivo: 'ID impositivo',
  nombre: 'Razón social',
  nombreFantasia: 'Nombre de fantasía',
  notas: 'Notas',
  paisDestino: 'País',
  telefono: 'Teléfono',
};

/** Los datos de un cliente que se cambian en el asistente, en orden: los usa también "¿Qué querés corregir?" al agregar. */
export const EDIT_FIELDS: readonly EditFieldDef[] = [
  { id: 'nombre', label: EDIT_LABELS.nombre, value: (client) => client.nombre },
  { id: 'nombreFantasia', label: EDIT_LABELS.nombreFantasia, value: (client) => client.nombreFantasia },
  { id: 'alias', label: EDIT_LABELS.alias, value: (client) => client.alias },
  {
    id: 'condicionIva',
    label: EDIT_LABELS.condicionIva,
    value: (client) => formatIvaConditionLabel(client.condicionIva),
  },
  { id: 'domicilio', label: EDIT_LABELS.domicilio, value: (client) => client.domicilio },
  { id: 'emails', label: EDIT_LABELS.emails, value: (client) => client.emails?.join(', ') },
  { id: 'telefono', label: EDIT_LABELS.telefono, value: (client) => client.telefono },
  { id: 'contacto', label: EDIT_LABELS.contacto, value: (client) => client.contacto },
  { id: 'notas', label: EDIT_LABELS.notas, value: (client) => client.notas },
  {
    foreign: true,
    id: 'paisDestino',
    label: EDIT_LABELS.paisDestino,
    value: (client) => (client.pais === undefined ? undefined : String(client.pais)),
  },
  {
    foreign: true,
    id: 'cuitPais',
    label: EDIT_LABELS.cuitPais,
    value: (client) => (client.cuitPais ? formatCuit(client.cuitPais) : undefined),
  },
  { foreign: true, id: 'idImpositivo', label: EDIT_LABELS.idImpositivo, value: (client) => client.idImpositivo },
];

const isClearable = (field: EditField): field is ClearableClientField =>
  (CLEARABLE_CLIENT_FIELDS as readonly string[]).includes(field);

/**
 * Lo que se va a guardar con "Listo": el valor nuevo de cada dato (vacío, borrarlo), el de cada valor habitual (`null`,
 * borrarlo) y si se refresca del padrón.
 */
interface EditDraft {
  readonly changes: Partial<Record<EditField, string>>;
  readonly habitual: Partial<Record<HabitualKey, null | string>>;
  readonly padron: boolean;
}

/** El valor de una fila de valor habitual en la lista: `habitual:concepto`. */
const HABITUAL_PREFIX = 'habitual:';

/** Los valores habituales guardados del cliente, de su familia, como texto para las preguntas. */
function storedHabitual(client: StoredClient): Partial<Record<HabitualKey, string>> {
  const family = habitualFamilyOf(client);
  const values: Readonly<Partial<Record<HabitualKey, number | string>>> =
    family === 'e' ? exportHabitualOf(client) : billingHabitualOf(client);

  return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, String(value)]));
}

/** Un valor habitual como se ve en la lista: normalizado como lo guarda `editClient` ("dol" es DOL). */
function describeHabitual(key: HabitualKey, value: string, bankAccounts: BankAccounts): string {
  const parsed = parseHabitualInput({ values: { [key]: value } }).values[key];

  return formatHabitualValue(key, parsed ?? value, bankAccounts.accounts);
}

const DONE = 'listo';
const PADRON = 'padron';

/** La pregunta de un dato, con el valor de antes escrito. `clearable`: si vacío lo borra (al editar, `isClearable`). */
export async function askEditedValue(
  field: Pick<EditFieldDef, 'id' | 'label'>,
  current: string | undefined,
  clearable: boolean = isClearable(field.id),
): Promise<Back | string> {
  if (field.id === 'condicionIva') {
    return chooseStep(
      'Condición frente al IVA:',
      ivaConditionChoices(),
      current as BillingIvaCondition | undefined,
      undefined,
      { filter: true },
    );
  }

  return askTextStep(`${field.id === 'emails' ? 'Emails, separados por coma' : field.label}:`, {
    hint: clearable && current ? '(vacío lo borra)' : undefined,
    previousAnswer: current,
    validate: (value) => {
      if (!value.trim()) {
        return clearable ? true : (NOT_EMPTY[field.id] ?? `${field.label} no se puede dejar vacío.`);
      }

      if (field.id === 'emails') {
        return validateEmails(value);
      }

      if (field.id === 'alias') {
        const alias = normalizeClientAlias(value);

        return alias.ok ? true : `El alias ${alias.reason}.`;
      }

      return true;
    },
  });
}

/** Lo cambiado, como lo recibe `editClient`: lo vacío de un dato que se puede vaciar, en `clear`. */
function editInputOf(draft: EditDraft): ClientEditInput {
  const habitualEntries = Object.entries(draft.habitual) as Array<[HabitualKey, null | string]>;
  const habitual = Object.fromEntries(habitualEntries.filter(([, value]) => value !== null));
  const clearHabitual = habitualEntries.filter(([, value]) => value === null).map(([key]) => key);
  const clear: ClearableClientField[] = [];
  const input: Record<string, unknown> = {};

  for (const [field, value] of Object.entries(draft.changes) as Array<[EditField, string]>) {
    if (!value.trim()) {
      if (isClearable(field)) {
        clear.push(field);
      }
    } else if (field === 'emails') {
      input.emails = splitEmails(value);
    } else {
      input[field] = value.trim();
    }
  }

  return {
    ...(input as ClientInput),
    ...(clear.length > 0 ? { clear } : {}),
    ...(Object.keys(habitual).length > 0 ? { habitual } : {}),
    ...(clearHabitual.length > 0 ? { clearHabitual } : {}),
  };
}

/** Lo que pasó con "Listo": si se guardó algo y los avisos del padrón, que van debajo de la ficha. */
export interface SavedEdit {
  readonly saved: boolean;
  readonly warnings: readonly string[];
}

/**
 * Editar, como "Modificar configuración": una fila por dato con su valor (lo cambiado, ya con el nuevo), "Actualizar
 * desde el padrón" (producción y con CUIT) y, al pie, "✓ Listo", que guarda. Esc vuelve sin guardar. Si otro ARCLI cambió el
 * cliente mientras tanto, lo dice y no pisa lo suyo. Devuelve lo guardado, si se guardó.
 */
export async function editClientFlow(context: ClientsContext, client: StoredClient): Promise<SavedEdit | undefined> {
  const fields = EDIT_FIELDS.filter((field) => !field.foreign || client.pais !== undefined);
  const canRefresh = context.runtime.environment === 'produccion' && padronCuitOf(client) !== undefined;
  // Los valores habituales de su familia, como `clientes editar` (`--concepto`… o, del exterior, `--incoterm`…).
  const saved = storedHabitual(client);
  const bankAccounts = listBankAccounts(context.runtime.config);
  const habitualKeys = editableHabitualKeys(habitualFamilyOf(client), saved, bankAccounts);
  let draft: EditDraft = { changes: {}, habitual: {}, padron: false };
  let last: string | undefined;

  for (;;) {
    const shown = (field: EditFieldDef) => {
      const changed = draft.changes[field.id];
      const value =
        changed === undefined
          ? field.value(client)
          : field.id === 'condicionIva'
            ? formatIvaConditionLabel(ivaConditionCode(changed as BillingIvaCondition))
            : changed.trim();

      return value ? value : colorize('sin cargar', 'muted');
    };
    const choices: Array<Choice<string> | Separator> = [
      ...fields.map((field) => ({
        name: `${field.label} ${uiSymbol('dash')} ${shown(field)}`,
        short: field.label,
        value: field.id,
      })),
      // Aparte, con su título, como en la ficha.
      new Separator(' '),
      new Separator(bold('Valores habituales')),
      ...habitualKeys.map((key) => {
        const value = key in draft.habitual ? draft.habitual[key] : saved[key];

        return {
          name: `${HABITUAL_LABELS[key]} ${uiSymbol('dash')} ${value ? describeHabitual(key, value, bankAccounts) : colorize('sin cargar', 'muted')}`,
          short: HABITUAL_LABELS[key],
          value: `${HABITUAL_PREFIX}${key}`,
        };
      }),
      ...(canRefresh
        ? [
            {
              description: 'Razón social, condición y domicilio, sin pisar lo que cambiaste acá',
              name: `Actualizar desde el padrón ${uiSymbol('dash')} ${draft.padron ? 'sí, al guardar' : 'no'}`,
              short: 'Actualizar desde el padrón',
              value: PADRON,
            },
          ]
        : []),
      // "Listo" va al pie, separado de los datos y arriba de "← Volver": es la acción, no un dato más.
      new Separator(' '),
      actionChoice('check', 'Listo', DONE, { description: 'Guardar los cambios' }),
    ];
    // Todas las filas, así "✓ Listo" se ve al abrir también en un cliente del exterior (12 datos).
    const answer = await chooseStep('¿Qué querés modificar?', choices, last, fitPageSize(choices.length));

    if (answer === BACK) {
      return;
    }

    last = answer;

    if (answer === PADRON) {
      draft = { ...draft, padron: !draft.padron };
      continue;
    }

    if (answer === DONE) {
      const outcome = await saveEdit(context, client, draft);

      if (outcome.kind === 'done') {
        return outcome.saved;
      }

      // No se guardó: de vuelta en la lista, con lo cambiado y el cursor en el dato del error.
      last = rowOfField(outcome.field, fields, habitualKeys, canRefresh) ?? DONE;
      continue;
    }

    if (answer.startsWith(HABITUAL_PREFIX)) {
      const key = answer.slice(HABITUAL_PREFIX.length) as HabitualKey;
      const current = key in draft.habitual ? (draft.habitual[key] ?? undefined) : saved[key];
      const value = await askHabitualValue(key, current, current !== undefined, bankAccounts);

      if (value !== BACK) {
        draft = { ...draft, habitual: { ...draft.habitual, [key]: value } };
      }

      continue;
    }

    const field = fields.find((entry) => entry.id === answer);

    if (!field) {
      continue;
    }

    const current =
      draft.changes[field.id] ??
      (field.id === 'condicionIva' ? ivaConditionFromCode(client.condicionIva) : field.value(client));
    const value = await askEditedValue(field, current);

    if (value !== BACK) {
      draft = { ...draft, changes: { ...draft.changes, [field.id]: value } };
    }
  }
}

/** La fila de la lista del dato que nombra un error (`detalles.campo`), si está en la lista. */
function rowOfField(
  field: string | undefined,
  fields: readonly EditFieldDef[],
  habitualKeys: readonly HabitualKey[],
  canRefresh: boolean,
): string | undefined {
  if (field === undefined) {
    return undefined;
  }

  if (field === PADRON) {
    return canRefresh ? PADRON : undefined;
  }

  if (fields.some((entry) => entry.id === field)) {
    return field;
  }

  return (habitualKeys as readonly string[]).includes(field) ? `${HABITUAL_PREFIX}${field}` : undefined;
}

/** Lo que pasó con "Listo": terminó (guardado, sin cambios o cambiado por otro ARCLI) o vuelve a la lista. */
type SaveOutcome =
  { readonly field?: string; readonly kind: 'corregir' } | { readonly kind: 'done'; readonly saved?: SavedEdit };

/**
 * "Listo": guarda lo cambiado y devuelve los avisos del padrón, o avisa que otro ARCLI lo cambió. Sin cambios, nada. La
 * ficha con el pie `GUARDADO` la muestra quien abrió la edición, que igual la vuelve a mostrar. Un error que se arregla
 * desde la lista (un alias de otro, un país que no existe, el padrón que no respondió) se avisa y vuelve a la lista, sin
 * perder lo cambiado.
 */
async function saveEdit(context: ClientsContext, client: StoredClient, draft: EditDraft): Promise<SaveOutcome> {
  if (Object.keys(draft.changes).length === 0 && Object.keys(draft.habitual).length === 0 && !draft.padron) {
    return { kind: 'done' };
  }

  try {
    const result = await editClient(context.clients.store, client.id, editInputOf(draft), {
      bankAccounts: listBankAccounts(context.runtime.config).accounts,
      countries: countriesOf(context),
      expectedUpdatedAt: client.updatedAt,
      padron: padronOptions(context, undefined, true),
      refreshFromPadron: draft.padron,
    });

    return { kind: 'done', saved: { saved: result.saved, warnings: result.warnings } };
  } catch (error) {
    if (!isCorrectableClientError(error)) {
      throw error;
    }

    if (error.code === 'CLIENT_CHANGED') {
      writeTerminalOutput(
        noticePanel(
          'Otro ARCLI cambió este cliente mientras lo editabas: no se guardaron tus cambios. Abajo está lo que guardó; repetí el cambio si hace falta.',
          'warning',
        ),
      );

      return { kind: 'done' };
    }

    writeClientSaveError(error);

    // El padrón que no respondió no nombra un dato: con "Actualizar desde el padrón" marcado, el cursor va ahí.
    return { field: clientErrorField(error) ?? (draft.padron ? PADRON : undefined), kind: 'corregir' };
  }
}
