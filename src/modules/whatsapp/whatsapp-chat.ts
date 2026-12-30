import { documentTypeCode } from '../catalog/arca-codes';
import { EXPORT_VOUCHER_KINDS } from '../catalog/export-kinds';
import { formatVoucherWithArticle } from '../catalog/voucher-names';
import { namedVoucherKind } from '../catalog/voucher-types';
import type { StoredClient } from '../clients/client-store';
import type { ArcliEnvironment } from '../config/config.schemas';
import type { InvoicePdfData } from '../pdf/pdf.types';
import { renderVoucherTextTemplate } from '../voucher-text/voucher-text-template';
import { TESTING_NOTICE, voucherTextValues } from '../voucher-text/voucher-text-values';

import { whatsappPhone } from './whatsapp-phone';

/** Por qué no se sabe a qué chat mandarlo: lo elige la persona. */
type WhatsappGap = 'dudoso' | 'sin-cliente' | 'sin-telefono' | 'testing';

export interface WhatsappChat {
  /** El cliente guardado del comprobante, si se buscó y está. */
  readonly client?: StoredClient;
  readonly gap?: WhatsappGap;
  /** El enlace de `wa.me`; sin `phone`, WhatsApp pide elegir el chat. */
  readonly link: string;
  readonly message: string;
  readonly phone?: string;
  /** El teléfono como está escrito, de la ficha o de `--telefono`. */
  readonly written?: string;
}

/** El mensaje: el de `whatsapp.mensaje` o el de ARCLI. En testing lleva el mismo aviso que el email. */
function chatMessage(data: InvoicePdfData, environment: ArcliEnvironment, template?: string): string {
  const values = voucherTextValues(data);
  const message =
    template === undefined
      ? `Hola. Te mando ${formatVoucherWithArticle(namedVoucherKind(data.cbteTipo))} ${values.numero} por ${values.total}.`
      : renderVoucherTextTemplate(template.replace(/\r\n?/g, '\n'), values).trim();

  return environment === 'testing' ? `${TESTING_NOTICE}\n\n${message}` : message;
}

/** A quién se le facturó, para buscar su ficha. */
export interface ChatRecipient {
  /** El cliente guardado que se eligió o con el que quedó lo emitido. */
  readonly clientId?: string;
  /** El documento del comprobante, con su código de ARCA. */
  readonly document?: { readonly number: number; readonly typeCode: number };
}

const SAVED_DOCUMENT_TYPES = (['cuit', 'cuil', 'dni'] as const).map(documentTypeCode);

/**
 * La ficha del cliente: por el documento del comprobante; sin un CUIT, CUIL o DNI (consumidor final, la E), la del
 * cliente con que se facturó. Nunca por el nombre. A diferencia de `savedEmails`, con documento manda el documento y no
 * el cliente elegido: el chat es de quien figura en el comprobante.
 */
export function findChatClient(
  clients: readonly StoredClient[],
  { clientId, document }: ChatRecipient,
): StoredClient | undefined {
  return document?.number && SAVED_DOCUMENT_TYPES.includes(document.typeCode)
    ? clients.find(({ numeroDocumento }) => numeroDocumento === String(document.number))
    : clients.find(({ id }) => id === clientId);
}

/** Por qué no hay un número. Lo escrito en `--telefono`, aunque venga vacío, no habla de la ficha. */
function chatGap({
  client,
  environment,
  typed,
  written,
}: {
  readonly client?: StoredClient;
  readonly environment: ArcliEnvironment;
  readonly typed?: string;
  readonly written?: string;
}): WhatsappGap {
  if (typed !== undefined || written) {
    return 'dudoso';
  }

  if (environment === 'testing') {
    return 'testing';
  }

  return client ? 'sin-telefono' : 'sin-cliente';
}

export async function buildWhatsappChat({
  client,
  data,
  environment,
  template,
  typed,
}: {
  readonly client?: StoredClient;
  readonly data: InvoicePdfData;
  readonly environment: ArcliEnvironment;
  readonly template?: string;
  /** `--telefono`: vale solo para esta vez, en lugar del de la ficha. */
  readonly typed?: string;
}): Promise<WhatsappChat> {
  const message = chatMessage(data, environment, template);
  // En testing no se usa la ficha: un comprobante de prueba no apunta a un cliente.
  const saved = environment === 'testing' ? undefined : client?.telefono;
  const written = (typed ?? saved)?.trim();
  const isExport = EXPORT_VOUCHER_KINDS.some(({ arcaType }) => arcaType === data.cbteTipo);
  const foreign = isExport || client?.pais !== undefined;
  const phone = written === undefined ? undefined : await whatsappPhone(written, { foreign });
  return {
    client,
    gap: phone ? undefined : chatGap({ client, environment, typed, written }),
    link: `https://wa.me/${phone ?? ''}?text=${encodeURIComponent(message)}`,
    message,
    phone,
    written,
  };
}
