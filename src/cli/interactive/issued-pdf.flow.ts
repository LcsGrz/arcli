import { resolveSaleCondition } from '../../modules/catalog/sale-condition';
import type { ArcliConfig, ArcliEnvironment } from '../../modules/config/config.schemas';
import type { ExportGateway } from '../../modules/export/export.gateway';
import { withPrintedNames } from '../../modules/export/export.printed-names';
import { BACK, type Back } from '../../modules/interactive/wizard';
import { describeLocalLookup, describeUnreadSavedData } from '../../modules/local-data/local-save.presenter';
import {
  type ExportPdfInput,
  type IssuedExportDetail,
  type IssuedExportPdf,
  issuedExportPdf,
  lacksPrintedNames,
} from '../../modules/pdf/issued-export-pdf';
import { type IssuedPdf, issuedPdf, issuedPdfObstacle } from '../../modules/pdf/issued-pdf';
import { missingCharacterNotices } from '../../modules/pdf/missing-characters';
import {
  describeIssuedExportPdf,
  describeIssuedPdf,
  DOUBTFUL_TEXTS_REASON,
  formatPdfOutcomeAsText,
} from '../../modules/pdf/pdf.presenter';
import type { SavedPdf } from '../../modules/pdf/pdf.types';
import {
  type BillingPdfInput,
  billingPdfVoucher,
  generatePdfs,
  type PdfVoucher,
} from '../../modules/pdf/pdf-generation';
import { isArcaOnly, lookupVoucher, savedRecordOf } from '../../modules/vouchers/voucher-lookup';
import type { VoucherDetail } from '../../modules/vouchers/voucher-query';
import { attentionNoticesPanel, noticePanel, withIcon, writeTerminalOutput } from '../../ui';
import { createPdfExporter, defaultPdfStepDependencies } from '../commands/billing.command.pdf';
import { issuedEmailable } from '../commands/issued-pdf.shared';
import { LOCAL_RECORDS_BUSY_TEXT, openLocalVoucherRecords, writeLocalDataNotices } from '../local-records';
import { waitingSpinner } from '../voucher-query';

import { actionChoice } from './action-choice';
import { deliverWaiting, waitForArca } from './arca-wait';
import { chooseEmailWay, deliverByEmail, deliverByWhatsapp, type EmailWay, WHATSAPP_CHOICE } from './delivery-offer';
import { orShowQueryError } from './invoice-picker';
import { completeIssuer } from './issuer';
import { askPdfDescription, askReceiverAddress, askReceiverName, askSaleCondition } from './pdf.flow';
import { askText, chooseOne, confirm } from './prompts';
import { askRecipients, type EmailRecipientRef } from './send-email';
import type { InteractiveSession } from './session';

/**
 * Lo que falta, con las preguntas del PDF al emitir: lo que ya se sabe no se vuelve a preguntar. Devuelve solo lo que se
 * contestó: lo guardado no es algo escrito ahora, que en `issuedPdf` cambia la descripción del ítem. Esc, BACK.
 */
async function askMissingData(issued: IssuedPdf): Promise<Back | BillingPdfInput> {
  const { config, input, missing } = issued;
  const pdfDescription = missing.includes('descripcion') ? await askPdfDescription() : undefined;
  const receiverName = missing.includes('receptorNombre') ? await askReceiverName() : undefined;
  const receiverAddress = missing.includes('receptorDomicilio') ? await askReceiverAddress() : undefined;
  const saleCondition = missing.includes('condicionVenta')
    ? await askSaleCondition(resolveSaleCondition(input, config))
    : undefined;

  if (saleCondition === BACK) {
    return BACK;
  }

  return { pdfDescription, receiverAddress, receiverName, saleCondition };
}

/** Lo que quedó sin contestar o puede venir mal de ARCA. */
function warnPdfNotices(notices: readonly string[]): void {
  if (notices.length > 0) {
    writeTerminalOutput(attentionNoticesPanel('Avisos', notices));
  }
}

type IssuedAction = 'email' | 'no' | 'pdf' | 'whatsapp';

/**
 * Qué hacer con el comprobante que se está viendo. Arranca en "Volver", para que Enter siga volviendo a la lista. Uno sin
 * CAE no puede tener PDF.
 */
const askIssuedAction = async (cae: string | undefined): Promise<IssuedAction> =>
  cae
    ? chooseOne<IssuedAction>(
        '¿Qué hacemos con este comprobante?',
        [
          actionChoice('arrow', 'Mandar por email', 'email' as const),
          WHATSAPP_CHOICE,
          actionChoice('download', 'Generar el PDF', 'pdf' as const),
        ],
        'no',
        { back: { label: withIcon('back', 'Volver'), value: 'no' }, escapeValue: 'no' },
      )
    : 'no';

/** Lo que se hace con el PDF además de guardarlo. */
type Way = EmailWay | 'whatsapp';

/** Lo que no pasó si no se genera el PDF. */
const UNDONE: Record<'borrador' | 'email' | 'whatsapp', string> = {
  borrador: 'ni se abrió el borrador',
  email: 'ni se mandó el email',
  whatsapp: 'ni se abrió WhatsApp',
};
const undoneKind = (way: Way): keyof typeof UNDONE => (typeof way === 'string' ? way : 'email');

const notSentText = (way: EmailWay): string =>
  way === 'borrador' ? 'No se abrió el borrador.' : 'No se mandó el email.';

interface IssuedDelivery {
  readonly client: EmailRecipientRef;
  readonly config: ArcliConfig;
  readonly environment: ArcliEnvironment;
  /** Al PDF le falta un dato o puede venir mal: se pregunta antes de mandarlo, como en `email enviar`. */
  readonly incomplete: boolean;
  readonly voucher: PdfVoucher;
  readonly way: Way;
}

/**
 * Manda el PDF recién hecho, como `arcli email enviar`. Lo mandado no vuelve: con avisos, se pregunta antes. El borrador
 * se revisa antes de enviarlo: no pregunta.
 */
async function mailPdf(pdf: SavedPdf, delivery: IssuedDelivery & { readonly way: EmailWay }): Promise<void> {
  const { client, environment, incomplete, voucher, way } = delivery;
  const config = way === 'borrador' ? delivery.config : { ...delivery.config, email: way.account };
  const notSent = () => writeTerminalOutput(noticePanel(`${notSentText(way)} El PDF quedó guardado.`, 'muted'));

  if (
    way !== 'borrador' &&
    incomplete &&
    !(await confirm('¿Mandamos el email igual?', 'Sí, mandarlo', 'No, no mandarlo', undefined, {
      defaultAnswer: false,
    }))
  ) {
    notSent();

    return;
  }

  const to = await askRecipients(config, client, environment);

  if (to === BACK) {
    notSent();

    return;
  }

  await deliverWaiting((interruption) =>
    deliverByEmail(way, issuedEmailable({ pdf, voucher }, { email: to }), config, interruption),
  );
}

/** Un error se muestra sin salir de la lista. Con `delivery`, además lo manda por email o abre el chat. */
async function writePdf(
  voucher: PdfVoucher,
  config: ArcliConfig,
  delivery?: Omit<IssuedDelivery, 'config' | 'voucher'>,
): Promise<void> {
  const [outcome] = await generatePdfs({
    config,
    createExporter: () => createPdfExporter(config, defaultPdfStepDependencies),
    vouchers: [voucher],
  });

  if (!outcome) {
    throw new Error('La generación del PDF terminó sin resultado.');
  }

  writeTerminalOutput(formatPdfOutcomeAsText(outcome));

  if (delivery && 'path' in outcome) {
    const { client, environment, way } = delivery;

    if (way === 'whatsapp') {
      // ARCLI no envía nada: los avisos del PDF ya están a la vista antes de adjuntarlo.
      await deliverByWhatsapp({ client, config, environment, pdfPath: outcome.path, voucher });

      return;
    }

    const incomplete = delivery.incomplete || missingCharacterNotices(outcome).length > 0;

    await mailPdf(outcome, { ...delivery, config, incomplete, voucher, way });
  }
}

/**
 * Mis comprobantes: el PDF del A, B o C que se está viendo, como `arcli pdf generar`. Lo que se contesta va solo
 * al PDF. Si ARCLI no lo arma (`issuedPdfObstacle`), en lugar de la pregunta dice por qué.
 */
export async function offerIssuedPdf(
  session: InteractiveSession,
  detail: Extract<VoucherDetail, { service: 'wsfe' }>,
): Promise<void> {
  const { pointOfSale, voucher, voucherKind } = detail;

  const obstacle = issuedPdfObstacle(voucher);

  if (obstacle) {
    writeTerminalOutput(noticePanel(obstacle, 'muted'));

    return;
  }

  const action = await askIssuedAction(voucher.cae);
  const way = action === 'email' ? await chooseEmailWay() : action === 'whatsapp' ? action : undefined;

  if (action === 'no' || (action === 'email' && !way)) {
    return;
  }

  const { runtime } = session;
  const waiting = waitingSpinner({ outputJson: false });
  const { readFailed, record } = await savedRecordOf(
    openLocalVoucherRecords(runtime, { onWaiting: waiting.onWaiting }),
    {
      arcaType: voucherKind.arcaType,
      cae: voucher.cae,
      number: voucher.number,
      pointOfSale,
    },
  ).finally(() => waiting.stop());

  // Antes de las preguntas: explica por qué se vuelve a pedir algo que se había contestado al emitir.
  if (readFailed) {
    writeLocalDataNotices([{ text: describeUnreadSavedData(readFailed) }]);
  }

  const prepared = { config: runtime.config, detail, record };
  const answers = await askMissingData(issuedPdf(prepared));

  if (answers === BACK) {
    writeTerminalOutput(
      noticePanel(way ? `No se generó el PDF ${UNDONE[undoneKind(way)]}.` : 'No se generó el PDF.', 'muted'),
    );

    return;
  }

  const issued = issuedPdf({ ...prepared, typed: answers });
  const config = await completeIssuer(issued.config, 'no generar el PDF');

  const notices = describeIssuedPdf(issued, { namesOptions: false });

  warnPdfNotices(notices);
  await writePdf(
    billingPdfVoucher(issued.result, issued.input, config),
    config,
    way && {
      client: {
        clientId: record?.clienteId,
        document: { number: detail.voucher.documentNumber, typeCode: detail.voucher.documentTypeCode },
      },
      way,
      environment: detail.environment,
      incomplete: Boolean(readFailed) || notices.length > 0,
    },
  );
}

/**
 * El nombre, el domicilio y la descripción del único ítem, si faltan o ARCA puede haberles cambiado letras. Enter deja el
 * que está, y eso no es escribirlo: no se devuelve, así el aviso sale igual.
 */
async function askExportTexts({ doubtful, missingTexts }: IssuedExportPdf): Promise<ExportPdfInput> {
  const doubtfulValue = (field: 'clientAddress' | 'clientName' | 'item') =>
    doubtful.find((text) => text.field === field && (text.item?.only ?? true))?.value;
  const name = doubtfulValue('clientName');
  const address = doubtfulValue('clientAddress');
  const description = doubtfulValue('item');
  const written = (answer: string, current: string | undefined) => (answer === current ? undefined : answer);

  if (name ?? address ?? description) {
    writeTerminalOutput(noticePanel(DOUBTFUL_TEXTS_REASON, 'muted'));
  }

  return {
    receiverName: name || missingTexts.includes('clientName') ? written(await askReceiverName(name), name) : undefined,
    receiverAddress:
      address || missingTexts.includes('clientAddress')
        ? written(await askReceiverAddress(address), address)
        : undefined,
    pdfDescription: description
      ? written(await askText('Descripción del ítem', { defaultValue: description }), description)
      : undefined,
  };
}

/**
 * Mis comprobantes: el PDF de la E o la nota E que se está viendo. Lo busca de nuevo, como `arcli pdf generar`, porque la
 * lista no trae los nombres que imprime el PDF: si se emitió con ARCLI están guardados y no se consulta a ARCA.
 */
export async function offerIssuedExportPdf(
  session: InteractiveSession,
  { environment, pointOfSale, service, voucher, voucherKind }: IssuedExportDetail,
  gateway: ExportGateway,
): Promise<void> {
  const action = await askIssuedAction(voucher.cae);
  const way = action === 'email' ? await chooseEmailWay() : action === 'whatsapp' ? action : undefined;

  if (action === 'no' || (action === 'email' && !way)) {
    return;
  }

  const { runtime } = session;
  const source = { gateway: withPrintedNames(gateway), service, voucherKind };
  const found = await orShowQueryError(() =>
    waitForArca(
      'Buscando el comprobante...',
      async (_signal, setText) => {
        const records = openLocalVoucherRecords(runtime, { onWaiting: () => setText(LOCAL_RECORDS_BUSY_TEXT) });
        const detail = await lookupVoucher(
          { service, voucherKind },
          { environment, number: voucher.number, pointOfSale },
          { arcaOnly: isArcaOnly({}, runtime), lacks: lacksPrintedNames, queryArca: (run) => run(source), records },
        );
        const saved = await savedRecordOf(
          records,
          { arcaType: voucherKind.arcaType, cae: detail.voucher.cae, number: voucher.number, pointOfSale },
          detail.local,
        );

        return { detail, saved };
      },
      { pending: true, query: true },
    ),
  );

  if (found?.detail.service !== 'wsfex') {
    return;
  }

  const { detail, saved } = found;

  writeLocalDataNotices([
    ...describeLocalLookup(detail.local, { environment, pointOfSale, shortcut: voucherKind.shortcut }),
    ...(saved.readFailed ? [{ text: describeUnreadSavedData(saved.readFailed) }] : []),
  ]);

  const prepared = { config: runtime.config, detail, record: saved.record };
  const issued = issuedExportPdf({ ...prepared, typed: await askExportTexts(issuedExportPdf(prepared)) });
  const config = await completeIssuer(issued.config, 'no generar el PDF');

  const notices = describeIssuedExportPdf(issued, { namesOptions: false });

  warnPdfNotices(notices);
  await writePdf(
    { family: 'export', result: issued.result },
    config,
    way && {
      client: { clientId: saved.record?.clienteId },
      way,
      environment: detail.environment,
      incomplete: Boolean(saved.readFailed) || notices.length > 0,
    },
  );
}
