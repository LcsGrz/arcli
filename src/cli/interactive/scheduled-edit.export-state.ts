import { type ExportJsonInput, readExportJsonInput } from '../../modules/export/export.json-input';
import type { ExportFlowState } from '../../modules/interactive/export-input';
import type { Back, WizardStep } from '../../modules/interactive/wizard';
import type { StoredPending } from '../../modules/pending/pending-store';
import { createExportVoucherGateway } from '../export-voucher-gateway';

import type { StepEdit } from './editable-data';
import { exportFlowLoaders, exportSteps } from './export.flow';
import { assistantClients } from './saved-clients';
import { assistantItems } from './saved-items';
import { answerOf, defineField, type Editing, type Field, type Flags, NO_MEMO } from './scheduled-edit.field';
import { loadExportTables } from './steps/export';

/* Lo programado de una E como estado de "Emitir factura E", para correr sus pasos sueltos. */

export const entryOf = (pending: StoredPending): ExportJsonInput => readExportJsonInput(pending.entrada ?? {});

/** Lo programado como estado del asistente de la E. */
export function stateOf(pending: StoredPending): ExportFlowState {
  const entry = entryOf(pending);

  return {
    activity: entry.actividad,
    clientName: entry.receptorNombre ?? entry.cliente,
    clientTaxId: entry.idImpositivo,
    currencyCode: pending.moneda,
    destinationCountry: entry.paisDestino === undefined ? undefined : String(entry.paisDestino),
    exchangeRate: entry.cotizacionMoneda,
    exportType: entry.tipoExpo ?? 2,
    incoterm: entry.incoterm,
    options: {
      clientCountryCuit: entry.cuitPais,
      commercialObservations: entry.observacionesComerciales,
      incotermDescription: entry.descripcionIncoterm,
      language: entry.idioma,
      observations: entry.observaciones,
    },
    paymentDate: entry.fechaPago,
    paymentTerms: entry.formaPago,
    permits: entry.permisos,
    sameCurrency: entry.mismaMoneda,
  };
}

/** Los pasos de "Emitir factura E" con esos nombres, con sus tablas. */
export async function exportStepsOf(
  { session }: Editing,
  names: readonly string[],
): Promise<Array<WizardStep<ExportFlowState>>> {
  const { config } = session.runtime;
  const gateway = createExportVoucherGateway(session.runtime);
  const steps = exportSteps(
    await loadExportTables(gateway),
    undefined,
    exportFlowLoaders(gateway),
    assistantClients(config),
    assistantItems(config),
  );

  return steps.filter(({ name }) => names.includes(name));
}

export async function askExport(
  editing: Editing,
  names: readonly string[],
  current: ExportFlowState,
): Promise<Back | ExportFlowState> {
  const steps = await exportStepsOf(editing, names);

  return answerOf(steps, current, Object.fromEntries(steps.map(({ name }) => [name, current])));
}

/** Un dato que es, tal cual, uno o más pasos del asistente. */
export function stepField(
  editing: Editing,
  def: {
    readonly edit: StepEdit<ExportFlowState>;
    readonly flags: (state: ExportFlowState) => Flags;
    readonly names: readonly string[];
  },
): Field {
  const current = stateOf(editing.shown);

  return defineField<ExportFlowState>({
    ask: () => askExport(editing, def.names, current),
    current,
    flags: def.flags,
    id: def.edit.id,
    label: def.edit.label,
    original: stateOf(editing.original),
    value: def.edit.describe(current, NO_MEMO),
  });
}
