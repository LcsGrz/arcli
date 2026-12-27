import { InputValidationError } from '../../lib/errors/app-error';
import type { BillingCommandInput } from '../../modules/billing/billing.schemas';
import { documentTypeCode, isPassportDocumentType } from '../../modules/catalog/arca-codes';
import type { ArcliConfig, ArcliEnvironment } from '../../modules/config/config.schemas';
import { buildEmailStatus } from '../../modules/email/email-account';
import { resolveVoucherEmail } from '../../modules/email/email-request';
import { BACK, type Back } from '../../modules/interactive/wizard';
import { nodeLocalFiles } from '../../services/files/local-files';
import { noticePanel, writeTerminalOutput } from '../../ui';
import { withConfigService } from '../config-service';
import { emailIsReady } from '../voucher-email';

import { runEmailSetup } from './email.flow';
import { askTextStep, confirm } from './prompts';
import { assistantClients } from './saved-clients';

/*
 * La cuenta y las direcciones para mandar un comprobante por email desde el asistente. Cuándo se ofrece y cómo sale está
 * en `email-offer.ts`.
 */

/** A quién se le facturó, para proponer los emails de su ficha. */
export interface EmailRecipientRef {
  /** El cliente guardado que se eligió o con el que quedó lo emitido. */
  readonly clientId?: string;
  /** El documento del receptor, con su código de ARCA. */
  readonly document?: { readonly number: number; readonly typeCode: number };
  /** Sin `clientId`: el cliente con que quedó guardado el comprobante del que se copia (nota E, "Repetir" E). */
  readonly savedClientId?: () => Promise<string | undefined>;
}

/** El receptor de un comprobante de A, B, C, FCE o un recibo. */
export const billingRecipient = ({
  documentNumber,
  documentType,
  savedClient,
}: Partial<Pick<BillingCommandInput, 'documentNumber' | 'documentType' | 'savedClient'>>): EmailRecipientRef => ({
  clientId: savedClient?.id,
  document:
    documentNumber && documentType ? { number: documentNumber, typeCode: documentTypeCode(documentType) } : undefined,
});

export const savedConfig = (): ArcliConfig => withConfigService((service) => service.getConfig());

/**
 * La cuenta con la que se manda, según la config guardada ahora (no la leída al arrancar), ofreciendo configurarla si
 * falta. `undefined` si dice que no o la guía no se termina.
 */
export async function readyEmailAccount(): Promise<ArcliConfig['email']> {
  if (!emailIsReady(savedConfig())) {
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

  const config = savedConfig();

  return emailIsReady(config) ? config.email : undefined;
}

/** Los de la ficha: la del cliente elegido o, si no, la del que tiene ese documento. */
async function savedEmails(
  config: ArcliConfig,
  { clientId: chosen, document, savedClientId }: EmailRecipientRef,
): Promise<readonly string[]> {
  const clientId = chosen ?? (await savedClientId?.());

  // Con un pasaporte no se busca: el del cliente con un DNI igual sería el email de otra persona.
  const documentNumber = document && !isPassportDocumentType(document.typeCode) ? document.number : undefined;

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
  {
    escapeLabel = 'no mandarlo',
    written: already,
  }: {
    readonly escapeLabel?: string;
    /** Lo que ya se escribió: se propone eso. */ readonly written?: readonly string[];
  } = {},
): Promise<Back | readonly string[]> {
  if (environment === 'testing') {
    writeTerminalOutput(noticePanel('Es de testing, sin validez fiscal: el email lo aclara.', 'warning'));
  }

  const proposed =
    already ??
    (environment === 'testing'
      ? [buildEmailStatus(config, nodeLocalFiles).sender ?? '']
      : await savedEmails(config, client));
  const written = await askTextStep('Email (si son varios, separados por coma):', {
    escapeLabel,
    previousAnswer: proposed.join(', '),
    validate: validateRecipients,
  });

  return written === BACK ? BACK : (resolveVoucherEmail({ email: written }).email ?? BACK);
}
