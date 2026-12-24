import { portableShellArgument } from '../../lib/shell/shell-argument';
import { issuedVoucherCommand, type IssuedVoucherRef } from '../pdf/issued-command';

import type { EmailFailureAdvice } from './email-delivery';
import { voucherEmailFlags } from './email-request';

const ALREADY_ISSUED = 'El comprobante ya está emitido: no lo emitas de nuevo.';
/** Lo que rompería el comando adentro de un texto: otro backtick o un salto de línea. */
const NOT_INLINE = /[`\r\n]/;
/** Entre comillas dobles la leen igual todas las shells; `cmd` no saca las simples. */
const COMMON_ADDRESS = /^[\w.+@-]+$/;

/**
 * Lo que hay que saber si no sale el email de un comprobante recién emitido: que no se repite, y con qué comando se
 * manda. Si algo no se puede escribir igual en todas las shells, solo se nombra el comando.
 */
export function emailRetryAdvice(issued: IssuedVoucherRef, emailSubject: string | undefined): EmailFailureAdvice {
  const subject = voucherEmailFlags({ emailSubject }).map((flag) =>
    NOT_INLINE.test(flag) ? undefined : portableShellArgument(flag),
  );

  return ({ pdfPath, to }) => {
    const isSimple =
      to.length > 0 &&
      to.every((address) => COMMON_ADDRESS.test(address)) &&
      subject.every((flag) => flag !== undefined);
    const command = isSimple
      ? issuedVoucherCommand('email enviar', issued, ['--email', `"${to.join(',')}"`, ...subject])
      : undefined;

    return {
      command,
      text: [
        ALREADY_ISSUED,
        ...(pdfPath === undefined ? [] : ['El PDF quedó guardado: podés mandarlo vos desde tu correo.']),
        ...(command ? [] : ['También se puede con `arcli email enviar`.']),
      ].join('\n'),
    };
  };
}
