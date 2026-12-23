import type { ExistingClient, updateExistingClient } from '../../modules/clients/client-actions';
import type { ComparableClientField } from '../../modules/clients/client-existing';
import {
  existingClientFieldChoices,
  existingClientNotice,
  formatExistingClientAsText,
} from '../../modules/clients/client-existing.presenter';
import type { BankAccount } from '../../modules/config/bank-accounts';
import { BACK, type Back } from '../../modules/interactive/wizard';
import { noticePanel, uiSymbol, writeTerminalOutput } from '../../ui';
import type { LocalClients } from '../local-clients';

import { actionChoice } from './action-choice';
import { writeClientResult } from './clients-shared';
import { type Choice, chooseManyStep } from './prompts';

/*
 * Qué hacer con un cliente que ya está guardado, en `arcli clientes agregar` (en una terminal) y en Clientes › Agregar
 * del asistente: actualizarlo con todo lo nuevo, elegir qué datos o dejarlo. Cada uno dice cómo escribe lo distinto,
 * cómo pregunta y cómo guarda; el recorrido y sus textos son estos.
 */

/** La pregunta, debajo del panel con lo distinto. */
export const EXISTING_CLIENT_QUESTION = '¿Querés actualizarlo?';

/** Lo que se dice al no tocar nada ("No, dejarlo" o ningún dato elegido), en un `noticePanel` gris. */
const NOTHING_CHANGED_NOTICE = 'No se cambió nada.';

export const nothingChangedPanel = () => noticePanel(NOTHING_CHANGED_NOTICE, 'muted');

type UpdateOption = 'elegir' | 'no' | 'todo';

/** Botones: `✓` actualiza, `✎` elige los datos, `✕` lo deja (docs/design-system.md, "Botones de acción"). */
const UPDATE_OPTIONS: ReadonlyArray<Choice<UpdateOption>> = [
  actionChoice('check', 'Sí, actualizarlo con lo nuevo', 'todo', { description: 'Lo que no trae queda como está' }),
  actionChoice('edit', 'Elegir qué datos actualizar', 'elegir', {
    description: 'Marcás cuáles de los distintos pasan',
  }),
  actionChoice('cross', 'No, dejarlo como está', 'no'),
];

/** La respuesta: no tocarlo, o actualizarlo con todo lo distinto (sin `campos`) o con los elegidos. */
type ExistingClientAnswer =
  { readonly action: 'dejar' } | { readonly action: 'actualizar'; readonly campos?: readonly ComparableClientField[] };

/** Cómo pregunta cada uno: el comando con `chooseOne`, el asistente con `chooseStep` (Esc vuelve). */
type ChooseUpdateOption = (
  message: string,
  choices: ReadonlyArray<Choice<UpdateOption>>,
  defaultValue: UpdateOption,
) => Promise<Back | UpdateOption>;

/**
 * Las tres opciones, en "No" al empezar (actualizar reemplaza datos). "Elegir qué datos actualizar" marca cuáles de los
 * distintos pasan, una opción por dato con lo nuevo; Esc ahí vuelve a las tres opciones. `BACK`, Esc en las opciones.
 */
async function askExistingClientUpdate(
  existing: ExistingClient,
  choose: ChooseUpdateOption,
  bankAccounts: readonly BankAccount[],
): Promise<Back | ExistingClientAnswer> {
  let last: UpdateOption = 'no';

  for (;;) {
    const option = await choose(EXISTING_CLIENT_QUESTION, UPDATE_OPTIONS, last);

    if (option === BACK) {
      return BACK;
    }

    if (option !== 'elegir') {
      return option === 'todo' ? { action: 'actualizar' } : { action: 'dejar' };
    }

    last = option;

    const campos = await chooseManyStep(
      '¿Qué datos actualizamos?',
      existingClientFieldChoices(existing, bankAccounts).map((field) => ({
        name: `${field.label} ${uiSymbol('dash')} ${field.nuevo}`,
        short: field.label,
        value: field.campo,
      })),
    );

    if (campos !== BACK) {
      return { action: 'actualizar', campos };
    }
  }
}

/** Lo que cambia entre el comando y el asistente al resolver uno que ya está. */
export interface ExistingClientScreen {
  readonly bankAccounts: readonly BankAccount[];
  readonly choose: ChooseUpdateOption;
  readonly clients: Pick<LocalClients, 'takeBackupWarnings'>;
  /** De dónde viene lo nuevo, en la tabla de lo distinto; sin él, "Nuevo". */
  readonly newLabel?: string;
  /** Escribe el panel con lo distinto, arriba de la pregunta. */
  readonly show: (differences: string) => void;
  /** `updateExistingClient` con las opciones de cada uno. */
  readonly update: (campos?: readonly ComparableClientField[]) => ReturnType<typeof updateExistingClient>;
}

/**
 * Uno que ya está y algo nuevo para comparar: lo distinto y qué hacer, en "No" al empezar. "No" (o Esc) deja todo como
 * está, con un aviso gris y sin error; sin nada distinto, lo dice y tampoco es error. Lo que se actualiza sale como al
 * editar: la ficha con el pie `GUARDADO` y los avisos.
 */
export async function resolveExistingClient(existing: ExistingClient, screen: ExistingClientScreen): Promise<void> {
  const { bankAccounts } = screen;

  if (existing.differences.length === 0) {
    writeTerminalOutput(
      noticePanel(`${existingClientNotice(existing)} Los datos coinciden con los guardados.`, 'info'),
    );

    return;
  }

  screen.show(formatExistingClientAsText(existing, bankAccounts, screen.newLabel));

  const answer = await askExistingClientUpdate(existing, screen.choose, bankAccounts);
  const result = answer === BACK || answer.action === 'dejar' ? undefined : await screen.update(answer.campos);

  if (!result?.saved) {
    writeTerminalOutput(nothingChangedPanel());

    return;
  }

  writeClientResult(screen.clients, result, { bankAccounts, saved: true });
}
