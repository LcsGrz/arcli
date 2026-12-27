import { Separator } from '@inquirer/core';
import { Command } from 'commander';

import { formatDateAsArcaDate, isoDateToArcaDate } from '../../lib/dates/arca-date';
import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { expected } from '../../lib/objects/expected';
import { formatShellCommand } from '../../lib/shell/shell-argument';
import { BACK, type Back } from '../../modules/interactive/wizard';
import { shortId } from '../../modules/pending/pending-commands';
import type { StoredPending } from '../../modules/pending/pending-store';
import { formatNothingEditedAsText, type ScheduledIn } from '../../modules/pending/scheduled.presenter';
import { systemClock } from '../../services/time/system-clock';
import { noticePanel, uiSymbol, writeTerminalOutput } from '../../ui';
import type { OpenScope } from '../commands/scheduled.command.shared';
import {
  draftEdit,
  readEdit,
  SAVE_NO_LABEL,
  SAVE_YES_LABEL,
  saveEdit,
  type ScheduledDraft,
} from '../commands/scheduled-edit.action';
import { registerEditOptions } from '../commands/scheduled-edit.options';
import { isPromptCancellation } from '../prompt-cancellation';

import { actionChoice } from './action-choice';
import { chooseStep, fitPageSize } from './prompts';
import { askToSave } from './schedule.flow';
import type { Flags } from './scheduled-edit.field';
import { dayField, fieldsOf } from './scheduled-edit.fields';
import type { InteractiveSession } from './session';
import { showAssistantError } from './show-assistant-error';

/*
 * "Editar" uno programado: la lista de sus datos (`scheduled-edit.fields.ts`), se cambia de a uno y con "Listo" se
 * confirma. Lo que arma son los flags de `arcli programadas editar`, leídos como los lee el comando: queda igual que con
 * él y el comando equivalente dice lo mismo. Cada cambio se arma entero al momento: uno que no se puede se dice y no
 * entra.
 */

const DONE = 'listo';

const paraOf = ({ contexto }: StoredPending): string => contexto?.programada?.para ?? '';

/** Los flags como los lee el comando, para que el resultado sea el mismo. */
function editOf(flags: Flags, pending: StoredPending) {
  const command = registerEditOptions(new Command()).exitOverride();

  command.parse([...flags], { from: 'user' });

  return readEdit(command, pending);
}

/** El comando que hace lo mismo. */
const editCommand = ({ environment, pending }: OpenScope & ScheduledIn, flags: Flags): string =>
  formatShellCommand(
    ['arcli', 'programadas', 'editar', shortId(pending), ...flags, `--${environment}`, '--emitir'],
    process.platform,
  );

/**
 * Cambiar uno programado. `session`: la de su CUIT y entorno. Sin confirmar no se toca nada; Esc en la lista vuelve a
 * lo programado.
 */
export async function runScheduledEdit(session: InteractiveSession, scheduled: OpenScope & ScheduledIn): Promise<void> {
  const original = scheduled.pending;
  const changed = new Map<string, Flags>();
  let draft: ScheduledDraft | undefined;
  let marked: string | undefined;

  /** Arma con `flags`; lo que no se puede se dice y queda lo de antes. */
  const apply = async (id: string, flags: Flags): Promise<void> => {
    const next = new Map(changed);

    if (flags.length > 0) {
      next.set(id, flags);
    } else {
      next.delete(id);
    }

    try {
      const all = [...next.values()].flat();

      draft = all.length > 0 ? await draftEdit(scheduled, editOf(all, original), false) : undefined;
      changed.clear();
      next.forEach((value, key) => changed.set(key, value));
    } catch (error) {
      if (isPromptCancellation(error)) {
        throw error;
      }

      await showAssistantError(error);
    }
  };

  // Uno que quedó atrás solo se puede cambiar diciendo también cuándo sale.
  if (isoDateToArcaDate(paraOf(original)) < formatDateAsArcaDate(systemClock.now())) {
    writeTerminalOutput(
      noticePanel(`Tenía que salir el ${formatArgentineDate(paraOf(original))}: elegí el día nuevo.`, 'warning'),
    );

    const day = dayField({ original, session, shown: original });
    const flags = await day.ask();

    if (flags === BACK) {
      return;
    }

    await apply(day.id, flags);
  }

  for (;;) {
    const fields = await fieldsOf({
      original,
      session,
      shown: draft?.nuevo ? { ...original, ...draft.nuevo } : original,
    });
    const choices = [
      ...fields.map((field) => ({
        name: `${field.label} ${uiSymbol('dash')} ${field.value}`,
        short: field.label,
        value: field.id,
      })),
      new Separator(' '),
      actionChoice('check', 'Listo', DONE),
    ];
    const choice = await chooseStep('¿Qué querés cambiar?', choices, marked, fitPageSize(choices.length));

    if (choice === BACK) {
      if (changed.size > 0) {
        writeTerminalOutput(noticePanel('No se cambió nada. Sigue programado como estaba.', 'muted'));
      }

      return;
    }

    if (choice !== DONE) {
      marked = choice;

      const flags = await expected(
        fields.find(({ id }) => id === choice),
        'el dato elegido',
      ).ask();

      if (flags !== BACK) {
        await apply(choice, flags);
      }

      continue;
    }

    if (!draft) {
      writeTerminalOutput(formatNothingEditedAsText(scheduled));

      return;
    }

    marked = DONE;

    const command = editCommand(scheduled, [...changed.values()].flat());
    const answer = await saveEdit<Back>(scheduled, draft, {
      ask: askToSave(() => command, { no: false as const, noLabel: SAVE_NO_LABEL, yesLabel: SAVE_YES_LABEL }),
      asks: true,
      command,
      json: false,
      notices: [],
    });

    if (answer !== BACK) {
      return;
    }
  }
}
