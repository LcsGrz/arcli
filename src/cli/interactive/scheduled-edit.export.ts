import { formatArgentineAmountInput } from '../../lib/numbers/argentine-amount';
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
  exportTypeEdit,
  incotermEdit,
  paymentDateEdit,
  paymentTermsEdit,
  permitsEdit,
} from './export-editable-data';
import { exportOptionalsGroup } from './export-options';
import { pointOfSaleField } from './scheduled-edit.billing';
import { destinationFields } from './scheduled-edit.export-client';
import { stateOf, stepField } from './scheduled-edit.export-state';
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

/** Los datos de la E que no son los de todos los días, los que van en ese comprobante. */
export function exportExtraFields(editing: Editing, kind: ExportVoucherKind): Field[] {
  const current = stateOf(editing.shown);
  const note = isExportNote(kind);
  const bills = current.exportType === BILLS_EXPORT_TYPE;
  const permitFlags = (permits: readonly string[] = []): Flags => [
    ...permits.flatMap((permit) => ['--permiso', permit]),
    ...(permits.length > 0 && !note ? ['--permiso-existente'] : []),
  ];
  const typeFlags = ({ exportType, incoterm, permits }: ExportFlowState): Flags => [
    '--tipo-expo',
    String(exportType),
    ...(exportType === BILLS_EXPORT_TYPE && incoterm ? ['--incoterm', incoterm, ...permitFlags(permits)] : []),
  ];
  const before = stateOf(editing.original);
  const currency = (state: ExportFlowState) => ({
    currencyCode: state.currencyCode ?? '',
    exchangeRate: state.exchangeRate,
    sameCurrency: state.sameCurrency,
  });
  const currencyFlags = (state: ExportFlowState): Flags => {
    const { currencyCode, exchangeRate, sameCurrency } = currency(state);
    const foreign = isForeignCurrency({ currencyCode });

    // Ni la misma moneda ni una cotización escrita se pueden sacar con un flag: el archivo las conserva.
    if (
      currencyCode === before.currencyCode &&
      ((before.sameCurrency && !sameCurrency) || (before.exchangeRate && !exchangeRate && !sameCurrency))
    ) {
      return [];
    }

    return [
      '--moneda',
      currencyCode,
      ...(foreign && sameCurrency ? ['--misma-moneda'] : []),
      ...(foreign && exchangeRate && !sameCurrency ? ['--cm', formatArgentineAmountInput(exchangeRate)] : []),
    ];
  };
  const observationFlags = (flag: string, text: string | undefined): Flags => [flag, text ?? ''];

  return [
    ...(note
      ? []
      : [
          ...destinationFields(editing),
          stepField(editing, {
            edit: exportTypeEdit<ExportFlowState>(),
            flags: typeFlags,
            names: ['tipo', 'incoterm', 'permisos'],
          }),
          stepField(editing, {
            edit: {
              describe: (state) => {
                const name = exportCurrencyEdit<ExportFlowState>((each) => each.currencyCode ?? '').describe(
                  state,
                  NO_MEMO,
                );
                const paid = exportPaymentEdit<ExportFlowState>(currency).describe(state, NO_MEMO);

                return isForeignCurrency({ currencyCode: state.currencyCode })
                  ? `${name}, ${paid.charAt(0).toLowerCase()}${paid.slice(1)}`
                  : name;
              },
              id: 'moneda',
              label: 'Moneda',
            },
            flags: currencyFlags,
            names: ['moneda', 'pago', 'cotizacion'],
          }),
        ]),
    ...(bills && !note
      ? [
          stepField(editing, {
            edit: incotermEdit<ExportFlowState>(),
            flags: ({ incoterm }) => (incoterm ? ['--incoterm', incoterm] : []),
            names: ['incoterm'],
          }),
        ]
      : []),
    ...(bills
      ? [
          optionalField(editing, 'incoterm', {
            flags: ({ incotermDescription }) => (incotermDescription ? ['--incoterms-desc', incotermDescription] : []),
            id: 'descripcion-incoterm',
          }),
          stepField(editing, {
            edit: permitsEdit<ExportFlowState>(),
            flags: ({ permits }) => permitFlags(permits),
            names: ['permisos'],
          }),
        ]
      : []),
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
