import { InputValidationError } from '../../lib/errors/app-error';
import { parseCuit } from '../../lib/identity/cuit';
import { fromQr, parseReceiverDni, parseVoucher, type VoucherCheckInput } from '../voucher-check/voucher-check';
import {
  parseVoucherCheckCae,
  parseVoucherCheckDate,
  parseVoucherCheckTotal,
  parseVoucherCheckTypeCode,
  type VoucherCheckReceiverDocument,
  type VoucherCheckReceiverOption,
} from '../voucher-check/voucher-check-questions';

import { validateDate } from './validators';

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
  /** Solo los dígitos, como en los otros documentos del asistente. */
  readonly receiverNumber?: number;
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

/** El QR, con el texto de la pregunta: sin flags y, si le falta el receptor, con qué hacer. */
export const validateVoucherCheckQr = asValidator((raw) => fromQr(raw, 'question'));
export const validateVoucherCheckTypeCode = asValidator(parseVoucherCheckTypeCode);
export const validateVoucherCheckNumber = asValidator(parseVoucher);
export const validateVoucherCheckTotal = asValidator(parseVoucherCheckTotal);
export const validateVoucherCheckCae = asValidator(parseVoucherCheckCae);
const validateVoucherCheckDni = asValidator(parseReceiverDni);

/** La fecha: primero el formato, con el texto de las otras fechas del asistente, y después desde cuándo constata ARCA. */
export function validateVoucherCheckDate(value: string, now: Date): string | true {
  const format = validateDate(value, now);

  return format === true ? asValidator((raw) => parseVoucherCheckDate(raw, now))(value) : format;
}

/**
 * Lo que constatar suma a la validación de la pregunta del documento (`askDocumentNumber`, que ya valida CUIT, CUIL y
 * DNI): el DNI con el texto de los flags. Va primero, así el error es el mismo que el del comando.
 */
export function withVoucherCheckReceiverRules(
  document: VoucherCheckReceiverDocument,
): (validate: (value: string) => string | true) => (value: string) => string | true {
  return (validate) => (value) => {
    const own = document === 'dni' ? validateVoucherCheckDni(value) : true;

    return own === true ? validate(value) : own;
  };
}

/** Si el comprobante solo se constata con el CUIT del receptor (A, A con leyenda y FCE): no hay nada que elegir. */
export function isCuitOnlyReceiver(options: readonly VoucherCheckReceiverOption[]): boolean {
  return options.every((option) => (option.document === 'cuit') === (option.unavailable === undefined));
}

/** El atajo o el código con que se constata: lo que va como `[tipo]` en el comando. */
export function voucherCheckKind(answers: VoucherCheckAnswers): string | undefined {
  return answers.kind === OTHER_VOUCHER_TYPE ? answers.typeCode : answers.kind;
}

/** El CUIT del emisor escrito con guiones, como lo da su flag: solo los dígitos. */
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
  const number = receiverNumber === undefined ? undefined : String(receiverNumber);

  return {
    amount: answers.amount,
    cae: answers.cae,
    cuil: receiverDocument === 'cuil' ? number : undefined,
    cuit: receiverDocument === 'cuit' ? number : undefined,
    date: answers.date,
    dni: receiverDocument === 'dni' ? number : undefined,
    issuer: taxId(answers.issuer),
    kind: voucherCheckKind(answers),
    voucher: answers.voucher,
  };
}
