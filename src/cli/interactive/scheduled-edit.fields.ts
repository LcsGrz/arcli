import { formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { formatArgentineAmountInput } from '../../lib/numbers/argentine-amount';
import { expected } from '../../lib/objects/expected';
import type { BillingItem } from '../../modules/billing/billing.items';
import { parseBillingItem } from '../../modules/billing/billing.items';
import { needsPassportName } from '../../modules/billing/billing.passport-name';
import type { BillingCommandInput } from '../../modules/billing/billing.schemas';
import { getExportVoucherKindByArcaType, isExportNote } from '../../modules/catalog/export-kinds';
import type { VoucherKindDefinition } from '../../modules/catalog/voucher-kind.types';
import { getVoucherKindByArcaType, isNote } from '../../modules/catalog/voucher-kind-map';
import { readExportJsonInput } from '../../modules/export/export.json-input';
import type { ExportItemInput } from '../../modules/export/export.types';
import { receiverFlags } from '../../modules/interactive/equivalent-command';
import type { ReceiverFromPadron } from '../../modules/interactive/receiver-document';
import { activeSavedClient, type SavedClientChoice } from '../../modules/interactive/saved-client-choice';
import { fieldLens } from '../../modules/interactive/steps/lens';
import { BACK, type Back, runWizard, type WizardStep } from '../../modules/interactive/wizard';
import type { StoredPending } from '../../modules/pending/pending-store';
import { scheduledBillingInput, writtenScheduledItems } from '../../modules/pending/scheduled-edit';
import { formatItemArgument, type VoucherItemInput } from '../../modules/vouchers/voucher-item';
import { fromCents } from '../../modules/vouchers/voucher-record.values';
import { systemClock } from '../../services/time/system-clock';
import { REPEAT_FLAG, SCHEDULE_FLAG } from '../commands/schedule-flag.texts';
import { WITHOUT_EMAIL_FLAG, WITHOUT_REPEAT_FLAG } from '../commands/scheduled-edit.options';
import { createExportVoucherGateway } from '../export-voucher-gateway';

import { amountEdit, receiverEdit } from './editable-data';
import { exportItemsEdit } from './export-editable-data';
import { validateExportText } from './export-options';
import { askClientName } from './export-saved-client';
import { askTextStep, chooseStep } from './prompts';
import { assistantClients } from './saved-clients';
import { assistantItems } from './saved-items';
import { dayStep, emailSteps, REPEAT_CHOICES, REPEAT_QUESTION, type ScheduleState } from './schedule.flow';
import { billingRecipient } from './send-email';
import type { InteractiveSession } from './session';
import { amountStep, billingAmountValidator } from './steps/amount';
import { exportItemsStep } from './steps/export-items';
import { askPassportName } from './steps/passport-name';
import { receiverIvaStep, receiverSteps } from './steps/receiver';

/*
 * Los datos que "Editar" ofrece de un comprobante programado, cada uno con su valor y su pregunta: las mismas que al
 * emitirlo. La respuesta son los flags de `arcli programadas editar` que lo dicen.
 */

/** Los flags de un dato cambiado; vacío, el dato queda como estaba. */
export type Flags = readonly string[];

export interface Field {
  readonly id: string;
  readonly label: string;
  /** El valor con lo cambiado hasta ahora. */
  readonly value: string;
  /** Pregunta el dato nuevo. */
  readonly ask: () => Promise<Back | Flags>;
}

interface Editing {
  /** Lo programado, con lo cambiado. */
  readonly shown: StoredPending;
  readonly original: StoredPending;
  readonly session: InteractiveSession;
}

export const paraOf = ({ contexto }: StoredPending): string => contexto?.programada?.para ?? '';

async function answerOf<S>(steps: ReadonlyArray<WizardStep<S>>, initial: S, previous: Record<string, Partial<S>>) {
  const state = await runWizard<S>(steps, initial, new Map(Object.entries(previous)));

  return state ?? BACK;
}

/** Los flags nuevos, o ninguno si son los mismos que ya daba lo guardado. */
const changedFrom = (before: Flags, after: Flags): Flags =>
  JSON.stringify(before) === JSON.stringify(after) ? [] : after;

export function dayField({ shown, original }: Editing): Field {
  const day = formatArgentineDate(paraOf(shown));

  return {
    ask: async () => {
      const state = await answerOf<ScheduleState>([dayStep()], {}, { dia: { day } });

      if (state === BACK) {
        return BACK;
      }

      const answered = expected(state.day, 'el día');

      return answered === formatArgentineDate(paraOf(original)) ? [] : [SCHEDULE_FLAG, answered];
    },
    id: 'dia',
    label: 'Sale el',
    value: day,
  };
}

function repeatField({ shown, original }: Editing): Field {
  const repeats = shown.contexto?.programada?.serie !== undefined;
  const repeated = original.contexto?.programada?.serie !== undefined;

  return {
    ask: async () => {
      const answer = await chooseStep(REPEAT_QUESTION, REPEAT_CHOICES, repeats);

      if (answer === BACK) {
        return BACK;
      }

      if (answer === repeated) {
        return [];
      }

      return answer ? [REPEAT_FLAG, 'mensual'] : [WITHOUT_REPEAT_FLAG];
    },
    id: 'repite',
    label: 'Se repite',
    value: REPEAT_CHOICES.find(({ value }) => value === repeats)?.name ?? '',
  };
}

const itemFlags = (items: readonly VoucherItemInput[]): Flags =>
  items.flatMap((item) => ['--item', formatItemArgument(item)]);

interface AmountState {
  readonly items?: BillingItem[];
  readonly totalAmount?: number;
}

/** El monto de A, B y C, con sus ítems (Tab). */
async function amountField({ shown, session }: Editing, kind: VoucherKindDefinition): Promise<Field> {
  const { config, cuit } = session.runtime;
  const saved = assistantItems(config);
  const items = writtenScheduledItems(shown, (await saved?.list()) ?? [])?.map(parseBillingItem);
  const totalAmount = shown.totalCentavos === undefined ? undefined : fromCents(shown.totalCentavos);
  const edit = amountEdit<AmountState>('Monto', () => shown.moneda);
  const flagsOf = ({ items: list, totalAmount: amount }: AmountState): Flags =>
    list ? itemFlags(list) : ['--monto', formatArgentineAmountInput(expected(amount, 'el monto'))];

  return {
    ask: async () => {
      const rules = {
        context: () => ({ emitterCuit: cuit, today: formatDateAsArcaDate(systemClock.now()), voucherKind: kind }),
        draft: (patch: Partial<BillingCommandInput>) => patch,
      };
      const step = amountStep<AmountState>({
        amount: fieldLens('totalAmount'),
        currency: () => shown.moneda,
        items: { list: fieldLens('items'), offered: () => true, saved, voucherKind: () => kind },
        label: 'Monto total',
        validate: () => billingAmountValidator(rules),
      });
      const current = { items, totalAmount };
      const state = await answerOf<AmountState>([step], current, { monto: current });

      return state === BACK ? BACK : changedFrom(flagsOf(current), flagsOf(state));
    },
    id: 'monto',
    label: items ? 'Ítems' : edit.label,
    value: edit.describe({ items, totalAmount }, { get: () => undefined, set: () => undefined }),
  };
}

/** Los ítems de la E, que van siempre. */
async function exportItemsField({ shown, session }: Editing): Promise<Field> {
  const saved = assistantItems(session.runtime.config);
  const items = writtenScheduledItems(shown, (await saved?.list()) ?? []);
  const currency = () => shown.moneda ?? '';
  const edit = exportItemsEdit<{ readonly items?: readonly ExportItemInput[] }>(currency);

  return {
    ask: async () => {
      const gateway = createExportVoucherGateway(session.runtime);
      const step = exportItemsStep<{ readonly items?: readonly ExportItemInput[] }>({
        currency,
        initial: () => items ?? [],
        items: fieldLens('items'),
        saved,
        units: () => gateway.asking.getUnits(),
        voucher: 'el comprobante',
      });
      const state = await answerOf([step], {}, {});

      return state === BACK ? BACK : changedFrom(itemFlags(items ?? []), itemFlags(state.items ?? []));
    },
    id: 'monto',
    label: edit.label,
    value: edit.describe({ items }, { get: () => undefined, set: () => undefined }),
  };
}

interface ReceiverState {
  readonly documentNumber?: number;
  readonly documentType?: BillingCommandInput['documentType'];
  readonly ivaCondition?: BillingCommandInput['ivaCondition'];
  readonly receiver?: ReceiverFromPadron;
  readonly savedClient?: SavedClientChoice;
}

/** El receptor de A, B y C y su condición frente al IVA, como al emitir. */
function receiverField({ shown, session }: Editing, kind: VoucherKindDefinition): Field {
  const receiver = scheduledBillingInput(shown);
  const { config, cuit } = session.runtime;
  const { documentNumber, documentType } = receiver;
  const described = receiverEdit<ReceiverState>().describe(
    { documentNumber, documentType },
    { get: () => undefined, set: () => undefined },
  );

  return {
    ask: async () => {
      const [receptor, documento] = receiverSteps<ReceiverState>({
        electronicCredit: () => kind.isElectronicCredit,
        letter: () => kind.letter,
        message: () => '¿A quién le facturás?',
        rules: () => ({
          context: () => ({ emitterCuit: cuit, today: formatDateAsArcaDate(systemClock.now()), voucherKind: kind }),
          draft: (patch) => patch,
        }),
        savedClients: { clients: assistantClients(config), voucherKind: () => kind },
        skip: () => false,
      });
      const state = await answerOf<ReceiverState>(
        [
          receptor,
          documento,
          receiverIvaStep<ReceiverState>({
            dependsOn: ['receptor', 'documento'],
            letter: () => kind.letter,
            session,
          }),
        ],
        {},
        {
          documento: { documentNumber: receiver.documentNumber },
          'iva-receptor': { ivaCondition: receiver.ivaCondition },
          receptor: { documentType: receiver.documentType },
        },
      );

      if (state === BACK) {
        return BACK;
      }

      const client = activeSavedClient(state);
      let name = client ? undefined : state.receiver?.name;

      // Un pasaporte en la B no tiene padrón: su nombre se pregunta, como al emitir.
      if (!name && !client && needsPassportName({ letter: kind.letter }, state.documentType)) {
        const written = await askPassportName(receiver.receiverName);

        if (written === BACK) {
          return BACK;
        }

        name = written || undefined;
      }

      const flags = receiverFlags(
        {
          documentNumber: state.documentNumber,
          documentType: expected(state.documentType, 'el tipo de documento'),
          ivaCondition: expected(state.ivaCondition, 'la condición frente al IVA'),
          receiverAddress: client ? undefined : state.receiver?.address,
          receiverName: name,
        },
        client,
      );
      const same =
        !client &&
        state.documentType === receiver.documentType &&
        state.ivaCondition === receiver.ivaCondition &&
        (state.documentType === 'consumidor-final' || state.documentNumber === receiver.documentNumber);

      return same ? [] : flags;
    },
    id: 'receptor',
    label: 'Receptor',
    value: [described, receiver.receiverName].filter(Boolean).join(', '),
  };
}

/** El cliente de la E: uno guardado, o su nombre y domicilio. */
function exportClientField({ shown, session }: Editing): Field {
  const entry = readExportJsonInput(shown.entrada ?? {});
  const name = entry.receptorNombre ?? entry.cliente ?? '';

  return {
    ask: async () => {
      const chosen = await askClientName(
        assistantClients(session.runtime.config),
        { countries: [] },
        { clientName: name },
      );

      if (chosen === BACK) {
        return BACK;
      }

      if (chosen.savedClient) {
        return ['--cliente', chosen.savedClient.ref];
      }

      // Con otro nombre, el domicilio del anterior no va: se pregunta junto.
      const address = await askTextStep('Domicilio del cliente:', {
        previousAnswer: entry.receptorDomicilio,
        validate: validateExportText('clientAddress', 'El domicilio'),
      });

      return address === BACK
        ? BACK
        : changedFrom(
            ['--receptor-nombre', name, '--receptor-domicilio', entry.receptorDomicilio ?? ''],
            ['--receptor-nombre', chosen.clientName ?? '', '--receptor-domicilio', address.trim()],
          );
    },
    id: 'cliente',
    label: 'Cliente',
    value: name,
  };
}

function emailField({ shown, original, session }: Editing): Field {
  const email = shown.contexto?.programada?.email?.para;
  const had = original.contexto?.programada?.email?.para;

  return {
    ask: async () => {
      const state = await answerOf<ScheduleState>(
        emailSteps({
          recipient: async () => ({
            client: billingRecipient({
              ...(shown.servicio === 'wsfe' ? { documentNumber: scheduledBillingInput(shown).documentNumber } : {}),
              savedClient: shown.contexto?.clienteId ? { id: shown.contexto.clienteId } : undefined,
            }),
            written: email,
          }),
          runtime: session.runtime,
        }),
        {},
        { direccion: { to: email }, email: { sends: email !== undefined } },
      );

      if (state === BACK) {
        return BACK;
      }

      if (!state.sends) {
        return had ? [WITHOUT_EMAIL_FLAG] : [];
      }

      const to = expected(state.to, 'a quién').join(',');

      return to === had?.join(',') ? [] : ['--email', to];
    },
    id: 'email',
    label: 'Email',
    value: email?.join(', ') ?? 'no se manda',
  };
}

/** Los datos que se pueden cambiar en ese comprobante, con su valor. */
export async function fieldsOf(editing: Editing): Promise<Field[]> {
  const { servicio, tipo } = editing.shown;
  const repeat = (note: boolean) => (note ? [] : [repeatField(editing)]);

  if (servicio === 'wsfex') {
    const kind = expected(getExportVoucherKindByArcaType(tipo), 'el tipo del programado');
    const note = isExportNote(kind);

    return [
      dayField(editing),
      ...repeat(note),
      await exportItemsField(editing),
      // El de una nota sale de su asociado.
      ...(note ? [] : [exportClientField(editing)]),
      emailField(editing),
    ];
  }

  const kind = expected(getVoucherKindByArcaType(tipo), 'el tipo del programado');
  const { associatedVoucher } = scheduledBillingInput(editing.shown);

  return [
    dayField(editing),
    ...repeat(isNote(kind)),
    await amountField(editing, kind),
    ...(associatedVoucher ? [] : [receiverField(editing, kind)]),
    emailField(editing),
  ];
}
