import type { Command } from 'commander';

import { formatDateAsArcaDate, isoDateToArcaDate } from '../../lib/dates/arca-date';
import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { InputValidationError } from '../../lib/errors/app-error';
import { expected } from '../../lib/objects/expected';
import { billingDefaultsFromConfig } from '../../modules/billing/billing.defaults';
import { assertSchedulableBilling } from '../../modules/billing/billing.pending';
import { previewBilling } from '../../modules/billing/billing.preview';
import type { BillingCommandInput } from '../../modules/billing/billing.schemas';
import type { UnnumberedVoucherRequest } from '../../modules/billing/voucher-request';
import { resolveBillingCurrencyCode } from '../../modules/catalog/currency-codes';
import { getExportVoucherKindByArcaType, isExportNote } from '../../modules/catalog/export-kinds';
import { getVoucherKindByArcaType, isNote } from '../../modules/catalog/voucher-kind-map';
import { clientVoucherName } from '../../modules/clients/clients.presenter';
import { canCompleteSavedClientFromPadron } from '../../modules/clients/saved-client';
import { isPadronLookupEnabled } from '../../modules/config/config.schemas';
import { previewExport } from '../../modules/export/export.emission';
import { readExportJsonInput } from '../../modules/export/export.json-input';
import { assertSchedulableExport, scheduledFromExport } from '../../modules/export/export.pending';
import { formatExportResultAsText } from '../../modules/export/export.presenter';
import type { ExportVoucherInput } from '../../modules/export/export.types';
import { assertSavedItemCurrencies } from '../../modules/items/saved-items';
import { clientLink } from '../../modules/pending/pending-retry-sales';
import type { QueuedPending, StoredPending } from '../../modules/pending/pending-store';
import { hasPricesOfTheDay } from '../../modules/pending/scheduled';
import {
  formatEditedAsText,
  formatEditQuestionAsText,
  formatNothingEditedAsText,
  notAloneNotice,
  notScheduledError,
  type ScheduledIn,
  serializeScheduled,
  unknownScheduledError,
} from '../../modules/pending/scheduled.presenter';
import {
  editedScheduled,
  entryToEdit,
  keepsItems,
  keepsReceiver,
  relinkItems,
  type ScheduledChange,
  scheduledChanges,
  type ScheduledEdit,
} from '../../modules/pending/scheduled-edit';
import { SCHEDULED_FACTS, scheduledChangeLines } from '../../modules/pending/scheduled-edit.presenter';
import { followingOf } from '../../modules/pending/scheduled-series';
import { runsAlone } from '../../modules/scheduled-task/scheduled-task';
import { ArcaClientFactory } from '../../services/arca/arca-client.factory';
import { systemClock } from '../../services/time/system-clock';
import { noticePanel, writeTerminalJson, writeTerminalOutput } from '../../ui';
import {
  certificateWarnings,
  type CliArcaRuntime,
  exportCertificateWarnings,
  resolveArcaRuntime,
} from '../arca-runtime';
import { createBillingGateways } from '../billing-gateways';
import { whereText } from '../emission-texts';
import { createExportVoucherGateway } from '../export-voucher-gateway';
import { equivalentCommandPanel } from '../interactive/equivalent-command-panel';
import { isInteractiveTerminal } from '../interactive-terminal';
import { savedClientsAccess } from '../local-clients';
import { openLocalVoucherRecords } from '../local-records';
import { resolveOutputJson } from '../output-json';
import { withPendingSpinner } from '../pending-spinner';
import { savedWarningsFor } from '../saved-warnings';
import { askToSchedule, showScheduledPreview } from '../schedule';
import { currentScheduledTask } from '../scheduled-task';
import { findPassedOptions } from '../skipped-options';
import { voucherEmailWarner } from '../voucher-email';
import { shortcutScope } from '../voucher-scope';

import { readBillingFlags } from './billing.command.flags';
import { billingOptionApplies } from './billing.command.options';
import { formatBillingOutputs } from './billing.command.output';
import { loadBillingSourcePlan } from './billing.command.parser';
import { scheduledBillingPending } from './billing.command.schedule';
import { readExportFlags } from './export.command.flags';
import { exportOptionFlags } from './export.command.options';
import { loadExportSourcePlan } from './export.command.parser';
import { writePendingNotices } from './pending.command.shared';
import { assertMonthly, clockOfDay, officialRateFor, readScheduleDay, type Schedule } from './schedule-flag';
import { REPEAT_FLAG, SCHEDULE_FLAG } from './schedule-flag.texts';
import { findScheduled } from './scheduled.action';
import { type OpenScope, readScope } from './scheduled.command.shared';
import {
  EDIT_EMIT_FLAG,
  editingOptions,
  isBillingFlag,
  WITHOUT_EMAIL_FLAG,
  WITHOUT_REPEAT_FLAG,
} from './scheduled-edit.options';
import { configToEmail } from './scheduled-email';
import { isWritten } from './written-flag';

/*
 * `arcli programadas editar`: cambia uno sin cancelarlo. Lo guardado hace de archivo de `--cargar`, así que se arma, se
 * controla y se muestra como uno nuevo. Hasta el sí no se toca nada, y al guardar vale solo si sigue como se leyó.
 */

const NOTHING_CHANGED = 'No se cambió nada.';

/** El comprobante de ese programado: qué opciones lleva y cómo se leen. */
function kindOf({ servicio, tipo }: StoredPending) {
  if (servicio === 'wsfex') {
    const kind = expected(getExportVoucherKindByArcaType(tipo), 'el tipo del programado');
    const own = exportOptionFlags(kind);

    return {
      applies: (flag: string) => own.has(flag),
      isNote: isExportNote(kind),
      readFlags: (command: Command) => readExportFlags(command, kind),
    };
  }

  const kind = expected(getVoucherKindByArcaType(tipo), 'el tipo del programado');

  return {
    applies: (flag: string) => isBillingFlag(flag) && billingOptionApplies(flag, shortcutScope(kind)),
    isNote: isNote(kind),
    readFlags: readBillingFlags,
  };
}

/** Los flags que son lo contrario de otro, y solo están acá. */
const OPPOSITES = [
  [WITHOUT_EMAIL_FLAG, '--email'],
  [WITHOUT_EMAIL_FLAG, '--asunto'],
  [WITHOUT_REPEAT_FLAG, REPEAT_FLAG],
] as const;

/** Lo que se pidió cambiar. Uno que no va en ese comprobante es un error: salteado, parecería que cambió. */
export function readEdit(command: Command, pending: StoredPending): ScheduledEdit {
  const { applies, isNote: isNoteKind, readFlags } = kindOf(pending);
  const passed = findPassedOptions(command, editingOptions(command));

  if (passed.length === 0) {
    throw new InputValidationError(
      `Falta qué cambiar. ${NOTHING_CHANGED}`,
      undefined,
      'Pasá las opciones con el dato nuevo, como `--monto 18000`, `--programar 28/12` o `--email otra@ejemplo.com`. Todas: `arcli programadas editar --ayuda`.',
    );
  }

  const foreign = passed.filter(
    (flag) =>
      ![SCHEDULE_FLAG, WITHOUT_EMAIL_FLAG, WITHOUT_REPEAT_FLAG].includes(flag) &&
      (!applies(flag) || (flag === REPEAT_FLAG && isNoteKind)),
  );

  if (foreign.length > 0) {
    throw new InputValidationError(
      `${foreign.map((flag) => `\`${flag}\``).join(', ')} no va en ${clientVoucherName(pending.tipo)}. ${NOTHING_CHANGED}`,
    );
  }

  for (const [flag, opposite] of OPPOSITES) {
    if (passed.includes(flag) && passed.includes(opposite)) {
      throw new InputValidationError(`Usá \`${flag}\` o \`${opposite}\`, no los dos.`);
    }
  }

  if (passed.includes(REPEAT_FLAG)) {
    assertMonthly(command);
  }

  const { programar } = command.optsWithGlobals<{ readonly programar?: string }>();

  return {
    ...(isWritten(command, SCHEDULE_FLAG) && programar !== undefined
      ? { day: readScheduleDay(programar, systemClock.now()) }
      : {}),
    flags: readFlags(command),
    ...(passed.includes(REPEAT_FLAG) ? { repeats: true } : {}),
    ...(passed.includes(WITHOUT_REPEAT_FLAG) ? { repeats: false } : {}),
    withoutEmail: passed.includes(WITHOUT_EMAIL_FLAG),
  };
}

export async function editScheduledFromFlags(id: string, command: Command): Promise<void> {
  const json = resolveOutputJson(command);
  const { notices, scheduled } = await findScheduled(command, id);

  await assertStillScheduled(scheduled, scheduled.pending);

  const edit = readEdit(command, scheduled.pending);
  const asks = !isWritten(command, EDIT_EMIT_FLAG);

  if (asks && (json || !isInteractiveTerminal())) {
    throw new InputValidationError(
      `Para cambiarlo sin que te preguntemos falta \`${EDIT_EMIT_FLAG}\`: ese día se emite con lo que muestra la vista previa. ${NOTHING_CHANGED}`,
    );
  }

  await saveEdit(scheduled, await draftEdit(scheduled, edit, json), { asks, json, notices });
}

/** Lo que ya salió, se canceló o cambió otro ARCLI no se puede cambiar: el error dice cómo está. */
export async function assertStillScheduled(scheduled: OpenScope & ScheduledIn, now: StoredPending): Promise<void> {
  if (now.estado !== 'programado') {
    throw await changedMeanwhile(scheduled, now);
  }
}

const changedMeanwhile = async (scheduled: OpenScope & ScheduledIn, now: StoredPending) =>
  notScheduledError({ ...scheduled, pending: now }, await followingOf(now, scheduled.pendings.store), NOTHING_CHANGED);

/** El día en que sale: el nuevo o el que tenía, que puede haber pasado sin que nadie lo corriera. */
function dayOf({ contexto }: StoredPending, { day }: ScheduledEdit): string {
  const para = contexto?.programada?.para ?? '';

  if (day === undefined && isoDateToArcaDate(para) < formatDateAsArcaDate(systemClock.now())) {
    throw new InputValidationError(
      `Tenía que salir el ${formatArgentineDate(para)}: para cambiarlo, decí también qué día sale, con \`${SCHEDULE_FLAG}\`. ${NOTHING_CHANGED}`,
    );
  }

  return day ?? isoDateToArcaDate(para);
}

/** Uno armado con lo pedido, todavía sin guardar. */
export interface ScheduledDraft extends Armed {
  readonly changes: readonly ScheduledChange[];
  /** Cómo quedaría. */
  readonly nuevo: QueuedPending;
  readonly runtime: CliArcaRuntime;
}

/** Lo arma como uno nuevo, con sus reglas y su vista previa, sin guardar nada. */
export async function draftEdit(
  scheduled: OpenScope & ScheduledIn,
  edit: ScheduledEdit,
  json: boolean,
): Promise<ScheduledDraft> {
  const { environment, pending } = scheduled;
  const day = dayOf(pending, edit);
  const repeats = edit.repeats ?? pending.contexto?.programada?.serie !== undefined;
  const schedule: Schedule = {
    clock: clockOfDay(day),
    officialRate: officialRateFor(repeats, systemClock.now()),
    repeats,
  };
  // Su CUIT ya es el de la corrida (`findScheduled`).
  const runtime = resolveArcaRuntime({ [environment]: true, json }, { service: pending.servicio });
  const armed = await (pending.servicio === 'wsfe' ? armBilling : armExport)({
    day,
    edit,
    pending,
    runtime,
    schedule,
  });
  const nuevo = editedScheduled(pending, armed.next);

  return { ...armed, changes: scheduledChanges(pending, nuevo, SCHEDULED_FACTS), nuevo, runtime };
}

/** Qué cambia, un renglón por dato: antes y ahora. */
const draftLines = (before: StoredPending, { changes, nuevo }: ScheduledDraft): readonly string[] =>
  scheduledChangeLines(changes, { after: nuevo, before });

/** Cómo se guarda. */
interface SaveOptions<A> {
  /** En el asistente, la pregunta: con lo que devuelve que no sea sí o no (Esc), no se guarda ni se dice nada. */
  readonly ask?: (panel: string, question: string) => Promise<A | boolean>;
  readonly asks: boolean;
  /** El comando equivalente del asistente, entre la vista previa y la pregunta. */
  readonly command?: string;
  readonly json: boolean;
  readonly notices: readonly string[];
}

/**
 * La vista previa entera, qué cambia, la pregunta si `asks`, y lo reemplaza si nadie lo tocó mientras tanto. Sin
 * cambios, lo dice y no guarda.
 */
export async function saveEdit<A = never>(
  scheduled: OpenScope & ScheduledIn,
  draft: ScheduledDraft,
  { ask = askSaving, asks, command, json, notices }: SaveOptions<A>,
): Promise<A | undefined> {
  const { environment, pending, pendings } = scheduled;
  const { changes, nuevo, runtime, warnings } = draft;
  const output = (now: StoredPending, avisos: readonly string[]) => ({
    ...serializeScheduled({ ...scheduled, pending: now }),
    datos: now.entrada ?? null,
    cambios: changes,
    avisos: [...notices, ...avisos],
  });

  if (changes.length === 0) {
    if (json) {
      writeTerminalJson(output(pending, warnings));
    } else {
      writeTerminalOutput(formatNothingEditedAsText(scheduled));
      // Uno puede decir por qué: una descripción no va si hay ítems.
      writePendingNotices([...notices, ...warnings]);
    }

    return undefined;
  }

  const certificate = showScheduledPreview(nuevo, draft, runtime);
  const alone = runsAlone(currentScheduledTask().status());
  const panel = formatEditQuestionAsText(nuevo, draftLines(pending, draft), alone);

  if (!json && command !== undefined) {
    writeTerminalOutput(equivalentCommandPanel(command));
  }

  if (!asks) {
    if (!json) {
      writeTerminalOutput(panel);
    }
  } else {
    const answer = await ask(panel, `¿Lo cambiamos ${whereText(environment)}?`);

    if (answer !== true) {
      if (answer !== false) {
        return answer;
      }

      writeTerminalOutput(noticePanel(`${NOTHING_CHANGED} Sigue programado como estaba.`, 'muted'));

      return undefined;
    }
  }

  const outcome = await readScope(scheduled, (store) => store.record(pending, { hecho: 'editado', nuevo }));

  if (outcome.kind !== 'done') {
    throw outcome.kind === 'not-found'
      ? unknownScheduledError(pending.id, false)
      : await changedMeanwhile(scheduled, outcome.pending);
  }

  const edited = { ...scheduled, pending: outcome.pending };

  if (json) {
    writeTerminalJson(
      output(edited.pending, [...certificate, ...(alone ? [] : [notAloneNotice(edited)]), ...warnings]),
    );
  } else {
    writeTerminalOutput(formatEditedAsText(edited));
    writePendingNotices(notices);
  }

  await pendings.writeNotices();

  return undefined;
}

export const SAVE_YES_LABEL = 'Sí, cambiarlo';
export const SAVE_NO_LABEL = 'No, dejarlo como estaba';

const askSaving = (panel: string, question: string) => askToSchedule(panel, question, SAVE_YES_LABEL, SAVE_NO_LABEL);

interface ArmOptions {
  readonly day: string;
  readonly edit: ScheduledEdit;
  readonly pending: StoredPending;
  readonly runtime: CliArcaRuntime;
  readonly schedule: Schedule;
}

/** Armado para el día en que sale, como al programar uno nuevo. */
interface Armed {
  readonly next: QueuedPending;
  /** Lo que se le mandaría a ARCA; en la E no hace falta afuera. */
  readonly request?: UnnumberedVoucherRequest;
  /** La vista previa. */
  readonly text: () => string;
  readonly warnings: readonly string[];
}

/** Con qué se lee lo editado, igual en las dos familias. */
async function openEdit({ edit, pending, runtime }: ArmOptions) {
  const saved = savedClientsAccess(runtime.config, { quiet: runtime.outputJson });
  const items = keepsItems(pending, edit) && hasPricesOfTheDay(pending) ? await saved.items() : [];

  return { file: entryToEdit(pending, edit, items), saved };
}

/** Lo que sigue vinculado a lo guardado: el cliente y los ítems que no se tocaron. */
const relink = <T extends BillingCommandInput | ExportVoucherInput>(input: T, { edit, pending }: ArmOptions): T => ({
  ...input,
  ...(keepsItems(pending, edit) ? { items: relinkItems(input.items, pending) } : {}),
  savedClient: input.savedClient ?? (keepsReceiver(pending, edit) ? clientLink(pending) : undefined),
});

/** Un asunto solo no manda nada. */
function assertSubjectHasEmail({ flags }: ScheduledEdit, { email }: { readonly email?: readonly string[] }): void {
  if (flags.asunto !== undefined && !email) {
    throw new InputValidationError(
      `\`--asunto\` va con un email, y este no se manda a nadie: sumá \`--email\`. ${NOTHING_CHANGED}`,
    );
  }
}

async function armBilling(options: ArmOptions): Promise<Armed> {
  const { day, edit, pending, runtime, schedule } = options;
  const { clock, officialRate, repeats } = schedule;
  const { config, environment } = runtime;
  const { file, saved } = await openEdit(options);
  const { shortcut } = expected(getVoucherKindByArcaType(pending.tipo), 'el tipo del programado');
  const plan = await loadBillingSourcePlan(
    { flags: edit.flags, source: file },
    shortcut,
    billingDefaultsFromConfig(config, { repeats }),
    {
      ...saved,
      padron: canCompleteSavedClientFromPadron(environment, isPadronLookupEnabled(config)),
    },
    clock,
  );
  // El tipo es el que se programó, aunque haya cambiado `emisor.facturaA`.
  const input = {
    ...relink(expected(plan.inputs[0], 'el comprobante programado'), options),
    voucherType: pending.tipo,
  };

  assertSavedItemCurrencies(input.items, resolveBillingCurrencyCode(input.currencyCode));
  assertSchedulableBilling(input, repeats);
  assertSubjectHasEmail(edit, input);

  const emailWarnings = voucherEmailWarner(await configToEmail(runtime, input, 'no cambiarlo'));
  const [item] = await withPendingSpinner(runtime.outputJson ? null : 'Consultando ARCA...', () =>
    previewBilling({
      clock,
      extraWarnings: certificateWarnings(runtime),
      gateways: createBillingGateways(new ArcaClientFactory().create(runtime)),
      inputWarnings: (written) => emailWarnings(written, true),
      officialRate,
      plan: { ...plan, inputs: [input] },
      runtime,
      savedWarnings: savedWarningsFor(runtime, undefined, pending.id),
    }),
  );
  const armed = expected(item, 'la vista previa del programado');

  return {
    next: scheduledBillingPending(armed, { config, day, repeats }),
    request: armed.preview.payload,
    text: () => formatBillingOutputs([armed.preview], { environment, raw: runtime.outputRaw }),
    warnings: armed.preview.warnings ?? [],
  };
}

async function armExport(options: ArmOptions): Promise<Armed> {
  const { edit, pending, runtime, schedule } = options;
  const { clock, officialRate, repeats } = schedule;
  const { environment } = runtime;
  const { file, saved } = await openEdit(options);
  const plan = await loadExportSourcePlan(
    { file: readExportJsonInput(file), flags: edit.flags },
    { emitterCuit: runtime.cuit, voucherKind: getExportVoucherKindByArcaType(pending.tipo) },
    saved.find,
    saved,
    clock,
  );
  const input = relink(plan.input, options);

  assertSchedulableExport(input, repeats);
  assertSubjectHasEmail(edit, input);

  const emailWarnings = voucherEmailWarner(await configToEmail(runtime, input, 'no cambiarlo'));
  const { preview, resolved } = await withPendingSpinner(runtime.outputJson ? null : 'Consultando WSFEX...', () =>
    previewExport({
      clock,
      extraWarnings: [...exportCertificateWarnings(runtime), ...plan.warnings, ...emailWarnings(input, true)],
      gateway: createExportVoucherGateway(runtime),
      input,
      officialRate,
      records: openLocalVoucherRecords(runtime),
      runtime,
      savedWarnings: savedWarningsFor(runtime, undefined, pending.id),
    }),
  );

  return {
    next: scheduledFromExport(input, resolved, { now: clock.now(), repeats }),
    text: () => formatExportResultAsText(preview, { environment, raw: runtime.outputRaw }),
    warnings: preview.warnings ?? [],
  };
}
