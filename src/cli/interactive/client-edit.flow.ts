import { Separator } from '@inquirer/core';

import { AppError } from '../../lib/errors/app-error';
import { formatCuit } from '../../lib/identity/format-cuit';
import { ivaConditionCode, ivaConditionFromCode } from '../../modules/billing/arca-codes';
import { formatIvaConditionLabel } from '../../modules/billing/billing.labels';
import type { BillingIvaCondition } from '../../modules/billing/billing.schemas';
import { editClient } from '../../modules/clients/client-actions';
import {
  CLEARABLE_CLIENT_FIELDS,
  type ClearableClientField,
  type ClientEditInput,
  type ClientInput,
} from '../../modules/clients/client-input';
import { padronCuitOf } from '../../modules/clients/client-padron';
import { normalizeClientAlias } from '../../modules/clients/client-rules';
import type { StoredClient } from '../../modules/clients/client-store';
import { BACK, type Back } from '../../modules/interactive/wizard';
import { colorize, noticePanel, uiSymbol, writeTerminalOutput } from '../../ui';

import { actionChoice } from './action-choice';
import {
  type ClientsContext,
  countriesOf,
  ivaConditionChoices,
  LOCAL_DATA_WARNINGS,
  PADRON_WARNINGS,
  padronOptions,
  splitEmails,
  validateEmails,
  writeClientWarnings,
} from './clients-shared';
import { askTextStep, type Choice, chooseStep, fitPageSize } from './prompts';

/*
 * "Editar" desde la ficha de un cliente (CLIENTES-1 PR 4), como "Modificar configuración": cada dato con su valor, y
 * "Listo" guarda con `editClient`, lo mismo que `arcli clientes editar`.
 */

type EditField =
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

interface EditFieldDef {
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

const EDIT_FIELDS: readonly EditFieldDef[] = [
  { id: 'nombre', label: 'Razón social', value: (client) => client.nombre },
  { id: 'nombreFantasia', label: 'Nombre de fantasía', value: (client) => client.nombreFantasia },
  { id: 'alias', label: 'Alias', value: (client) => client.alias },
  {
    id: 'condicionIva',
    label: 'Condición frente al IVA',
    value: (client) => formatIvaConditionLabel(client.condicionIva),
  },
  { id: 'domicilio', label: 'Domicilio', value: (client) => client.domicilio },
  { id: 'emails', label: 'Emails', value: (client) => client.emails?.join(', ') },
  { id: 'telefono', label: 'Teléfono', value: (client) => client.telefono },
  { id: 'contacto', label: 'Persona de contacto', value: (client) => client.contacto },
  { id: 'notas', label: 'Notas', value: (client) => client.notas },
  {
    foreign: true,
    id: 'paisDestino',
    label: 'País',
    value: (client) => (client.pais === undefined ? undefined : String(client.pais)),
  },
  {
    foreign: true,
    id: 'cuitPais',
    label: 'CUIT del país',
    value: (client) => (client.cuitPais ? formatCuit(client.cuitPais) : undefined),
  },
  { foreign: true, id: 'idImpositivo', label: 'ID impositivo', value: (client) => client.idImpositivo },
];

const isClearable = (field: EditField): field is ClearableClientField =>
  (CLEARABLE_CLIENT_FIELDS as readonly string[]).includes(field);

/** Lo que se va a guardar con "Listo": el valor nuevo de cada dato (vacío, borrarlo) y si se refresca del padrón. */
interface EditDraft {
  readonly changes: Partial<Record<EditField, string>>;
  readonly padron: boolean;
}

const DONE = 'listo';
const PADRON = 'padron';

/** La pregunta de un dato, con el valor de antes escrito. */
async function askEditedValue(field: EditFieldDef, current: string | undefined): Promise<Back | string> {
  if (field.id === 'condicionIva') {
    return chooseStep('Condición frente al IVA:', ivaConditionChoices(), current as BillingIvaCondition | undefined);
  }

  const clearable = isClearable(field.id);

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

  return { ...(input as ClientInput), ...(clear.length > 0 ? { clear } : {}) };
}

/**
 * Editar, como "Modificar configuración": una fila por dato con su valor (lo cambiado, ya con el nuevo), "Actualizar
 * desde el padrón" (producción y con CUIT) y, al pie, "✓ Listo", que guarda. Esc vuelve sin guardar. Si otro ARCLI cambió el
 * cliente mientras tanto, lo dice y no pisa lo suyo.
 */
export async function editClientFlow(context: ClientsContext, client: StoredClient): Promise<void> {
  const fields = EDIT_FIELDS.filter((field) => !field.foreign || client.pais !== undefined);
  const canRefresh = context.runtime.environment === 'produccion' && padronCuitOf(client) !== undefined;
  let draft: EditDraft = { changes: {}, padron: false };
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
      await saveEdit(context, client, draft);

      return;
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

/** "Listo": guarda lo cambiado, o avisa que otro ARCLI lo cambió. Sin cambios, nada. */
async function saveEdit(context: ClientsContext, client: StoredClient, draft: EditDraft): Promise<void> {
  if (Object.keys(draft.changes).length === 0 && !draft.padron) {
    return;
  }

  try {
    const result = await editClient(context.clients.store, client.id, editInputOf(draft), {
      countries: countriesOf(context),
      expectedUpdatedAt: client.updatedAt,
      padron: padronOptions(context, undefined, true),
      refreshFromPadron: draft.padron,
    });

    writeClientWarnings(PADRON_WARNINGS, result.warnings);
    writeClientWarnings(LOCAL_DATA_WARNINGS, context.clients.backupWarnings());
    writeTerminalOutput(noticePanel('Se guardaron los cambios.', 'success'));
  } catch (error) {
    if (!(error instanceof AppError) || error.code !== 'CLIENT_CHANGED') {
      throw error;
    }

    writeTerminalOutput(
      noticePanel(
        'Otro ARCLI cambió este cliente mientras lo editabas: no se guardaron tus cambios. Abajo está lo que guardó; repetí el cambio si hace falta.',
        'warning',
      ),
    );
  }
}
