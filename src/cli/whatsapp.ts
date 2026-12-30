import type { ArcliConfig, ArcliEnvironment } from '../modules/config/config.schemas';
import { type PdfVoucher, pdfVoucherData } from '../modules/pdf/pdf-generation';
import {
  buildWhatsappChat,
  type ChatRecipient,
  findChatClient,
  type WhatsappChat,
} from '../modules/whatsapp/whatsapp-chat';
import { tryOpenUrl } from '../services/browser/open-url';
import { copyToClipboard } from '../services/clipboard/clipboard';
import {
  attentionNoticesPanel,
  commandPanel,
  pathLink,
  renderKeyValueRows,
  resolveKeyValueLabelWidth,
  sheetPanel,
  supportsHyperlinks,
  writeTerminalOutput,
} from '../ui';

import { assistantClients } from './interactive/saved-clients';

/*
 * WhatsApp de un comprobante emitido, igual en `arcli whatsapp` y en el asistente: ARCLI no manda nada, abre el chat con
 * el mensaje escrito y la persona adjunta el PDF y lo envía.
 */

/** El chat de ese comprobante, con la ficha de su cliente si está guardado en esta computadora. */
export async function voucherChat({
  config,
  environment,
  recipient,
  typed,
  voucher,
}: {
  readonly config: ArcliConfig;
  readonly environment: ArcliEnvironment;
  readonly recipient: ChatRecipient;
  /** `--telefono`. */
  readonly typed?: string;
  readonly voucher: PdfVoucher;
}): Promise<WhatsappChat> {
  const clients = await assistantClients(config, 'el chat lo elegís vos').list();

  return buildWhatsappChat({
    client: findChatClient(clients, recipient),
    data: pdfVoucherData(voucher, config),
    environment,
    template: config.whatsapp?.mensaje,
    typed,
  });
}

const PHONE_EXAMPLE = 'con `+` y el código de país, como `+54 9 11 4444-5555`';

/** Por qué el chat lo elige la persona y qué hacer para que la próxima se abra solo. */
export function describeChatGap({ client, gap, written }: WhatsappChat): string | undefined {
  const name = client?.nombre ?? client?.nombreFantasia ?? client?.alias ?? 'El cliente';

  switch (gap) {
    case 'testing':
      return 'Es de testing: el chat lo elegís vos, así una prueba no le llega a tu cliente.';
    case 'dudoso':
      if (!written) {
        return `\`--telefono\` está vacío: escribí el número ${PHONE_EXAMPLE}.`;
      }

      return `No está claro a qué número corresponde "${written}": escribilo ${PHONE_EXAMPLE}.`;
    case 'sin-telefono':
      return `${name} no tiene teléfono en su ficha: sumalo con \`arcli clientes editar ${client?.alias ?? client?.numeroDocumento ?? '<cliente>'} --telefono <numero>\`, ${PHONE_EXAMPLE}.`;
    case 'sin-cliente':
      return 'No hay un cliente guardado para este comprobante, así que no hay un teléfono.';
    case undefined:
      return undefined;
  }
}

/** A quién va el chat: el nombre de la ficha, si hay, y el número, para mirarlo antes de enviar. */
function chatLabel({ client, phone }: WhatsappChat): string {
  if (!phone) {
    return 'lo elegís vos';
  }

  const name = client?.nombre ?? client?.nombreFantasia;

  return name ? `${name} · +${phone}` : `+${phone}`;
}

function chatPanel(chat: WhatsappChat, pdfPath: string, status: Parameters<typeof sheetPanel>[2]): string {
  const rows: Array<[string, string]> = [
    ['Chat', chatLabel(chat)],
    ['Adjuntar', supportsHyperlinks() ? pathLink(pdfPath) : pdfPath],
  ];

  return sheetPanel(
    'WhatsApp',
    [...renderKeyValueRows(rows, { labelWidth: resolveKeyValueLabelWidth('standard', rows) }), '', chat.message],
    status,
  );
}

const linkPanel = ({ link }: WhatsappChat): string => commandPanel('El enlace del chat:', link);

const withNotices = (notices: ReadonlyArray<string | undefined>): string[] => {
  const shown = notices.filter((notice) => notice !== undefined);

  return shown.length > 0 ? [attentionNoticesPanel('Avisos', shown)] : [];
};

/** Sin abrir ni copiar nada (sin terminal): lo que hace falta para hacerlo a mano. */
export function formatWhatsappChat(chat: WhatsappChat, pdfPath: string): string {
  return [
    chatPanel(chat, pdfPath, { footer: 'No se abrió nada' }),
    ...withNotices([describeChatGap(chat)]),
    linkPanel(chat),
  ].join('\n');
}

/**
 * Abre el chat. Sin un número seguro, el mensaje además se copia; si no se puede abrir, se copia y se muestra el
 * enlace. Nunca dice que se envió.
 */
export async function openWhatsappChat(chat: WhatsappChat, pdfPath: string): Promise<void> {
  const copyMessage = () => copyToClipboard(chat.message);
  let copied = chat.phone ? undefined : copyMessage();
  const opened = await tryOpenUrl(chat.link);

  if (!opened) {
    copied ??= copyMessage();
  }

  const copyNotice =
    copied === undefined
      ? undefined
      : copied
        ? 'El mensaje quedó copiado, para pegarlo en el chat.'
        : 'No se pudo copiar el mensaje: copialo de arriba.';

  writeTerminalOutput(
    [
      chatPanel(
        chat,
        pdfPath,
        opened
          ? {
              footer: chat.phone
                ? 'Chat abierto: falta que lo envíes vos'
                : 'WhatsApp abierto: elegí el chat; falta que lo envíes vos',
              tone: 'success',
            }
          : { footer: 'No se pudo abrir WhatsApp', tone: 'warning' },
      ),
      ...withNotices([describeChatGap(chat), copyNotice]),
      ...(opened ? [] : [linkPanel(chat)]),
    ].join('\n'),
  );
}
