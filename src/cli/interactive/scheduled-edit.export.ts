import { expected } from '../../lib/objects/expected';
import { isForeignCurrency } from '../../modules/billing/billing.currency';
import { type ExportVoucherKind, isExportNote } from '../../modules/catalog/export-kinds';
import { BILLS_EXPORT_TYPE } from '../../modules/catalog/export-values';
import { DEFAULT_EXPORT_PAYMENT_TERMS } from '../../modules/export/export.payload';
import type { ExportFlowState } from '../../modules/interactive/export-input';
import type { ExportOptionKey, ExportOptions } from '../../modules/interactive/export-optionals';
import { createExportVoucherGateway } from '../export-voucher-gateway';

import {
  activityEdit,
  exportCurrencyEdit,
  exportPaymentEdit,
  paymentDateEdit,
  paymentTermsEdit,
} from './export-editable-data';
import { exportOptionalsGroup } from './export-options';
import { pointOfSaleField } from './scheduled-edit.billing';
import { currencyField } from './scheduled-edit.currency';
import { exportStepsOf, stateOf, stepField } from './scheduled-edit.export-state';
import { answerOf, defineField, type Editing, type Field, type Flags, NO_MEMO } from './scheduled-edit.field';

/* Los datos de la E en "Editar": cada pregunta es un paso de "Emitir factura E", corrido suelto. */

/** Las preguntas de un opcional de la E, o una sola de ellas. */
function optionalField(
  editing: Editing,
  key: ExportOptionKey,
  def: {
    readonly flags: (options: ExportOptions) => Flags;
    readonly id?: string;
    readonly label?: string;
    readonly only?: string;
    readonly value?: (options: ExportOptions) => string;
  },
): Field {
  const { shown, original, session } = editing;
  const current = stateOf(shown);
  const gateway = createExportVoucherGateway(session.runtime);
  const group = exportOptionalsGroup<ExportFlowState>({
    context: (state) => ({
      defaultLanguage: 'Español',
      exportType: expected(state.exportType, 'el tipo de exportación'),
      incoterm: state.incoterm ? { code: state.incoterm, description: state.incotermName } : undefined,
      languages: () => gateway.asking.getLanguages(),
      rules: {
        context: () => ({ today: '', undecidedVoucherDate: true }),
        draft: (patch) => patch,
      },
    }),
    name: 'opcionales',
    read: (state) => state.options,
    write: (options) => ({ options }),
  });
  const option = expected(
    group.options.find((each) => each.key === key),
    'el opcional',
  );
  const context = group.context(current);

  return defineField<ExportOptions>({
    ask: () => {
      const steps = option.steps(context);

      return answerOf(def.only ? steps.filter(({ name }) => name === def.only) : steps, current.options);
    },
    current: current.options,
    flags: def.flags,
    id: def.id ?? key,
    label: def.label ?? option.label,
    original: stateOf(original).options,
    value: def.value?.(current.options) ?? option.describe(current.options, context),
  });
}

/** La moneda de la factura E, con cómo pagan. */
async function exportCurrencyRow(editing: Editing, current: ExportFlowState): Promise<Field> {
  const name = exportCurrencyEdit<ExportFlowState>((each) => each.currencyCode ?? '').describe(current, NO_MEMO);
  const paid = exportPaymentEdit<ExportFlowState>((state) => ({
    currencyCode: state.currencyCode ?? '',
    exchangeRate: state.exchangeRate,
    sameCurrency: state.sameCurrency,
  })).describe(current, NO_MEMO);

  return currencyField<ExportFlowState>(editing, {
    current,
    steps: await exportStepsOf(editing, ['moneda', 'pago']),
    value: isForeignCurrency({ currencyCode: current.currencyCode })
      ? `${name}, ${paid.charAt(0).toLowerCase()}${paid.slice(1)}`
      : name,
  });
}

/** Los datos de la E que no son los de todos los días, los que van en ese comprobante. */
export async function exportExtraFields(editing: Editing, kind: ExportVoucherKind): Promise<Field[]> {
  const current = stateOf(editing.shown);
  const note = isExportNote(kind);
  const bills = current.exportType === BILLS_EXPORT_TYPE;
  const observationFlags = (flag: string, text: string | undefined): Flags => [flag, text ?? ''];

  return [
    ...(note ? [] : [await exportCurrencyRow(editing, current)]),
    stepField(editing, {
      edit: paymentTermsEdit<ExportFlowState>(),
      flags: ({ paymentTerms }) => ['--forma-pago', paymentTerms ?? DEFAULT_EXPORT_PAYMENT_TERMS],
      names: ['forma-pago'],
    }),
    stepField(editing, {
      edit: activityEdit<ExportFlowState>((state) => state.activity),
      flags: ({ activity }) => (activity === undefined ? [] : ['--actividad', String(activity)]),
      names: ['actividad'],
    }),
    ...(note || bills
      ? []
      : [
          stepField(editing, {
            edit: paymentDateEdit<ExportFlowState>(),
            flags: ({ paymentDate }) => (paymentDate ? ['--fecha-pago', paymentDate] : []),
            names: ['fecha-pago'],
          }),
        ]),
    optionalField(editing, 'idioma', {
      flags: ({ language }) => ['--idioma', String(language ?? 1)],
    }),
    optionalField(editing, 'observaciones', {
      flags: ({ observations }) => observationFlags('--observaciones', observations),
      only: 'observaciones',
      value: ({ observations }) => observations ?? 'no hay',
    }),
    optionalField(editing, 'observaciones', {
      flags: ({ commercialObservations }) => observationFlags('--obs-comerciales', commercialObservations),
      id: 'observaciones-comerciales',
      label: 'Observaciones comerciales',
      only: 'observaciones-comerciales',
      value: ({ commercialObservations }) => commercialObservations ?? 'no hay',
    }),
    pointOfSaleField(editing),
  ];
}
