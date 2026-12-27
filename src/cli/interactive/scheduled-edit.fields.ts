import { formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { formatArgentineAmountInput } from '../../lib/numbers/argentine-amount';
import { expected } from '../../lib/objects/expected';
import { isForeignCurrency } from '../../modules/billing/billing.currency';
import type { BillingItem } from '../../modules/billing/billing.items';
import { parseBillingItem } from '../../modules/billing/billing.items';
import { needsPassportName } from '../../modules/billing/billing.passport-name';
import type { BillingCommandInput } from '../../modules/billing/billing.schemas';
import { getExportVoucherKindByArcaType, isExportNote } from '../../modules/catalog/export-kinds';
import type { VoucherKindDefinition } from '../../modules/catalog/voucher-kind.types';
import { getVoucherKindByArcaType, isNote } from '../../modules/catalog/voucher-kind-map';
import type { ExportItemInput } from '../../modules/export/export.types';
import { receiverFlags } from '../../modules/interactive/equivalent-command';
import type { ReceiverFromPadron } from '../../modules/interactive/receiver-document';
import {
  activeSavedClient,
  type SavedClientChoice,
  savedClientChoice,
} from '../../modules/interactive/saved-client-choice';
import { fieldLens } from '../../modules/interactive/steps/lens';
import { BACK, type Back } from '../../modules/interactive/wizard';
import type { StoredPending } from '../../modules/pending/pending-store';
import { scheduledBillingInput, writtenScheduledItems } from '../../modules/pending/scheduled-edit';
import { formatItemArgument, type VoucherItemInput } from '../../modules/vouchers/voucher-item';
import { fromCents } from '../../modules/vouchers/voucher-record.values';
import { systemClock } from '../../services/time/system-clock';
import { SCHEDULE_FLAG } from '../commands/schedule-flag.texts';
import { WITHOUT_EMAIL_FLAG } from '../commands/scheduled-edit.options';
import { createExportVoucherGateway } from '../export-voucher-gateway';

import { amountEdit, receiverEdit } from './editable-data';
import { exportItemsEdit } from './export-editable-data';
import { assistantClients } from './saved-clients';
import { assistantItems } from './saved-items';
import { dayStep, emailSteps, type ScheduleState } from './schedule.flow';
import { billingExtraFields } from './scheduled-edit.billing';
import { repeatField } from './scheduled-edit.currency';
import { exportExtraFields } from './scheduled-edit.export';
import { exportClientField } from './scheduled-edit.export-client';
import { answerOf, defineField, type Editing, type Field, type Flags, NO_MEMO } from './scheduled-edit.field';
import { billingRecipient } from './send-email';
import { amountStep, billingAmountValidator } from './steps/amount';
import { exportItemsStep } from './steps/export-items';
import { askPassportName } from './steps/passport-name';
import { receiverIvaStep, receiverSteps } from './steps/receiver';

/*
 * Los datos que "Editar" ofrece de un comprobante programado, cada uno con su valor y su pregunta: las mismas que al
 * emitirlo. La respuesta son los flags de `arcli programadas editar` que lo dicen.
 */

export const paraOf = ({ contexto }: StoredPending): string => contexto?.programada?.para ?? '';

export function dayField({ shown, original }: Editing): Field {
  const day = formatArgentineDate(paraOf(shown));

  return defineField({
    ask: async (current) => {
      const state = await answerOf<ScheduleState>([dayStep()], {}, { dia: { day: current } });

      return state === BACK ? BACK : expected(state.day, 'el día');
    },
    current: day,
    flags: (answered) => [SCHEDULE_FLAG, answered],
    id: 'dia',
    label: 'Sale el',
    original: formatArgentineDate(paraOf(original)),
    value: day,
  });
}

const itemFlags = (items: readonly VoucherItemInput[]): Flags =>
  items.flatMap((item) => ['--item', formatItemArgument(item)]);

interface AmountState {
  readonly items?: BillingItem[];
  readonly totalAmount?: number;
}

/** El monto de A, B y C, con sus ítems (Tab). */
async function amountField({ shown, original, session }: Editing, kind: VoucherKindDefinition): Promise<Field> {
  const { config, cuit } = session.runtime;
  const saved = assistantItems(config);
  const list = (await saved?.list()) ?? [];
  const amountOf = (pending: StoredPending): AmountState => ({
    items: writtenScheduledItems(pending, list)?.map(parseBillingItem),
    totalAmount: pending.totalCentavos === undefined ? undefined : fromCents(pending.totalCentavos),
  });
  const current = amountOf(shown);
  const edit = amountEdit<AmountState>('Monto', () => shown.moneda);

  return defineField<AmountState>({
    ask: async () => {
      const rules = {
        context: () => {
          const input = scheduledBillingInput(shown);

          return {
            emitterCuit: cuit,
            // Con ella corre el tope del consumidor final, al preguntar.
            exchangeRate: isForeignCurrency(input) ? input.exchangeRate : 1,
            today: formatDateAsArcaDate(systemClock.now()),
            voucherKind: kind,
          };
        },
        // Con todo lo programado, el rechazo lo dice la pregunta y no nombra opciones.
        draft: (patch: Partial<BillingCommandInput>) => ({ ...scheduledBillingInput(shown), ...patch }),
      };
      const step = amountStep<AmountState>({
        amount: fieldLens('totalAmount'),
        currency: () => shown.moneda,
        items: { list: fieldLens('items'), offered: () => true, saved, voucherKind: () => kind },
        label: 'Monto total',
        validate: () => billingAmountValidator(rules),
      });

      return answerOf<AmountState>([step], current, { monto: current });
    },
    current,
    flags: ({ items, totalAmount }) =>
      items ? itemFlags(items) : ['--monto', formatArgentineAmountInput(expected(totalAmount, 'el monto'))],
    id: 'monto',
    label: current.items ? 'Ítems' : edit.label,
    original: amountOf(original),
    value: edit.describe(current, NO_MEMO),
  });
}

type ExportItems = { readonly items?: readonly ExportItemInput[] };

/** Los ítems de la E, que van siempre. */
async function exportItemsField({ shown, original, session }: Editing): Promise<Field> {
  const saved = assistantItems(session.runtime.config);
  const list = (await saved?.list()) ?? [];
  const items = writtenScheduledItems(shown, list);
  const currency = () => shown.moneda ?? '';
  const edit = exportItemsEdit<ExportItems>(currency);

  return defineField<ExportItems>({
    ask: async () => {
      const gateway = createExportVoucherGateway(session.runtime);
      const step = exportItemsStep<ExportItems>({
        currency,
        initial: () => items ?? [],
        items: fieldLens('items'),
        saved,
        units: () => gateway.asking.getUnits(),
        voucher: 'el comprobante',
      });

      return answerOf([step], {});
    },
    current: { items },
    flags: (answer) => itemFlags(answer.items ?? []),
    id: 'monto',
    label: edit.label,
    original: { items: writtenScheduledItems(original, list) },
    value: edit.describe({ items }, NO_MEMO),
  });
}

interface ReceiverState {
  readonly documentNumber?: number;
  readonly documentType?: BillingCommandInput['documentType'];
  readonly ivaCondition?: BillingCommandInput['ivaCondition'];
  readonly receiver?: ReceiverFromPadron;
  readonly savedClient?: SavedClientChoice;
}

interface ReceiverAnswer {
  readonly client?: SavedClientChoice;
  /** El cliente guardado al que ya está vinculado. */
  readonly clientId?: string;
  readonly documentNumber?: number;
  readonly documentType: BillingCommandInput['documentType'];
  readonly ivaCondition: NonNullable<BillingCommandInput['ivaCondition']>;
  readonly receiverAddress?: string;
  readonly receiverName?: string;
}

function receiverAnswerOf(pending: StoredPending): ReceiverAnswer {
  const { documentNumber, documentType, ivaCondition, receiverAddress, receiverName } = scheduledBillingInput(pending);

  return {
    clientId: pending.contexto?.clienteId,
    documentNumber,
    documentType,
    ivaCondition: expected(ivaCondition, 'la condición frente al IVA'),
    receiverAddress,
    receiverName,
  };
}

/** El receptor de A, B y C y su condición frente al IVA, como al emitir. */
function receiverField({ shown, original, session }: Editing, kind: VoucherKindDefinition): Field {
  const current = receiverAnswerOf(shown);
  const { config, cuit } = session.runtime;
  const described = receiverEdit<ReceiverState>().describe(current, NO_MEMO);

  const ask = async (): Promise<Back | ReceiverAnswer> => {
    const clients = assistantClients(config);
    const linked = current.clientId ? (await clients.list()).find(({ id }) => id === current.clientId) : undefined;
    // Marcado como elegido de la lista: con Enter sigue vinculado.
    const savedClient = linked && savedClientChoice(linked, 'lista');
    const [receptor, documento] = receiverSteps<ReceiverState>({
      electronicCredit: () => kind.isElectronicCredit,
      letter: () => kind.letter,
      message: () => '¿A quién le facturás?',
      rules: () => ({
        context: () => ({ emitterCuit: cuit, today: formatDateAsArcaDate(systemClock.now()), voucherKind: kind }),
        draft: (patch) => patch,
      }),
      savedClients: { clients, voucherKind: () => kind },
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
        documento: { documentNumber: current.documentNumber, savedClient },
        // La del cliente guardado va sin preguntar, como al emitir: solo se marca una escrita distinta.
        ...(savedClient?.ivaCondition === current.ivaCondition
          ? {}
          : { 'iva-receptor': { ivaCondition: current.ivaCondition } }),
        // Con la forma que devuelve el paso: con otra, se olvidaría el CUIT ya escrito.
        receptor: {
          documentNumber: undefined,
          documentType: current.documentType,
          ivaCondition: current.documentType === 'consumidor-final' ? 'consumidor-final' : undefined,
          savedClient,
        },
      },
    );

    if (state === BACK) {
      return BACK;
    }

    const client = activeSavedClient(state);
    const documentType = expected(state.documentType, 'el tipo de documento');
    let name = client ? undefined : state.receiver?.name;

    // Un pasaporte en la B no tiene padrón: su nombre se pregunta, como al emitir.
    if (!name && !client && needsPassportName({ letter: kind.letter }, documentType)) {
      const written = await askPassportName(current.receiverName);

      if (written === BACK) {
        return BACK;
      }

      name = written || undefined;
    }

    return {
      client,
      documentNumber: documentType === 'consumidor-final' ? undefined : state.documentNumber,
      documentType,
      ivaCondition: expected(state.ivaCondition, 'la condición frente al IVA'),
      receiverAddress: client ? undefined : state.receiver?.address,
      receiverName: name,
    };
  };

  return defineField<ReceiverAnswer>({
    ask,
    current,
    flags: ({ client, clientId: _linked, ...answer }) => receiverFlags(answer, client),
    id: 'receptor',
    label: 'Receptor',
    original: receiverAnswerOf(original),
    // El nombre y el domicilio del padrón no son un cambio; el de un pasaporte, que se escribe, sí.
    same: (answer, before) =>
      (answer.client === undefined || answer.client.link.id === before.clientId) &&
      answer.documentType === before.documentType &&
      answer.documentNumber === before.documentNumber &&
      answer.ivaCondition === before.ivaCondition &&
      (!needsPassportName({ letter: kind.letter }, answer.documentType) || answer.receiverName === before.receiverName),
    value: [described, current.receiverName].filter(Boolean).join(', '),
  });
}

function emailField({ shown, original, session }: Editing): Field {
  const email = shown.contexto?.programada?.email?.para;

  return defineField<readonly string[] | undefined>({
    ask: async (current) => {
      const clientId = shown.contexto?.clienteId;
      const state = await answerOf<ScheduleState>(
        emailSteps({
          recipient: async () => ({
            // La E no tiene documento: solo el cliente guardado.
            client:
              shown.servicio === 'wsfe'
                ? billingRecipient({
                    ...scheduledBillingInput(shown),
                    savedClient: clientId ? { id: clientId } : undefined,
                  })
                : { clientId },
            written: current,
          }),
          runtime: session.runtime,
        }),
        {},
        { direccion: { to: current }, email: { sends: current !== undefined } },
      );

      if (state === BACK) {
        return BACK;
      }

      return state.sends ? expected(state.to, 'a quién') : undefined;
    },
    current: email,
    flags: (to) => (to ? ['--email', to.join(',')] : [WITHOUT_EMAIL_FLAG]),
    id: 'email',
    label: 'Email',
    original: original.contexto?.programada?.email?.para,
    value: email?.join(', ') ?? 'no se manda',
  });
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
      ...(await exportExtraFields(editing, kind)),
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
    ...billingExtraFields(editing, kind),
  ];
}
