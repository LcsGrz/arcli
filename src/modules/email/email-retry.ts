import { portableShellArgument } from '../../lib/shell/shell-argument';
import { issuedVoucherCommand, type IssuedVoucherRef } from '../pdf/issued-command';

import type { EmailFailureAdvice } from './email-delivery';
import { voucherEmailFlags } from './email-request';

const ALREADY_ISSUED = 'El comprobante ya está emitido: no lo emitas de nuevo.';
/** Lo que rompería el comando adentro de un texto: otro backtick o un salto de línea. */
const NOT_INLINE = /[`\r\n]/;

/**
 * Lo que hay que saber si no sale el email de un comprobante recién emitido: que no se repite, y con qué comando se
 * manda. Si algo no se puede escribir igual en todas las shells, va el comando sin los datos.
 */
export function emailRetryAdvice(issued: IssuedVoucherRef, emailSubject: string | undefined): EmailFailureAdvice {
  return ({ pdfPath, to }) => {
    const flags = voucherEmailFlags({ email: to, emailSubject }).map((flag) =>
      NOT_INLINE.test(flag) ? undefined : portableShellArgument(flag),
    );
    const isSimple = to.length > 0 && flags.every((flag) => flag !== undefined);
    const command = (isSimple && issuedVoucherCommand('email enviar', issued, flags)) || 'arcli email enviar';

    return [
      ALREADY_ISSUED,
      pdfPath === undefined
        ? `Para mandarlo después, con su PDF: \`${command}\`.`
        : `El PDF quedó guardado: podés mandarlo vos desde tu correo, o con \`${command}\`.`,
    ].join('\n');
  };
}
