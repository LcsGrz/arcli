import { Separator } from '@inquirer/core';

import { BACK } from '../../modules/interactive/wizard';
import {
  formatCancelledAsText,
  formatNothingScheduledAsText,
  formatScheduledAsText,
  formatScheduledDetailAsText,
  type ScheduledIn,
  scheduledOptionName,
} from '../../modules/pending/scheduled.presenter';
import { runsAlone } from '../../modules/scheduled-task/scheduled-task';
import { aloneText } from '../../modules/scheduled-task/scheduled-task.presenter';
import { noticePanel, writeTerminalOutput } from '../../ui';
import { writePendingNotices } from '../commands/pending.command.shared';
import { cancelQuestion, discardScheduled, readScheduled } from '../commands/scheduled.action';
import { type OpenScope, openScopes, readScopes } from '../commands/scheduled.command.shared';
import { activateScheduledTask, activationQuestion, deactivateScheduledTask } from '../commands/scheduled-task.action';
import { continueWithIssuer, withOwnIssuer } from '../config-service';
import { confirmBelow } from '../confirm-below';
import { currentScheduledTask } from '../scheduled-task';
import type { GlobalCliOptions } from '../types';

import { actionChoice } from './action-choice';
import { SCHEDULE_LABEL } from './emission-prompt';
import { chooseStep, fitPageSize } from './prompts';
import { runScheduledEdit } from './scheduled-edit.flow';
import { createInteractiveSession } from './session';
import { showingErrors } from './show-assistant-error';

/*
 * "Programados" del menú: lo de `arcli programadas`, `ver`, `cancelar`, `activar` y `desactivar`, de todos los CUIT, con
 * los mismos textos. Emitirlos a mano queda en `arcli programadas correr`.
 */

const ACTIVATE = 'activar';
const DEACTIVATE = 'desactivar';
const ACTIVATE_LABEL = 'Que salgan solos';
const DEACTIVATE_LABEL = 'Que no salgan solos';
const HOW_TO = `Para programar uno, al emitirlo elegí "${SCHEDULE_LABEL}".`;

/** Lo de ese CUIT, sin cambiar el que está en uso en el asistente. */
const inIssuer = <T>(cuit: string, run: () => T): T =>
  withOwnIssuer(cuit, () => {
    continueWithIssuer(cuit);

    return run();
  });

/** El botón está si hay alguno programado o si la tarea está activa. Sin poder saberlo, no: no frena el menú. */
export async function hasScheduled(options: GlobalCliOptions): Promise<boolean> {
  try {
    if (currentScheduledTask().status().active) {
      return true;
    }

    const { read } = await readScopes(openScopes(options), (store) => store.listScheduled());

    return read.some(({ found }) => found.length > 0);
  } catch {
    return false;
  }
}

/** Uno entero y, si todavía espera su día, cambiarlo o cancelarlo. */
async function showScheduled(scheduled: OpenScope & ScheduledIn, options: GlobalCliOptions): Promise<void> {
  const { cuit } = scheduled.issuer;

  writeTerminalOutput(inIssuer(cuit, () => formatScheduledDetailAsText(scheduled)));

  if (scheduled.pending.estado !== 'programado') {
    writeTerminalOutput(noticePanel('Ya pasó su día: se resuelve en "comprobantes pendientes".', 'muted'));
  }

  const action = await chooseStep<'cancelar' | 'editar'>(
    '¿Qué hacemos con este?',
    scheduled.pending.estado === 'programado'
      ? [actionChoice('edit', 'Editar', 'editar' as const), actionChoice('cross', 'Cancelarlo', 'cancelar' as const)]
      : [],
  );

  if (action === BACK) {
    return;
  }

  if (action === 'editar') {
    // Con la config de su CUIT y su entorno, hasta que termine.
    await inIssuer(cuit, () =>
      runScheduledEdit(createInteractiveSession({ ...options, [scheduled.environment]: true }), scheduled),
    );

    return;
  }

  const cancelled = await discardScheduled(scheduled, () =>
    confirmBelow(...inIssuer(cuit, () => cancelQuestion(scheduled))),
  );

  if (cancelled) {
    writeTerminalOutput(formatCancelledAsText(cancelled));
  }

  await scheduled.pendings.writeNotices();
}

/** La misma pregunta que `arcli programadas activar`; con "No" no es un error. */
async function activate(): Promise<void> {
  const question = await activationQuestion();

  if (question && !(await confirmBelow(...question))) {
    return;
  }

  await activateScheduledTask(true, false);
}

/** Los botones de la tarea, según cómo está. */
function taskChoices() {
  const status = currentScheduledTask().status();

  return [
    ...(runsAlone(status) ? [] : [actionChoice('check', ACTIVATE_LABEL, ACTIVATE)]),
    ...(status.active ? [actionChoice('cross', DEACTIVATE_LABEL, DEACTIVATE)] : []),
  ];
}

/** La lista, hasta volver. */
export async function runScheduledFlow(options: GlobalCliOptions): Promise<void> {
  for (;;) {
    const scopes = openScopes(options);
    const { groups, memory, notices, status } = await readScheduled(scopes, inIssuer);
    const alone = aloneText(status, memory?.ultimaVez, `, elegí "${ACTIVATE_LABEL}"`);
    // Con más de un CUIT o entorno, cada fila dice el suyo.
    const several = groups.length > 1;
    const all = groups.flatMap(({ found, scope }) => found.map((pending) => ({ ...scope, pending })));

    for (const [index, { found, scope }] of groups.entries()) {
      // Si salen solos vale para todos: se dice una vez, al pie del último.
      const footer = index === groups.length - 1 ? [alone] : [];

      writeTerminalOutput(inIssuer(scope.issuer.cuit, () => formatScheduledAsText(found, scope, alone, footer)));
    }

    if (all.length === 0) {
      writeTerminalOutput(formatNothingScheduledAsText(alone, HOW_TO));
    }

    writePendingNotices(notices);
    await Promise.all(groups.map(({ scope }) => scope.pendings.writeNotices()));

    const task = taskChoices();
    const rows = all.map((item, index) => ({
      name: scheduledOptionName(item.pending, several ? item : undefined),
      value: String(index),
    }));
    const choices = [...rows, ...(rows.length > 0 && task.length > 0 ? [new Separator(' ')] : []), ...task];
    const choice = await chooseStep<string>(
      '¿Qué hacemos con los programados?',
      choices,
      undefined,
      fitPageSize(choices.length),
    );

    if (choice === BACK) {
      return;
    }

    await showingErrors(async () => {
      if (choice === ACTIVATE) {
        await activate();
      } else if (choice === DEACTIVATE) {
        await deactivateScheduledTask(false);
      } else {
        const chosen = all[Number(choice)];

        if (chosen) {
          await showScheduled(chosen, options);
        }
      }
    });
  }
}
