import { getVoucherKindByShortcut } from '../../modules/billing/voucher-kind-map';
import { amountInputText } from '../../modules/interactive/amount-input';
import { fieldLens } from '../../modules/interactive/steps/lens';
import { validateCuit } from '../../modules/interactive/validators';
import {
  OTHER_VOUCHER_TYPE,
  validateVoucherCheckCae,
  validateVoucherCheckDate,
  validateVoucherCheckNumber,
  validateVoucherCheckQr,
  validateVoucherCheckReceiver,
  validateVoucherCheckTotal,
  validateVoucherCheckTypeCode,
  type VoucherCheckAnswers,
  voucherCheckInputFromAnswers,
  voucherCheckKind,
} from '../../modules/interactive/voucher-check-input';
import { BACK, requireStepValue, runWizard, type WizardStep } from '../../modules/interactive/wizard';
import { checkVoucher, resolveVoucherCheckRequest } from '../../modules/voucher-check/voucher-check';
import { formatVoucherCheckAsText } from '../../modules/voucher-check/voucher-check.presenter';
import {
  parseVoucherCheckTotal,
  parseVoucherCheckTypeCode,
  VOUCHER_CHECK_OFFERED_SHORTCUTS,
  type VoucherCheckReceiverDocument,
  type VoucherCheckReceiverOption,
  voucherCheckReceiverOptions,
} from '../../modules/voucher-check/voucher-check-questions';
import { ArcaClientFactory } from '../../services/arca/arca-client.factory';
import { writeTerminalOutput } from '../../ui';

import { waitForArca } from './arca-wait';
import { askTextStep, type Choice, chooseFromFilterList, chooseStep, type FilterListRow } from './prompts';
import type { InteractiveSession } from './session';
import { dateStep } from './steps/date';

/*
 * "Constatar un comprobante recibido" (SDK-10, PR 2): lo mismo que `arcli constatar`, preguntado. Las respuestas se
 * pasan a la entrada del comando y el pedido sale de `resolveVoucherCheckRequest`, como con los flags; cada pregunta
 * valida con los textos del módulo. El CAEA no se pregunta: con CAEA se usa el comando.
 */

type ReceiverChoice = 'ninguno' | VoucherCheckReceiverDocument;

const DOCUMENT_NAMES: Record<VoucherCheckReceiverDocument, string> = { cuil: 'CUIL', cuit: 'CUIT', dni: 'DNI' };

/** Los tipos que ofrece el módulo, con el nombre de ARCLI, y al final el que pide el código. */
const TYPE_ROWS: ReadonlyArray<FilterListRow<string>> = [
  ...VOUCHER_CHECK_OFFERED_SHORTCUTS.map((shortcut) => {
    const kind = getVoucherKindByShortcut(shortcut);

    return {
      keywords: kind ? `${shortcut} ${kind.arcaType}` : shortcut,
      label: kind?.displayName ?? shortcut,
      value: shortcut,
    };
  }),
  { keywords: 'codigo', label: 'Otro, por código de ARCA', short: 'Otro', value: OTHER_VOUCHER_TYPE },
];

/** Lo que se puede informar del receptor, con el tipo y el importe ya respondidos. */
function receiverOptions(state: VoucherCheckAnswers): VoucherCheckReceiverOption[] {
  return voucherCheckReceiverOptions(
    requireStepValue(voucherCheckKind(state), 'kind'),
    requireStepValue(state.amount, 'amount'),
  );
}

/** Si el comprobante solo se constata con el CUIT del receptor (A, A con leyenda y FCE): no hay nada que elegir. */
function cuitOnly(options: readonly VoucherCheckReceiverOption[]): boolean {
  return options.every((option) => (option.document === 'cuit') === (option.unavailable === undefined));
}

function receiverChoice(option: VoucherCheckReceiverOption): Choice<ReceiverChoice> {
  const base =
    option.document === null
      ? { description: 'El comprobante no informa a quién va', name: 'Sin receptor', value: 'ninguno' as const }
      : { name: DOCUMENT_NAMES[option.document], value: option.document };

  return option.unavailable ? { ...base, disabled: option.unavailable } : base;
}

const STEPS: ReadonlyArray<WizardStep<VoucherCheckAnswers>> = [
  {
    name: 'origen',
    run: async (_state, { previous }) => {
      const source = await chooseStep<'datos' | 'qr'>(
        '¿Tenés la URL del QR?',
        [
          {
            description: 'La dirección que da el QR del comprobante al leerlo con el celular',
            name: 'Pegar la URL del QR',
            value: 'qr',
          },
          {
            description: 'Tipo, número, fecha, importe y CAE, como figuran en el comprobante',
            name: 'Cargar los datos',
            value: 'datos',
          },
        ],
        previous?.source,
      );

      return source === BACK ? BACK : { source };
    },
  },
  {
    name: 'qr',
    run: async (_state, { previous }) => {
      const qr = await askTextStep('URL del QR:', {
        inputHelp: 'empieza con https://www.arca.gob.ar/fe/qr/',
        previousAnswer: previous?.qr,
        validate: validateVoucherCheckQr,
      });

      return qr === BACK ? BACK : { qr };
    },
    skip: (state) => state.source !== 'qr',
  },
  {
    name: 'emisor',
    run: async (_state, { previous }) => {
      const issuer = await askTextStep('CUIT del emisor:', {
        previousAnswer: previous?.issuer,
        validate: validateCuit,
      });

      return issuer === BACK ? BACK : { issuer };
    },
    skip: (state) => state.source !== 'datos',
  },
  {
    name: 'tipo',
    run: async (_state, { previous }) => {
      const kind = await chooseFromFilterList('¿Qué tipo de comprobante es?', TYPE_ROWS, {
        defaultValue: previous?.kind,
        help: 'Escribí el nombre o el atajo, por ejemplo "fb". Si no está, elegí "Otro" y escribí su código de ARCA.',
      });

      return kind === BACK ? BACK : { kind, typeCode: undefined };
    },
    skip: (state) => state.source !== 'datos',
  },
  {
    dependsOn: ['tipo'],
    name: 'codigo',
    run: async (_state, { previous }) => {
      const code = await askTextStep('Código de ARCA del comprobante:', {
        inputHelp: 'de 1 a 999, como 51',
        previousAnswer: previous?.typeCode,
        validate: validateVoucherCheckTypeCode,
      });

      return code === BACK ? BACK : { typeCode: parseVoucherCheckTypeCode(code) };
    },
    skip: (state) => state.source !== 'datos' || state.kind !== OTHER_VOUCHER_TYPE,
  },
  {
    name: 'comprobante',
    run: async (_state, { previous }) => {
      const voucher = await askTextStep('Punto de venta y número:', {
        inputHelp: 'como 3-1234 o 00003-00001234',
        previousAnswer: previous?.voucher,
        validate: validateVoucherCheckNumber,
      });

      return voucher === BACK ? BACK : { voucher };
    },
    skip: (state) => state.source !== 'datos',
  },
  dateStep<VoucherCheckAnswers>({
    date: fieldLens('date'),
    message: 'Fecha del comprobante:',
    name: 'fecha',
    skip: (state) => state.source !== 'datos',
    validate: () => (value) => validateVoucherCheckDate(value, new Date()),
  }),
  {
    name: 'importe',
    run: async (_state, { previous }) => {
      const amount = await askTextStep('Importe total:', {
        inputHelp: 'como figura en el comprobante; puede ser 0',
        previousAnswer: amountInputText(previous?.amount),
        validate: validateVoucherCheckTotal,
      });

      return amount === BACK ? BACK : { amount: parseVoucherCheckTotal(amount) };
    },
    skip: (state) => state.source !== 'datos',
  },
  {
    name: 'cae',
    run: async (_state, { previous }) => {
      const cae = await askTextStep('CAE:', {
        inputHelp: '14 dígitos',
        previousAnswer: previous?.cae,
        validate: validateVoucherCheckCae,
      });

      return cae === BACK ? BACK : { cae: cae.trim() };
    },
    skip: (state) => state.source !== 'datos',
  },
  {
    // Las opciones salen del tipo y del importe: con B o C de más de $ 10.000.000, el receptor es obligatorio.
    dependsOn: ['tipo', 'codigo', 'importe'],
    name: 'receptor',
    run: async (state, { previous }) => {
      const choices = receiverOptions(state).map(receiverChoice);
      const previousChoice = choices.find((choice) => choice.value === previous?.receiverDocument && !choice.disabled);
      const document = await chooseStep<ReceiverChoice>(
        '¿Con qué documento figura el receptor?',
        choices,
        previousChoice?.value,
      );

      return document === BACK ? BACK : { receiverDocument: document, receiverNumber: undefined };
    },
    skip: (state) => state.source !== 'datos' || cuitOnly(receiverOptions(state)),
  },
  {
    // El texto y la validación cambian con el documento: un DNI escrito antes no se ofrece como CUIT.
    dependsOn: ['tipo', 'codigo', 'importe', 'receptor'],
    name: 'documento',
    run: async (state, { previous }) => {
      const only = cuitOnly(receiverOptions(state));
      const document: VoucherCheckReceiverDocument = only
        ? 'cuit'
        : (requireStepValue(state.receiverDocument, 'receiverDocument') as VoucherCheckReceiverDocument);
      const receiverNumber = await askTextStep(`${DOCUMENT_NAMES[document]} del receptor:`, {
        // A, A con leyenda y FCE: el CUIT es lo único que se acepta.
        inputHelp: only ? 'obligatorio en este comprobante' : undefined,
        previousAnswer: previous?.receiverNumber,
        validate: validateVoucherCheckReceiver(document),
      });

      return receiverNumber === BACK ? BACK : { receiverDocument: document, receiverNumber: receiverNumber.trim() };
    },
    skip: (state) =>
      state.source !== 'datos' || (state.receiverDocument === 'ninguno' && !cuitOnly(receiverOptions(state))),
  },
];

/**
 * Consultas > "Constatar un comprobante recibido": pregunta los datos (o la URL del QR), constata en ARCA y muestra la
 * misma ficha que `arcli constatar`. Un no constatado es esa ficha, no un error. Volver desde la primera pregunta
 * vuelve a Consultas sin consultar.
 */
export async function runVoucherCheckQuery(session: InteractiveSession): Promise<void> {
  const answers = await runWizard(STEPS, {});

  if (!answers) {
    return;
  }

  const request = resolveVoucherCheckRequest(voucherCheckInputFromAnswers(answers), new Date());
  const { runtime } = session;
  const gateway = new ArcaClientFactory().createVoucherCheckGateway(runtime);
  const report = await waitForArca(
    'Constatando en ARCA...',
    () => checkVoucher(gateway, request, runtime.environment),
    { query: true },
  );

  writeTerminalOutput(formatVoucherCheckAsText(report));
}
