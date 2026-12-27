import type { Command } from 'commander';

import type { UnnumberedVoucherRequest } from '../../modules/billing/voucher-request';
import type { SavedChangeText } from '../../modules/local-data/saved-changes';
import { editApprovalLines, type ScheduledJson, serializeScheduled } from '../../modules/pending/scheduled.presenter';
import { type ScheduledFact, scheduledFacts } from '../../modules/pending/scheduled-edit';
import { SCHEDULED_FACTS, scheduledChangeTexts } from '../../modules/pending/scheduled-edit.presenter';
import { officialRateLines } from '../../modules/pending/scheduled-series.presenter';
import { runsAlone } from '../../modules/scheduled-task/scheduled-task';
import { writeTerminalJson } from '../../ui';
import { currentScheduledTask } from '../scheduled-task';

import { findScheduled } from './scheduled.action';
import { assertStillScheduled, draftEdit, readEdit } from './scheduled-edit.action';

/** Lo que muestra `arcli mcp` antes de cambiar uno (`SHOW_EDIT_COMMAND`). */
export interface ScheduledEditLook {
  readonly avisos: readonly string[];
  /** Vacío si no cambia nada. */
  readonly cambios: readonly SavedChangeText[];
  /** Como en `ScheduleQuestionJson`. */
  readonly cotizacionOficial: string | null;
  /** Lo que queda como estaba. */
  readonly datos: readonly SavedChangeText[];
  readonly notas: readonly string[];
  /** Si cambia a quién va: el documento o el nombre del receptor. */
  readonly receptorCambia: boolean;
  /** Lo que se le mandaría a ARCA, para buscar una igual ya emitida. Sin él, no se busca. */
  readonly solicitud?: UnnumberedVoucherRequest;
  /** Cómo quedaría. */
  readonly nuevo: ScheduledJson & { readonly datos: { readonly receptorNombre?: string } | null };
  readonly salenSolas: boolean;
  /** Lo guardado de lo que salió. */
  readonly version: string;
}

/** Cómo quedaría con lo pedido. No guarda nada. */
export async function showScheduledEdit(id: string, command: Command): Promise<void> {
  const { notices, scheduled } = await findScheduled(command, id);
  const { pending } = scheduled;

  await assertStillScheduled(scheduled, pending);

  const { changes, nuevo, request, warnings } = await draftEdit(scheduled, readEdit(command, pending), true);
  const after = { ...pending, ...nuevo };
  const salenSolas = runsAlone(currentScheduledTask().status());
  const changed = new Set(changes.map(({ dato }) => dato));
  // El email lo cambia solo la persona: de lo que no cambia, no salen las direcciones.
  const kept = SCHEDULED_FACTS.filter((dato) => !changed.has(dato) && dato !== 'email' && dato !== 'asunto');

  writeTerminalJson({
    avisos: [...notices, ...warnings],
    cambios: scheduledChangeTexts(changes, { after: nuevo, before: pending }),
    cotizacionOficial: officialRateLines(after)[0] ?? null,
    datos: scheduledChangeTexts(scheduledFacts(after, kept), { after: nuevo, before: pending }),
    notas: editApprovalLines(after, salenSolas, { inBox: true }),
    nuevo: { ...serializeScheduled({ ...scheduled, pending: after }), datos: after.entrada ?? null },
    receptorCambia: (['tipoDocumento', 'numeroDocumento', 'receptorNombre'] satisfies ScheduledFact[]).some((dato) =>
      changed.has(dato),
    ),
    salenSolas,
    solicitud: request,
    version: JSON.stringify(pending),
  });
}
