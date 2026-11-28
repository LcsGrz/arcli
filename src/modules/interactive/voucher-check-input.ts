import { InputValidationError } from '../../lib/errors/app-error';
import { parseCuit } from '../../lib/identity/cuit';
import type { VoucherCheckInput } from '../voucher-check/voucher-check';
import {
  parseVoucherCheckCae,
  parseVoucherCheckDate,
  parseVoucherCheckDni,
  parseVoucherCheckNumber,
  parseVoucherCheckQr,
  parseVoucherCheckTotal,
  parseVoucherCheckTypeCode,
  type VoucherCheckReceiverDocument,
} from '../voucher-check/voucher-check-questions';

import { validateCuil, validateCuit, validateDate } from './validators';

/*
 * "Constatar un comprobante recibido" en Consultas (SDK-10, PR 2): las respuestas del asistente como la entrada de
 * `arcli constatar`, y un validador por pregunta con los textos del módulo. Las reglas son las de `voucher-check/`.
 */

/** Lo que responde quien constata. Los textos van como se escribieron; la fecha, ya completa (dd/mm/aaaa). */
export interface VoucherCheckAnswers {
  readonly source?: 'datos' | 'qr';
  readonly qr?: string;
  readonly issuer?: string;
  /** El atajo elegido en la lista, o `otro` para escribir el código. */
  readonly kind?: string;
  /** Con `kind` en `otro`: el código de ARCA, ya validado. */
  readonly typeCode?: string;
  readonly voucher?: string;
  readonly date?: string;
  readonly amount?: number;
  readonly cae?: string;
  /** `ninguno` es sin receptor. */
  readonly receiverDocument?: 'ninguno' | VoucherCheckReceiverDocument;
  readonly receiverNumber?: string;
}

/** El valor de la lista de tipos que pide el código de ARCA. */
export const OTHER_VOUCHER_TYPE = 'otro';

/** Un dato que el módulo lee tirando un error de entrada, como validador de pregunta: el texto del error, o `true`. */
function asValidator(read: (value: string) => unknown): (value: string) => string | true {
  return (value) => {
    try {
      read(value);

      return true;
    } catch (error) {
      if (error instanceof InputValidationError) {
        return error.message;
      }

      throw error;
    }
  };
}

export const validateVoucherCheckQr = asValidator(parseVoucherCheckQr);
export const validateVoucherCheckTypeCode = asValidator(parseVoucherCheckTypeCode);
export const validateVoucherCheckNumber = asValidator(parseVoucherCheckNumber);
export const validateVoucherCheckTotal = asValidator(parseVoucherCheckTotal);
export const validateVoucherCheckCae = asValidator(parseVoucherCheckCae);
const validateVoucherCheckDni = asValidator(parseVoucherCheckDni);

/** La fecha: primero el formato, con el texto de las otras fechas del asistente, y después desde cuándo constata ARCA. */
export function validateVoucherCheckDate(value: string, now: Date): string | true {
  const format = validateDate(value, now);

  return format === true ? asValidator((raw) => parseVoucherCheckDate(raw, now))(value) : format;
}

/** El número del documento del receptor, según cuál es. */
export function validateVoucherCheckReceiver(document: VoucherCheckReceiverDocument): (value: string) => string | true {
  if (document === 'dni') return validateVoucherCheckDni;

  return document === 'cuil' ? validateCuil : validateCuit;
}

/** El atajo o el código con que se constata: lo que va como `[tipo]` en el comando. */
export function voucherCheckKind(answers: VoucherCheckAnswers): string | undefined {
  return answers.kind === OTHER_VOUCHER_TYPE ? answers.typeCode : answers.kind;
}

/** Un CUIT o CUIL escrito con guiones, como lo da su flag: solo los dígitos. */
function taxId(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }

  const parsed = parseCuit(value);

  return parsed.ok ? parsed.value : value;
}

/** Las respuestas como los flags de `arcli constatar`: el mismo pedido sale de `resolveVoucherCheckRequest`. */
export function voucherCheckInputFromAnswers(answers: VoucherCheckAnswers): VoucherCheckInput {
  if (answers.source === 'qr') {
    return { qr: answers.qr };
  }

  const { receiverDocument, receiverNumber } = answers;

  return {
    amount: answers.amount,
    cae: answers.cae,
    cuil: receiverDocument === 'cuil' ? taxId(receiverNumber) : undefined,
    cuit: receiverDocument === 'cuit' ? taxId(receiverNumber) : undefined,
    date: answers.date,
    dni: receiverDocument === 'dni' ? receiverNumber : undefined,
    issuer: taxId(answers.issuer),
    kind: voucherCheckKind(answers),
    voucher: answers.voucher,
  };
}
