import type { ArcliConfig } from '../modules/config/config.schemas';
import { buildEmailStatus, describeEmailGap, loadEmailAccount } from '../modules/email/email-account';
import type { EmailDeliveryPorts } from '../modules/email/email-delivery';
import { type VoucherEmailInput, voucherEmailWarnings } from '../modules/email/email-request';
import { smtpSender } from '../services/email/smtp-sender';
import { nodeLocalFiles } from '../services/files/local-files';

/** Si se puede mandar con la cuenta de esa config, sin conectarse. */
export const emailIsReady = (config: Pick<ArcliConfig, 'email'>): boolean =>
  buildEmailStatus(config, nodeLocalFiles).ready;

/** Con qué se mandan los comprobantes: la cuenta de la config de la corrida, por SMTP. */
export const emailDeliveryPorts = (config: Pick<ArcliConfig, 'email'>): EmailDeliveryPorts => ({
  loadAccount: () => loadEmailAccount(config, nodeLocalFiles),
  readBytes: (path) => nodeLocalFiles.readBytes(path),
  sender: smtpSender,
});

/** Los avisos del email de cada entrada, antes de emitir. La config se mira una vez, y solo si alguna lo pide. */
export function voucherEmailWarner(
  config: Pick<ArcliConfig, 'email'>,
): (input: VoucherEmailInput, emits: boolean) => string[] {
  let checked: { readonly gap: string | undefined } | undefined;
  const gap = () => (checked ??= { gap: describeEmailGap(buildEmailStatus(config, nodeLocalFiles)) }).gap;

  return (input, emits) => voucherEmailWarnings(input, { emits, gap });
}
