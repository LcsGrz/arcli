import type { Command } from 'commander';

import { AppError, InputValidationError } from '../../lib/errors/app-error';
import type { EmailAccount, EmailOutcome } from '../../modules/email/email.types';
import { buildEmailStatus, describeEmailGap } from '../../modules/email/email-account';
import { resolveVoucherEmail, type VoucherEmailInput } from '../../modules/email/email-request';
import { nodeLocalFiles } from '../../services/files/local-files';
import { noticePanel, writeTerminalOutput } from '../../ui';
import { loadLocalRuntime } from '../arca-runtime';
import { confirmChange } from '../confirm-below';
import { getGlobalOptions } from '../global-options';
import { isInteractiveTerminal } from '../interactive-terminal';
import { type DeliveryInterruption, guardDelivery } from '../interruption';
import { emailDeliveryPorts, emailIsReady } from '../voucher-email';
import { warnLocalLookup, withLocalLookupNotices } from '../voucher-query';

import { attachEmails, defaultPdfStepDependencies, openDraft } from './billing.command.pdf';
import type { IssuedPdfOptions } from './issued-pdf.options';
import {
  generateIssuedPdf,
  issuedEmailable,
  type IssuedPdf,
  issuedPdfNotices,
  issuedPdfPanels,
  writeIssuedPdf,
} from './issued-pdf.shared';

export interface EmailSendOptions extends IssuedPdfOptions {
  readonly asunto?: string;
  readonly borrador?: boolean;
  readonly email?: readonly string[];
}

const DECLINED =
  'No se mandó el email. El PDF quedó guardado. Para completarlo, repetí el comando con las opciones que dicen los avisos, como `--receptor-nombre` o `--descripcion`.';

/**
 * Manda ese PDF como al emitir. Lanza si no salió o no se sabe, con los avisos del PDF que no se mostraron
 * (`unseenNotices`); si salió a algunos, el `error` dice a cuáles no.
 */
async function sendIssuedPdf(
  issued: IssuedPdf,
  request: VoucherEmailInput,
  account: EmailAccount,
  {
    interruption,
    unseenNotices,
  }: { readonly interruption: DeliveryInterruption; readonly unseenNotices: readonly string[] },
): Promise<EmailOutcome> {
  const { config } = issued;
  const [delivered] = await attachEmails([issuedEmailable(issued, request)], config, {
    ...defaultPdfStepDependencies,
    email: () => ({ ...emailDeliveryPorts(config), loadAccount: () => account }),
    interruption,
  });
  const email = delivered?.email;

  if (email?.sent) {
    return email;
  }

  if (!email?.error) {
    throw new Error('El envío del email terminó sin resultado.');
  }

  const { code, message, suggestion } = email.error;

  throw new AppError(message, { code, suggestion: [suggestion, ...unseenNotices].join('\n') });
}

/** El PDF y, con él, el borrador: no hace falta preguntar antes, porque se revisa antes de enviarlo. */
async function draftIssuedPdf(issued: IssuedPdf, request: VoucherEmailInput, ready: boolean): Promise<void> {
  const { config, detail, local } = issued;

  writeTerminalOutput(issuedPdfPanels(issued));
  await guardDelivery(async (interruption) => {
    await openDraft(issuedEmailable(issued, request), config, { ...defaultPdfStepDependencies, interruption });
  }).catch((error: unknown) => {
    throw withLocalLookupNotices(error, local, detail);
  });

  if (!ready) {
    const status = buildEmailStatus(config, nodeLocalFiles);
    const gap = status.state === 'incompleto' ? `${describeEmailGap(status)} ` : '';

    writeTerminalOutput(
      noticePanel(`${gap}Para que ARCLI lo mande solo, configurá el email con \`arcli email configurar\`.`, 'muted'),
    );
  }

  await warnLocalLookup(local, detail);
}

export async function sendIssuedVoucher(
  shortcut: string,
  number: string,
  options: EmailSendOptions,
  self: Command,
): Promise<void> {
  const { config, outputJson } = loadLocalRuntime(getGlobalOptions(self));
  const request = resolveVoucherEmail({ asunto: options.asunto, email: options.email ?? '' });
  // El borrador lo envía una persona: sin terminal o con `--json` no hay quién.
  const attended = !outputJson && isInteractiveTerminal();

  if (options.borrador && !attended) {
    throw new InputValidationError(
      '`--borrador` abre el email para que lo envíes vos: necesita una terminal y no va con `--json`.',
    );
  }

  const ready = emailIsReady(config);
  const account = options.borrador || (attended && !ready) ? undefined : emailDeliveryPorts(config).loadAccount();
  const issued = await generateIssuedPdf(shortcut, number, options, self);

  if (!account) {
    return draftIssuedPdf(issued, request, ready);
  }
  const { detail, local } = issued;
  const notices = issuedPdfNotices(issued);
  const asks = notices.length > 0 && !local.outputJson && isInteractiveTerminal();

  // Lo mandado no vuelve: si al PDF le falta algo, se mira antes.
  if (
    asks &&
    !(await confirmChange(
      issuedPdfPanels(issued),
      '¿Mandamos el email igual?',
      'Sí, mandarlo',
      'No, no mandarlo',
      DECLINED,
    ))
  ) {
    return warnLocalLookup(local, detail);
  }

  await guardDelivery(async (interruption) => {
    const email = await sendIssuedPdf(issued, request, account, {
      interruption,
      unseenNotices: asks ? [] : notices,
    }).catch((error: unknown) => {
      throw withLocalLookupNotices(error, local, detail);
    });

    await writeIssuedPdf(issued, { email, pdfShown: asks });
  });
}
