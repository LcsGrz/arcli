import { InputValidationError } from '../../lib/errors/app-error';
import type { ArcliConfig, ArcliEnvironment } from '../../modules/config/config.schemas';
import type { EmailOutcome } from '../../modules/email/email.types';
import { buildEmailStatus } from '../../modules/email/email-account';
import { deliveryPanels } from '../../modules/email/email-outcome.presenter';
import { resolveVoucherEmail } from '../../modules/email/email-request';
import { BACK, type Back } from '../../modules/interactive/wizard';
import { nodeLocalFiles } from '../../services/files/local-files';
import { noticePanel, writeTerminalOutput } from '../../ui';
import { withConfigService } from '../config-service';
import type { DeliveryInterruption } from '../interruption';

import { actionChoice } from './action-choice';
import { runEmailSetup } from './email.flow';
import { askTextStep, chooseOne, confirm, isPromptCancellation } from './prompts';
import { assistantClients } from './saved-clients';

/*
 * Las preguntas para mandar un comprobante por email desde el asistente, al emitirlo o desde la lista. Cómo se manda es
 * lo de los comandos (`attachEmails`): acá solo se pregunta.
 */

/** A quién se le facturó, para proponer los emails de su ficha. */
export interface EmailRecipientRef {
  /** El cliente guardado que se eligió o con el que quedó lo emitido. */
  readonly clientId?: string;
  readonly documentNumber?: number;
  /** Sin `clientId`: el cliente con que quedó guardado el comprobante del que se copia (nota E, "Repetir" E). */
  readonly savedClientId?: () => Promise<string | undefined>;
}

export const emailIsReady = (config: Pick<ArcliConfig, 'email'>): boolean =>
  buildEmailStatus(config, nodeLocalFiles).ready;

/**
 * La cuenta con la que se manda, según la config guardada ahora (no la leída al arrancar), ofreciendo configurarla si
 * falta. `undefined` si dice que no o la guía no se termina.
 */
export async function readyEmailAccount(): Promise<ArcliConfig['email']> {
  const read = () => withConfigService((service) => service.getConfig());

  if (!emailIsReady(read())) {
    const setUp = await confirm(
      'El email todavía no está configurado. ¿Lo configuramos ahora?',
      'Sí, configurarlo',
      'Ahora no',
    );

    if (!setUp) {
      return undefined;
    }

    await runEmailSetup();
  }

  const config = read();

  return emailIsReady(config) ? config.email : undefined;
}

/** Los de la ficha: la del cliente elegido o, si no, la del que tiene ese documento. */
async function savedEmails(
  config: ArcliConfig,
  { clientId: chosen, documentNumber, savedClientId }: EmailRecipientRef,
): Promise<readonly string[]> {
  const clientId = chosen ?? (await savedClientId?.());

  if (clientId === undefined && !documentNumber) {
    return [];
  }

  const clients = await assistantClients(config, 'la dirección se escribe a mano').list();
  const client =
    clients.find(({ id }) => id === clientId) ??
    clients.find(({ numeroDocumento }) => numeroDocumento === String(documentNumber));

  return client?.emails ?? [];
}

function validateRecipients(written: string): string | true {
  if (!written.replaceAll(',', '').trim()) {
    return 'Escribí un email, como nombre@dominio.com.';
  }

  try {
    resolveVoucherEmail({ email: written });

    return true;
  } catch (error) {
    if (error instanceof InputValidationError) {
      return error.message;
    }

    throw error;
  }
}

/**
 * A qué direcciones, con las de la ficha ya escritas. Esc, BACK. En testing avisa antes y arranca con la dirección
 * propia: un comprobante de prueba no le llega al cliente sin escribir su email.
 */
export async function askRecipients(
  config: ArcliConfig,
  client: EmailRecipientRef,
  environment: ArcliEnvironment,
): Promise<Back | readonly string[]> {
  if (environment === 'testing') {
    writeTerminalOutput(noticePanel('Es de testing, sin validez fiscal: el email lo aclara.', 'warning'));
  }

  const proposed =
    environment === 'testing'
      ? [buildEmailStatus(config, nodeLocalFiles).sender ?? '']
      : await savedEmails(config, client);
  const written = await askTextStep('Email (si son varios, separados por coma):', {
    escapeLabel: 'no mandarlo',
    previousAnswer: proposed.join(', '),
    validate: validateRecipients,
  });

  return written === BACK ? BACK : (resolveVoucherEmail({ email: written }).email ?? BACK);
}

/**
 * Después de emitir y de generar el PDF: si el email está listo para usarse, ofrece mandarlo, con "No" primero. Sin
 * configurar, no dice nada. Las preguntas van en `delivery.whileAsking`; con Esc o Ctrl+C no se manda.
 */
export async function offerEmittedEmail(options: {
  readonly client: EmailRecipientRef;
  readonly config: ArcliConfig;
  readonly delivery: DeliveryInterruption;
  readonly environment: ArcliEnvironment;
  readonly send: (to: readonly string[]) => Promise<EmailOutcome | undefined>;
}): Promise<void> {
  const { client, config, delivery, environment, send } = options;

  if (!emailIsReady(config)) {
    return;
  }

  const notSent = () =>
    writeTerminalOutput(noticePanel('No se mandó el email. El comprobante ya quedó emitido.', 'muted'));

  try {
    // `undefined`: "No", o ya se está cortando por una señal.
    const to = await delivery.whileAsking(async () => {
      const wanted = await chooseOne<Back | boolean>(
        '¿Lo mandamos por email?',
        [actionChoice('cross', 'No', false), actionChoice('check', 'Sí', true)],
        false,
        { escapeLabel: 'no mandarlo', escapeValue: BACK },
      );

      if (wanted === BACK) {
        return BACK;
      }

      return wanted ? askRecipients(config, client, environment) : undefined;
    });

    if (to === BACK) {
      notSent();
    } else if (to) {
      writeTerminalOutput(deliveryPanels({ email: await send(to) }).join('\n'));
    }
  } catch (error) {
    if (!isPromptCancellation(error)) {
      throw error;
    }

    notSent();
  }
}
