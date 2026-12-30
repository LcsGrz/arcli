import type { ArcliConfig, ArcliEnvironment } from '../../modules/config/config.schemas';
import type { EmailableResult, EmailableVoucher } from '../../modules/email/email-delivery';
import { deliveryPanels } from '../../modules/email/email-outcome.presenter';
import { BACK, type Back } from '../../modules/interactive/wizard';
import type { PdfVoucher } from '../../modules/pdf/pdf-generation';
import { noticePanel, withIcon, writeTerminalOutput } from '../../ui';
import { attachEmails, defaultPdfStepDependencies, openDraft } from '../commands/billing.command.pdf';
import type { DeliveryInterruption } from '../interruption';
import { emailIsReady } from '../voucher-email';
import { openWhatsappChat, voucherChat } from '../whatsapp';

import { actionChoice } from './action-choice';
import { runEmailSetup } from './email.flow';
import { markIfNew } from './new-mark';
import { chooseOne, isPromptCancellation } from './prompts';
import { askRecipients, type EmailRecipientRef, savedConfig } from './send-email';
import { showStepError } from './show-assistant-error';

/*
 * Cómo le llega al cliente un comprobante desde el asistente, al emitirlo o desde la lista: por email, en un borrador o
 * con la cuenta, o por WhatsApp. Mandarlo, abrir el borrador y abrir el chat es lo de los comandos (`attachEmails`,
 * `openDraft`, `openWhatsappChat`): acá solo se pregunta.
 */

/** Cómo sale: un borrador que envía la persona o, con la cuenta configurada, ARCLI. */
export type EmailWay = { readonly account: ArcliConfig['email'] } | 'borrador';

const DRAFT_CHOICE = actionChoice('check', 'Abrir un borrador en tu correo', 'borrador' as const, {
  description: 'Lo revisás y lo enviás vos, sin darle tu contraseña a ARCLI',
});
const SETUP_CHOICE = actionChoice('edit', 'Configurar el envío automático', 'configurar' as const, {
  description: 'ARCLI lo manda desde tu casilla, con tu contraseña',
});

export const WHATSAPP_CHOICE = markIfNew(
  actionChoice('check', 'Mandar por WhatsApp', 'whatsapp' as const, {
    description: 'Abre el chat con el mensaje escrito: vos adjuntás el PDF y lo enviás',
  }),
  'whatsapp',
);

/** Abre el chat de un comprobante con su PDF ya hecho, como `arcli whatsapp`. */
export async function deliverByWhatsapp({
  client,
  config,
  environment,
  pdfPath,
  voucher,
}: {
  readonly client: EmailRecipientRef;
  readonly config: ArcliConfig;
  readonly environment: ArcliEnvironment;
  readonly pdfPath: string;
  readonly voucher: PdfVoucher;
}): Promise<void> {
  if (environment === 'testing') {
    writeTerminalOutput(noticePanel('Es de testing, sin validez fiscal: el mensaje lo aclara.', 'warning'));
  }

  const chat = await voucherChat({
    // El `whatsapp.mensaje` guardado ahora: la sesión no relee la config.
    config: { ...config, whatsapp: latestConfig(config).whatsapp },
    environment,
    recipient: { clientId: client.clientId ?? (await client.savedClientId?.()), document: client.document },
    voucher,
  });

  await openWhatsappChat(chat, pdfPath);
}

/** La cuenta guardada ahora (la sesión no relee la config). `undefined` si falta algo. */
function savedAccount(config: ArcliConfig = savedConfig()): EmailWay | undefined {
  return emailIsReady(config) ? { account: config.email } : undefined;
}

/** Después de emitir, no poder releer la config no frena la oferta: vale la que ya se tenía. */
function latestConfig(known: ArcliConfig): ArcliConfig {
  try {
    return savedConfig();
  } catch {
    return known;
  }
}

/** La cuenta después de la guía; `undefined` si no se termina. */
async function setUpAccount(): Promise<EmailWay | undefined> {
  await runEmailSetup();

  return savedAccount();
}

/** Desde la lista: con la cuenta lista, esa; si no, el borrador o configurarla. `undefined`: nada. */
export async function chooseEmailWay(): Promise<EmailWay | undefined> {
  const account = savedAccount();

  if (account) {
    return account;
  }

  const way = await chooseOne<'borrador' | 'configurar' | 'volver'>(
    '¿Cómo lo mandamos por email?',
    [DRAFT_CHOICE, SETUP_CHOICE],
    'borrador',
    { back: { label: withIcon('back', 'Volver'), value: 'volver' }, escapeValue: 'volver' },
  );

  if (way === 'configurar') {
    return setUpAccount();
  }

  return way === 'borrador' ? way : undefined;
}

/** Manda el PDF recién hecho o abre su borrador. No lanza: lo que falle se muestra. */
export async function deliverByEmail<R extends EmailableResult>(
  way: EmailWay,
  item: EmailableVoucher<R>,
  config: ArcliConfig,
  interruption: DeliveryInterruption,
): Promise<void> {
  const deps = { ...defaultPdfStepDependencies, interruption };

  if (way === 'borrador') {
    await openDraft(item, config, deps).catch(showStepError);

    return;
  }

  const [sent] = await attachEmails([item], { ...config, email: way.account }, deps);

  writeTerminalOutput(deliveryPanels({ email: sent?.email }).join('\n'));
}

/**
 * Después de emitir y de generar el PDF, ofrece mandarlo, con "No" primero: por email (con la cuenta configurada, o en
 * un borrador o configurándola) o por WhatsApp. Las preguntas van en `delivery.whileAsking`; con Esc o Ctrl+C no se
 * manda ni se abre nada.
 */
export async function offerEmittedDelivery<R extends EmailableResult>(options: {
  readonly client: EmailRecipientRef;
  readonly config: ArcliConfig;
  readonly delivery: DeliveryInterruption;
  readonly environment: ArcliEnvironment;
  /** El comprobante con su PDF, para esas direcciones. */
  readonly emailable: (to: readonly string[]) => EmailableVoucher<R>;
}): Promise<void> {
  const { client, config, delivery, emailable, environment } = options;
  const notSent = () => writeTerminalOutput(noticePanel('No se mandó nada. El comprobante ya quedó emitido.', 'muted'));

  try {
    // `undefined`: "No", o ya se está cortando por una señal.
    const answer = await delivery.whileAsking(async () => {
      const ready = savedAccount(latestConfig(config));
      const wanted = await chooseOne<Back | 'borrador' | 'configurar' | 'no' | 'si' | 'whatsapp'>(
        '¿Se lo mandamos al cliente?',
        [
          actionChoice('cross', 'No', 'no'),
          ...(ready ? [actionChoice('check', 'Mandar por email', 'si' as const)] : [DRAFT_CHOICE, SETUP_CHOICE]),
          WHATSAPP_CHOICE,
        ],
        'no',
        { escapeLabel: 'no mandarlo', escapeValue: BACK },
      );

      if (wanted === BACK || wanted === 'no') {
        return wanted === BACK ? BACK : undefined;
      }

      if (wanted === 'whatsapp') {
        return { way: wanted };
      }

      const way = wanted === 'borrador' ? wanted : wanted === 'si' ? ready : await setUpAccount();

      if (!way) {
        return BACK;
      }

      const to = await askRecipients(
        way === 'borrador' ? config : { ...config, email: way.account },
        client,
        environment,
      );

      return to === BACK ? BACK : { to, way };
    });

    if (answer === BACK) {
      notSent();
    } else if (answer?.way === 'whatsapp') {
      const { result, voucher } = emailable([]);

      // Sin PDF no hay oferta: quien llama lo controla.
      if (result.pdf && 'path' in result.pdf) {
        await deliverByWhatsapp({ client, config, environment, pdfPath: result.pdf.path, voucher: voucher() });
      }
    } else if (answer) {
      await deliverByEmail(answer.way, emailable(answer.to), config, delivery);
    }
  } catch (error) {
    if (!isPromptCancellation(error)) {
      // Con el comprobante emitido, lo que falle al configurar o mandar se muestra y se sigue.
      showStepError(error);
    }

    notSent();
  }
}
