import type { ArcliConfig, ArcliEnvironment } from '../../modules/config/config.schemas';
import type { EmailableResult, EmailableVoucher } from '../../modules/email/email-delivery';
import { deliveryPanels } from '../../modules/email/email-outcome.presenter';
import { BACK, type Back } from '../../modules/interactive/wizard';
import { noticePanel, withIcon, writeTerminalOutput } from '../../ui';
import { attachEmails, defaultPdfStepDependencies, openDraft } from '../commands/billing.command.pdf';
import { formatCliError } from '../error-output';
import type { DeliveryInterruption } from '../interruption';
import { emailIsReady } from '../voucher-email';

import { actionChoice } from './action-choice';
import { runEmailSetup } from './email.flow';
import { chooseOne, isPromptCancellation } from './prompts';
import { askRecipients, type EmailRecipientRef, savedConfig } from './send-email';

/*
 * Cómo sale por email un comprobante desde el asistente, al emitirlo o desde la lista: en un borrador o con la cuenta.
 * Mandarlo y abrir el borrador es lo de los comandos (`attachEmails`, `openDraft`): acá solo se pregunta.
 */

/** Cómo sale: un borrador que envía la persona o, con la cuenta configurada, ARCLI. */
export type EmailWay = { readonly account: ArcliConfig['email'] } | 'borrador';

const DRAFT_CHOICE = actionChoice('check', 'Abrir un borrador en tu correo', 'borrador' as const, {
  description: 'Lo revisás y lo enviás vos, sin darle tu contraseña a ARCLI',
});
const SETUP_CHOICE = actionChoice('edit', 'Configurar el envío automático', 'configurar' as const, {
  description: 'ARCLI lo manda desde tu casilla, con tu contraseña',
});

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
    await openDraft(item, config, deps).catch((error: unknown) => writeTerminalOutput(formatCliError(error)));

    return;
  }

  const [sent] = await attachEmails([item], { ...config, email: way.account }, deps);

  writeTerminalOutput(deliveryPanels({ email: sent?.email }).join('\n'));
}

/**
 * Después de emitir y de generar el PDF, ofrece mandarlo, con "No" primero: con la cuenta configurada, o en un borrador o
 * configurándola. Las preguntas van en `delivery.whileAsking`; con Esc o Ctrl+C no se manda ni se abre nada.
 */
export async function offerEmittedEmail<R extends EmailableResult>(options: {
  readonly client: EmailRecipientRef;
  readonly config: ArcliConfig;
  readonly delivery: DeliveryInterruption;
  readonly environment: ArcliEnvironment;
  /** El comprobante con su PDF, para esas direcciones. */
  readonly emailable: (to: readonly string[]) => EmailableVoucher<R>;
}): Promise<void> {
  const { client, config, delivery, emailable, environment } = options;
  const notSent = () =>
    writeTerminalOutput(noticePanel('No se mandó el email. El comprobante ya quedó emitido.', 'muted'));

  try {
    // `undefined`: "No", o ya se está cortando por una señal.
    const answer = await delivery.whileAsking(async () => {
      const ready = savedAccount(latestConfig(config));
      const wanted = await chooseOne<Back | 'borrador' | 'configurar' | 'no' | 'si'>(
        '¿Lo mandamos por email?',
        [
          actionChoice('cross', 'No', 'no'),
          ...(ready ? [actionChoice('check', 'Sí', 'si' as const)] : [DRAFT_CHOICE, SETUP_CHOICE]),
        ],
        'no',
        { escapeLabel: 'no mandarlo', escapeValue: BACK },
      );

      if (wanted === BACK || wanted === 'no') {
        return wanted === BACK ? BACK : undefined;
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
    } else if (answer) {
      await deliverByEmail(answer.way, emailable(answer.to), config, delivery);
    }
  } catch (error) {
    if (!isPromptCancellation(error)) {
      // Con el comprobante emitido, lo que falle al configurar o mandar se muestra y se sigue.
      writeTerminalOutput(formatCliError(error));
    }

    notSent();
  }
}
