import type { Command } from 'commander';

import { serializePdfOutcome } from '../../modules/pdf/pdf.serialize';
import { serializeVoucherKind } from '../../modules/vouchers/voucher-history.presenter';
import type { ChatRecipient } from '../../modules/whatsapp/whatsapp-chat';
import { writeTerminalOutput } from '../../ui';
import { writeCommandOutput } from '../command-output';
import { isInteractiveTerminal } from '../interactive-terminal';
import { serializeOrigin } from '../voucher-lookup-output';
import { warnLocalLookup } from '../voucher-query';
import { describeChatGap, formatWhatsappChat, openWhatsappChat, voucherChat } from '../whatsapp';

import type { IssuedPdfOptions } from './issued-pdf.options';
import { generateIssuedPdf, type IssuedPdf, issuedPdfNotices, issuedPdfPanels } from './issued-pdf.shared';

export interface WhatsappOptions extends IssuedPdfOptions {
  readonly telefono?: string;
}

/** A quién se le facturó. La E no tiene documento: su `Cuit_pais_cliente` es el mismo para todo un país. */
function recipientOf({ detail, record }: IssuedPdf): ChatRecipient {
  const clientId = record?.clienteId;

  return detail.service === 'wsfex'
    ? { clientId }
    : {
        clientId,
        document: { number: detail.voucher.documentNumber, typeCode: detail.voucher.documentTypeCode },
      };
}

export async function openIssuedVoucherChat(
  shortcut: string,
  number: string,
  options: WhatsappOptions,
  self: Command,
): Promise<void> {
  const issued = await generateIssuedPdf(shortcut, number, options, self);
  const { config, detail, local, pdf } = issued;
  const chat = await voucherChat({
    config,
    environment: detail.environment,
    recipient: recipientOf(issued),
    typed: options.telefono,
    voucher: issued.voucher,
  });

  // Abrir el chat lo mira una persona: sin terminal o con `--json` se devuelve el enlace.
  if (!local.outputJson && isInteractiveTerminal()) {
    writeTerminalOutput(issuedPdfPanels(issued));
    await openWhatsappChat(chat, pdf.path);
  } else {
    const gap = describeChatGap(chat);

    writeCommandOutput(local.outputJson, {
      json: () => ({
        ...serializeVoucherKind(detail.voucherKind),
        entorno: detail.environment,
        puntoVenta: detail.pointOfSale,
        numero: detail.voucher.number,
        ...serializeOrigin(detail.origin),
        ...serializePdfOutcome(pdf),
        whatsapp: { enlace: chat.link, mensaje: chat.message, telefono: chat.phone ?? null },
        avisos: [...issuedPdfNotices(issued), ...(gap ? [gap] : [])],
      }),
      text: () => [issuedPdfPanels(issued), formatWhatsappChat(chat, pdf.path)].join('\n'),
    });
  }

  await warnLocalLookup(local, detail);
}
