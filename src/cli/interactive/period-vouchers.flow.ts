import { basename, join, resolve } from 'node:path';

import { normalizeDroppedPath } from '../../lib/paths/dropped-path';
import { resolveCuit } from '../../modules/config/arca-profile';
import { isEquivalentCommandShown } from '../../modules/config/config.schemas';
import { BACK, type Back } from '../../modules/interactive/wizard';
import type { PeriodVouchers } from '../../modules/period-vouchers/period-vouchers';
import type { ClientFilter } from '../../modules/period-vouchers/period-vouchers.client';
import {
  buildPeriodVouchersCommand,
  type PeriodVouchersCommand,
} from '../../modules/period-vouchers/period-vouchers.command-line';
import {
  exportFileName,
  type ExportFormat,
  periodVouchersFile,
  type PeriodVouchersOwner,
} from '../../modules/period-vouchers/period-vouchers.export';
import { commandPanel, noticePanel, writeTerminalOutput } from '../../ui';
import { savedClientsAccess } from '../local-clients';
import { LOCAL_RECORDS_BUSY_TEXT, writeLocalDataNotices } from '../local-records';
import { formatPeriodVouchersAsText } from '../period-vouchers-output';
import { leftoverNotices, readPeriodVouchers, writePeriodVouchersExport } from '../period-vouchers-run';

import { actionChoice } from './action-choice';
import { waitForArca } from './arca-wait';
import { copyCommandKey } from './copy-command-key';
import { type AfterFetch, fetchMissing } from './period-vouchers-fetch.flow';
import { askFilter } from './period-vouchers-filters.flow';
import { askPeriod, type Period } from './period-vouchers-period.flow';
import { askTextStep, BACK_CHOICE, type Choice, chooseOne, chooseStep, confirm, isPromptCancellation } from './prompts';
import type { InteractiveSession } from './session';
import { showAssistantError } from './show-assistant-error';

/** Lo que se pidió; sin indicar, todos. */
export interface Filters {
  readonly cliente?: ClientFilter;
  readonly puntoVenta?: number;
  readonly tipo?: number;
}

/** La base, los clientes y los datos del dueño: lo mismo que arma `arcli comprobantes`. */
function contextOf(session: InteractiveSession) {
  const { runtime } = session;
  const { environment } = runtime;
  const owner: PeriodVouchersOwner = { cuit: resolveCuit(runtime.config), environment };

  const clients = savedClientsAccess(runtime.config, { quiet: true });
  /** Lee el período; con la base tomada por otro ARCLI, el spinner lo dice. */
  const load = (period: Period, filtros: Filters): Promise<PeriodVouchers> =>
    waitForArca(
      'Leyendo lo guardado en esta computadora...',
      (_signal, setText) =>
        readPeriodVouchers(
          runtime,
          owner,
          { clients: clients.list, filtros, now: new Date(), periodo: period.range },
          () => setText(LOCAL_RECORDS_BUSY_TEXT),
        ),
      { pending: true },
    );

  return { clients, load, owner, runtime, session };
}

export type PeriodContext = ReturnType<typeof contextOf>;

/** El comando que repite lo que se ve. */
function commandOf(
  { owner, runtime }: PeriodContext,
  period: Period,
  { cliente, puntoVenta, tipo }: Filters,
  extra: Pick<PeriodVouchersCommand, 'exportar' | 'reemplazar'> = {},
): string {
  return buildPeriodVouchersCommand(
    {
      ...period.input,
      ...extra,
      cliente: cliente && (cliente.alias ?? cliente.numeroDocumento ?? cliente.id),
      environment: owner.environment === runtime.config.entornoPorDefecto ? undefined : owner.environment,
      puntoVenta,
      tipo,
    },
    process.platform,
  );
}

function writeCommand({ runtime }: PeriodContext, command: string): void {
  if (isEquivalentCommandShown(runtime.config)) {
    writeTerminalOutput(commandPanel('Esto equivale a:', command));
  }
}

/** Formato y carpeta; si el archivo ya está, pregunta si reemplazarlo. Devuelve el comando de lo que escribió. */
async function exportPeriod(
  context: PeriodContext,
  period: Period,
  filters: Filters,
  result: PeriodVouchers,
): Promise<string | undefined> {
  const { owner } = context;
  let format: ExportFormat = 'csv';

  for (;;) {
    const chosen: Back | ExportFormat = await chooseStep<ExportFormat>(
      '¿En qué formato?',
      [
        { description: 'Para Excel', name: 'CSV', value: 'csv' },
        { description: 'Con la forma de `--json`', name: 'JSON', value: 'json' },
      ],
      format,
    );

    if (chosen === BACK) {
      return undefined;
    }

    format = chosen;

    const folder = await askTextStep('¿En qué carpeta lo guardamos?', {
      defaultValue: process.cwd(),
      hint: '(podés arrastrar la carpeta)',
    });

    if (folder === BACK) {
      continue;
    }

    const file = join(
      resolve(normalizeDroppedPath(folder, process.platform) || process.cwd()),
      exportFileName(period.range, format),
    );
    const content = periodVouchersFile(format, result, owner);
    let written = writePeriodVouchersExport(file, content, false);
    const replace = written.kind === 'exists';

    if (replace) {
      writeTerminalOutput(noticePanel(`Ya existe ${basename(written.path)} en esa carpeta.`, 'warning'));

      const confirmed = await confirm('¿Lo reemplazamos?', 'Sí, reemplazar', 'No, dejar el que está', undefined, {
        compactTop: true,
        defaultAnswer: false,
      });

      if (!confirmed) {
        return undefined;
      }

      written = writePeriodVouchersExport(file, content, true);
    }

    writeTerminalOutput(formatPeriodVouchersAsText(result, { environment: owner.environment, file: written.path }));
    writeLocalDataNotices(leftoverNotices(written.leftovers));

    return commandOf(context, period, filters, { exportar: written.path, reemplazar: replace });
  }
}

type Action = 'exportar' | 'filtrar' | 'periodo' | 'traer';

function actionsOf(result: PeriodVouchers): Array<Choice<Action>> {
  const found = result.records.length > 0;
  const filtered = Object.values(result.filtros).some((filter) => filter !== undefined);

  return [
    ...(found || filtered ? [actionChoice('edit', 'Filtrar', 'filtrar' as const)] : []),
    ...(found ? [actionChoice('check', 'Exportar', 'exportar' as const)] : []),
    ...(result.faltantes.length > 0 ? [actionChoice('check', 'Traer de ARCA los que faltan', 'traer' as const)] : []),
    actionChoice('edit', 'Cambiar el período', 'periodo' as const),
  ];
}

/**
 * El resultado de un período y lo que se puede hacer con él, hasta que se pide otro período (`periodo`) o volver a
 * Consultas (`BACK`). Los filtros quedan para el siguiente.
 */
async function browsePeriod(
  context: PeriodContext,
  period: Period,
  initial: Filters,
): Promise<{ readonly filters: Filters; readonly next: Back | 'periodo' }> {
  let filters = initial;
  let result: PeriodVouchers | undefined;
  let command = '';
  let last: Action | undefined;
  let afterResult: AfterFetch | undefined;

  for (;;) {
    if (!result) {
      result = await context.load(period, filters);
      writeTerminalOutput(formatPeriodVouchersAsText(result, { environment: context.owner.environment }));
      afterResult?.();
      afterResult = undefined;
      writeLocalDataNotices(context.clients.notices());
      command = commandOf(context, period, filters);
      writeCommand(context, command);
    }

    const actions = actionsOf(result);
    const shownCommand = command;
    const action = await chooseOne<Action | typeof BACK>(
      '¿Y ahora?',
      actions,
      actions.find((choice) => choice.value === last)?.value,
      {
        back: { label: BACK_CHOICE.name, value: BACK },
        escapeValue: BACK,
        filter: false,
        ...(isEquivalentCommandShown(context.runtime.config) ? { keys: [copyCommandKey(() => shownCommand)] } : {}),
      },
    );

    if (action === BACK) {
      return { filters, next: BACK };
    }

    last = action;

    if (action === 'periodo') {
      return { filters, next: 'periodo' };
    }

    // Un error al exportar o al traer se muestra y deja el resultado a mano.
    try {
      if (action === 'filtrar') {
        const chosen = await askFilter(context, period, filters);

        if (chosen !== BACK) {
          filters = chosen;
          result = undefined;
        }
      } else if (action === 'exportar') {
        const exported = await exportPeriod(context, period, filters, result);

        if (exported !== undefined) {
          command = exported;
          writeCommand(context, command);
        }
      } else {
        afterResult = await fetchMissing(context, result);

        if (afterResult) {
          result = undefined;
        }
      }
    } catch (error) {
      if (isPromptCancellation(error)) {
        throw error;
      }

      await showAssistantError(error);

      // Lo que se haya traído antes del error ya cuenta.
      if (action === 'traer') {
        result = undefined;
      }
    }
  }
}

/**
 * "Comprobantes de un período", como `arcli comprobantes`: el período y enseguida lo mismo que muestra el comando, con
 * su comando equivalente. Después se filtra, se exporta, se traen de ARCA los que faltan o se cambia el período.
 */
export async function runPeriodVouchersQuery(session: InteractiveSession): Promise<void> {
  const context = contextOf(session);
  let period: Period | undefined;
  let filters: Filters = {};

  for (;;) {
    const chosen = await askPeriod(period);

    if (chosen === BACK) {
      return;
    }

    period = chosen;

    const browsed = await browsePeriod(context, period, filters);

    if (browsed.next === BACK) {
      return;
    }

    filters = browsed.filters;
  }
}
