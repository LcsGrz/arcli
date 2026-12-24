import type { Command } from 'commander';

import { AppError } from '../../lib/errors/app-error';
import type { EmailAccount, EmailOutcome } from '../../modules/email/email.types';
import { resolveVoucherEmail, unsentEmail, type VoucherEmailInput } from '../../modules/email/email-request';
import { loadLocalRuntime } from '../arca-runtime';
import { confirmChange } from '../confirm-below';
import { getGlobalOptions } from '../global-options';
import { isInteractiveTerminal } from '../interactive-terminal';
import { type DeliveryInterruption, guardDelivery } from '../interruption';
import { emailDeliveryPorts } from '../voucher-email';
import { warnLocalLookup, withLocalLookupNotices } from '../voucher-query';

import { attachEmails, defaultPdfStepDependencies } from './billing.command.pdf';
import type { IssuedPdfOptions } from './issued-pdf.options';
import {
  generateIssuedPdf,
  type IssuedPdf,
  issuedPdfNotices,
  issuedPdfPanels,
  writeIssuedPdf,
} from './issued-pdf.shared';

export interface EmailSendOptions extends IssuedPdfOptions {
  readonly asunto?: string;
  readonly email?: readonly string[];
}

const DECLINED =
  'No se mandó el email. El PDF quedó guardado. Para completarlo, repetí el comando con las opciones que dicen los avisos, como `--receptor-nombre` o `--descripcion`.';

/**
 * Manda ese PDF como al emitir. Lanza si no salió o no se sabe, con los avisos del PDF que no se mostraron
 * (`unseenNotices`); si salió a algunos, el `error` dice a cuáles no.
 */
async function sendIssuedPdf(
  { config, pdf, voucher }: IssuedPdf,
  request: VoucherEmailInput,
  account: EmailAccount,
  {
    interruption,
    unseenNotices,
  }: { readonly interruption: DeliveryInterruption; readonly unseenNotices: readonly string[] },
): Promise<EmailOutcome> {
  const [delivered] = await attachEmails(
    [
      {
        advice: () => ({ text: `El PDF quedó guardado en ${pdf.path}.` }),
        result: { ...voucher.result, ...unsentEmail(request), pdf },
        subject: request.emailSubject,
        voucher: () => voucher,
      },
    ],
    config,
    {
      ...defaultPdfStepDependencies,
      email: () => ({ ...emailDeliveryPorts(config), loadAccount: () => account }),
      interruption,
    },
  );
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

export async function sendIssuedVoucher(
  shortcut: string,
  number: string,
  options: EmailSendOptions,
  self: Command,
): Promise<void> {
  const { config } = loadLocalRuntime(getGlobalOptions(self));
  const request = resolveVoucherEmail({ asunto: options.asunto, email: options.email ?? '' });
  const account = emailDeliveryPorts(config).loadAccount();
  const issued = await generateIssuedPdf(shortcut, number, options, self);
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
