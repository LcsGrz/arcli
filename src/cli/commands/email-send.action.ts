import type { Command } from 'commander';

import { AppError } from '../../lib/errors/app-error';
import type { EmailAccount, EmailOutcome } from '../../modules/email/email.types';
import { resolveVoucherEmail, unsentEmail, type VoucherEmailInput } from '../../modules/email/email-request';
import { loadLocalRuntime } from '../arca-runtime';
import { getGlobalOptions } from '../global-options';
import { type DeliveryInterruption, guardDelivery } from '../interruption';
import { emailDeliveryPorts } from '../voucher-email';
import { withLocalLookupNotices } from '../voucher-query';

import { attachEmails, defaultPdfStepDependencies } from './billing.command.pdf';
import type { IssuedPdfOptions } from './issued-pdf.options';
import { generateIssuedPdf, type IssuedPdf, writeIssuedPdf } from './issued-pdf.shared';

export interface EmailSendOptions extends IssuedPdfOptions {
  readonly asunto?: string;
  readonly email?: readonly string[];
}

/** Manda ese PDF como al emitir. Lanza si no salió o no se sabe; si salió a algunos, el `error` dice a cuáles no. */
async function sendIssuedPdf(
  { config, pdf, voucher }: IssuedPdf,
  request: VoucherEmailInput,
  account: EmailAccount,
  interruption: DeliveryInterruption,
): Promise<EmailOutcome> {
  const [delivered] = await attachEmails(
    [
      {
        advice: () => `El PDF quedó guardado en ${pdf.path}.`,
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

  throw new AppError(message, { code, suggestion });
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

  await guardDelivery(async (interruption) => {
    const email = await sendIssuedPdf(issued, request, account, interruption).catch((error: unknown) => {
      throw withLocalLookupNotices(error, issued.local, issued.detail);
    });

    await writeIssuedPdf(issued, email);
  });
}
