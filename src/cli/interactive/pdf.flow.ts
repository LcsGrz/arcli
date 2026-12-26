import type { BillingCommandInput } from '../../modules/billing/billing.schemas';
import type { BillingExecutionResult } from '../../modules/billing/billing.types.internal';
import { DEFAULT_PDF_DESCRIPTION } from '../../modules/billing/pdf-description';
import { documentTypeCode } from '../../modules/catalog/arca-codes';
import {
  resolveSaleCondition,
  SALE_CONDITION_KEYS,
  SALE_CONDITION_LABELS,
  type SaleConditionKey,
} from '../../modules/catalog/sale-condition';
import type { ArcliConfig } from '../../modules/config/config.schemas';
import { unsentEmail } from '../../modules/email/email-request';
import { BACK, type Back } from '../../modules/interactive/wizard';
import { PDF_QUESTION } from '../../modules/pdf/pdf.presenter';
import { decidePdfs } from '../../modules/pdf/pdf-decision';
import { billingPdfCorrection } from '../../modules/vouchers/voucher-record-correction';
import { noticePanel, writeTerminalOutput } from '../../ui';
import { isOutputLost } from '../closed-output';
import { writePdfOutcomes } from '../commands/billing.command.output';
import { attachPdfs, billingEmailable, interruptiblePdfSteps } from '../commands/billing.command.pdf';
import { recordFailedPdfs, recordMissingPdf } from '../emitted-vouchers';
import type { DeliveryInterruption } from '../interruption';
import { type CorrectableRecords, correctRecordAfterPdf } from '../record-correction';

import { offerEmittedEmail } from './email-offer';
import type { WrittenReceiver } from './emission-closing';
import { validateConfigValue } from './issuer';
import { askText, chooseOrTypeStep, confirm, isPromptCancellation } from './prompts';
import { PDF_DESCRIPTION_HINT, SKIP_HINT } from './text-hints';

/**
 * La condicion de venta del PDF, de la lista o escrita (TUI-35), con la de siempre (la del comprobante o la de la
 * config) ya marcada o escrita: Enter la mantiene. "Omitir" (`null`) deja el PDF sin condicion de venta. Esc vuelve:
 * no hay pregunta anterior, asi que no se genera el PDF.
 */
export async function askSaleCondition(current: string | undefined): Promise<Back | string | null> {
  const currentKey = current?.trim().toLowerCase();
  const isKey = (value: string | undefined): value is SaleConditionKey =>
    SALE_CONDITION_KEYS.includes(value as SaleConditionKey);
  const answer = await chooseOrTypeStep<string>(
    'Condición de venta:',
    // La clave tambien la encuentra al escribir: "contado" o "cheque".
    SALE_CONDITION_KEYS.map((key) => ({ keywords: key, label: SALE_CONDITION_LABELS[key], value: key })),
    {
      // Las preguntas anteriores del PDF no vuelven: "Volver" no tendria adonde ir. Esc cancela el PDF.
      backRow: false,
      emptyLabel: 'Omitir',
      optional: true,
      parse: (text) => text,
      // Texto libre: lo escrito va tal cual, aunque una sugerencia lo contenga.
      preferTyped: true,
      previous: isKey(currentKey) ? currentKey : current?.trim() || undefined,
      validate: (text) => validateConfigValue('condicionVenta', text),
    },
  );

  return answer === undefined ? null : answer;
}

/** Sin el PDF tampoco sale el email que pedía el archivo. */
const pdfNotGenerated = ({ email }: BillingCommandInput): string =>
  `El comprobante ya quedó emitido; no se generó el PDF${email ? ' ni se mandó el email' : ''}.`;

/** La de antes de emitir (la habitual del cliente guardado) arranca escrita, y borrarla deja "Según detalle". */
export function askPdfDescription(current?: string): Promise<string> {
  return current
    ? askText('Descripción del comprobante:', { hint: PDF_DESCRIPTION_HINT, previousAnswer: current })
    : askText(`Descripción del comprobante (Enter para "${DEFAULT_PDF_DESCRIPTION}")`);
}

/** Lo que trajo el padron se propone: Enter lo deja, en lugar de borrarlo. */
export function askReceiverName(current?: string): Promise<string> {
  return askText('Nombre o razón social del receptor:', {
    defaultValue: current,
    hint: current ? undefined : SKIP_HINT,
  });
}

/** Como `askReceiverName`. */
export function askReceiverAddress(current?: string): Promise<string> {
  return askText('Domicilio del receptor:', { defaultValue: current, hint: current ? undefined : SKIP_HINT });
}

/**
 * Las preguntas del PDF: `false` si no se genera ("No"), BACK si se volvio desde la condicion de venta (Esc: no hay
 * pregunta anterior). El nombre y el domicilio del receptor van a `onWritten` apenas se escriben: valen para guardar
 * el cliente aunque despues no se genere el PDF (Esc o Ctrl+C en la condicion de venta).
 */
async function askPdfAnswers(
  config: ArcliConfig,
  input: BillingCommandInput,
  asks: boolean,
  onWritten: (written: WrittenReceiver) => void,
): Promise<Back | false | BillingCommandInput> {
  if (asks && !(await confirm(PDF_QUESTION.message, PDF_QUESTION.yes, PDF_QUESTION.no))) {
    return false;
  }

  // Con ítems, el PDF lleva la descripción de cada uno.
  const description = input.items ? undefined : await askPdfDescription(input.pdfDescription);
  const receiverName = await askReceiverName(input.receiverName);
  const receiverAddress = await askReceiverAddress(input.receiverAddress);

  onWritten({ address: receiverAddress || undefined, name: receiverName || undefined });

  const saleCondition = await askSaleCondition(resolveSaleCondition(input, config));

  if (saleCondition === BACK) {
    return BACK;
  }

  return {
    ...input,
    pdf: true,
    pdfDescription: description || undefined,
    receiverAddress: receiverAddress || undefined,
    receiverName: receiverName || undefined,
    saleCondition,
  };
}

/**
 * Despues de emitir: genera el PDF si `input.pdf` es `true` ("Sí, emitir y generar el PDF") y pide los datos que solo
 * van en el PDF. El asistente siempre lo decide en la confirmacion; sin `input.pdf`, decide la config. Las preguntas van
 * en `delivery.whileAsking` y Ctrl+C mientras se genera deja de generarlo, como en los comandos. Devuelve el nombre y
 * el domicilio del receptor escritos para el PDF, si se llegaron a escribir, aunque despues no se genere: el asistente
 * los usa al ofrecer guardarlo como cliente (CLIENTES-1 PR 5).
 */
export async function offerPdf(
  config: ArcliConfig,
  input: BillingCommandInput,
  result: BillingExecutionResult,
  delivery: DeliveryInterruption,
  records?: CorrectableRecords,
  /** Antes de emitir no se completaron los datos del emisor: no se pregunta nada, y el PDF sale con su error. */
  issuerDeclined = false,
): Promise<WrittenReceiver | undefined> {
  const [decision] = decidePdfs({ interactive: true, mode: config.pdf, vouchers: [{ flag: input.pdf, result }] });

  if (decision === 'omitir') {
    return undefined;
  }

  let written: WrittenReceiver | undefined;

  // Ya se emitio: un Ctrl+C aca no puede terminar en "No se emitio nada".
  try {
    const answers = issuerDeclined
      ? undefined
      : await delivery.whileAsking(() =>
          askPdfAnswers(config, input, decision === 'preguntar', (typed) => {
            written = typed;
          }),
        );

    if (answers === false) {
      return undefined;
    }

    if (answers === BACK) {
      writeTerminalOutput(noticePanel(pdfNotGenerated(input), 'muted'));

      return written;
    }

    // Sin respuestas ya se corto (el PDF sale como cortado antes de generarse) o falta el emisor.
    const printed = answers ?? { ...input, pdf: true };
    const withPdf = await attachPdfs(
      { config, inputs: [printed], interactive: true, results: [result] },
      interruptiblePdfSteps(delivery),
    );

    recordFailedPdfs(withPdf);
    writePdfOutcomes([result], withPdf);

    const [delivered] = withPdf;

    if (delivered?.pdf && 'path' in delivered.pdf) {
      await correctRecordAfterPdf(
        records,
        { cae: result.response.cae, environment: result.environment, localRecord: result.localRecord },
        billingPdfCorrection(printed, config),
      );

      // Con "email" en el archivo ya salió (`attachPdfs`): no se vuelve a preguntar.
      if (!input.email) {
        await offerEmittedEmail({
          client: {
            clientId: input.savedClient?.id,
            document: input.documentNumber
              ? { number: input.documentNumber, typeCode: documentTypeCode(input.documentType) }
              : undefined,
          },
          config,
          delivery,
          environment: result.environment,
          emailable: (email) => billingEmailable({ ...delivered, ...unsentEmail({ email }) }, printed, config),
        });
      }
    }
  } catch (error) {
    if (!isPromptCancellation(error)) {
      throw error;
    }

    // Cortado por la salida rota, no por la persona: este aviso no se ve.
    if (isOutputLost('stdout')) {
      recordMissingPdf(result);
    }

    writeTerminalOutput(noticePanel(pdfNotGenerated(input), 'muted'));
  }

  return written;
}
