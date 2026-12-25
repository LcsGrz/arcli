import { InputValidationError } from '../../lib/errors/app-error';
import type { VoucherKindDefinition } from '../catalog/voucher-kind.types';
import { isFceInvoice } from '../catalog/voucher-kind-map';
import { formatVoucherSubject } from '../catalog/voucher-names';
import { type BankAccount, describeBankAccounts } from '../config/bank-accounts';

import type { HabitualAccountLayer } from './billing.saved-client';
import type { BillingCommandInput } from './billing.schemas';
import type { VoucherRequestOptional } from './voucher-request';

/** Codigos de "Adicionales por R.G." que usa FCE (FEParamGetTiposOpcional). */
export const FCE_OPTIONAL_IDS = {
  cancellation: '22',
  cbu: '2101',
  cbuAlias: '2102',
  transferMode: '27',
} as const;

/** Las modalidades de transferencia (Opcional 27: `SCA` o `ADC`), con el nombre que les da ARCA. */
export const FCE_TRANSFER_MODE_NAMES = {
  adc: 'Agente de depósito colectivo',
  sca: 'Sistema de circulación abierta',
} as const;

const DEFAULT_FCE_TRANSFER_MODE = 'sca';

/**
 * Una factura FCE sin CBU (10168). Con cuentas guardadas y ninguna predeterminada, lleva a elegir una por nombre: con
 * un CBU, `establecer cuenta` le borraría el alias.
 */
export function missingFceCbuError(subject: string, savedAccounts: readonly BankAccount[] = []): InputValidationError {
  return savedAccounts.length === 0
    ? new InputValidationError(
        `${subject} requiere el CBU del emisor. Usá \`--cbu\` o configuralo con \`arcli config establecer cuenta <CBU> [ALIAS]\`.`,
      )
    : new InputValidationError(
        `${subject} requiere el CBU del emisor, y ninguna de las cuentas guardadas es la predeterminada.`,
        undefined,
        `Elegí una con \`--cuenta <nombre>\`, o la predeterminada con \`arcli config establecer cuenta <nombre>\`. Las guardadas: ${describeBankAccounts(savedAccounts)}.`,
      );
}

/**
 * La cuenta habitual de un cliente guardado (`clientes editar --cuenta`) que ya no está en la config: es donde se le
 * cobra, así que no cae en silencio a la predeterminada. Sin cuentas guardadas, este error y no el de la FCE sin CBU.
 * Regla propia de ARCLI.
 */
export function missingHabitualBankAccountError(
  { clientCommand, clientRef, cuenta }: HabitualAccountLayer,
  savedAccounts: readonly BankAccount[],
): InputValidationError {
  const edit = `\`arcli clientes editar ${clientCommand} --cuenta <nombre>\``;

  return new InputValidationError(
    `La cuenta bancaria habitual del cliente "${clientRef}" (${cuenta.trim()}) ya no está guardada.`,
    { campo: 'cliente' },
    savedAccounts.length === 0
      ? `No hay cuentas guardadas: agregá una con \`arcli config agregar cuenta <CBU> [ALIAS]\` y elegila con \`--cuenta <nombre>\` o con ${edit}, o facturá con \`--cbu\`.`
      : `Elegí otra para esta factura con \`--cuenta <nombre>\`, o cambiásela con ${edit}. Las guardadas: ${describeBankAccounts(savedAccounts)}.`,
  );
}

type FceInput = Pick<BillingCommandInput, 'bankAccount' | 'cancellation' | 'cbu' | 'cbuAlias' | 'transferMode'>;

function listInvoiceOnlyFlags(input: FceInput): string[] {
  return [
    input.cbu ? '--cbu' : undefined,
    // La cuenta guardada (`--cuenta` o la clave `cuenta`) es un CBU y su alias: no va donde no van ellos (10169, 10172).
    input.bankAccount === undefined ? undefined : '--cuenta',
    input.cbuAlias ? '--alias' : undefined,
    input.transferMode ? '--transferencia' : undefined,
  ].filter((flag): flag is string => Boolean(flag));
}

/**
 * Arma `Opcionales` segun el tipo de comprobante (codigos de WSFEv1 v4.8; 10165, 10166 y 10215 son los formatos):
 * - factura FCE: CBU obligatorio (10168), alias opcional y modalidad de transferencia obligatoria (10216)
 * - NC/ND FCE: solo el codigo de anulacion, obligatorio (10173); sin CBU, alias ni transferencia (10172)
 * - resto: ningun opcional de FCE (10169)
 */
export function resolveElectronicCreditOptionals(
  input: FceInput,
  voucherKind: VoucherKindDefinition,
): VoucherRequestOptional[] | undefined {
  const invoiceOnlyFlags = listInvoiceOnlyFlags(input);
  const subject = formatVoucherSubject(voucherKind);

  if (!voucherKind.isElectronicCredit) {
    const flags = input.cancellation ? [...invoiceOnlyFlags, '--anulacion'] : invoiceOnlyFlags;

    if (flags.length > 0) {
      throw new InputValidationError(
        `${flags.map((flag) => `\`${flag}\``).join(', ')} solo aplica a comprobantes de crédito electrónica (FCE).`,
      );
    }

    return undefined;
  }

  if (!isFceInvoice(voucherKind)) {
    if (invoiceOnlyFlags.length > 0) {
      throw new InputValidationError(
        `${subject} no lleva ${invoiceOnlyFlags.map((flag) => `\`${flag}\``).join(', ')}: solo van en la factura FCE.`,
      );
    }

    return [{ Id: FCE_OPTIONAL_IDS.cancellation, Valor: input.cancellation ? 'S' : 'N' }];
  }

  if (input.cancellation) {
    throw new InputValidationError(`${subject} no usa \`--anulacion\`: solo aplica a notas de crédito o débito FCE.`);
  }

  if (!input.cbu) {
    throw missingFceCbuError(subject);
  }

  const optionals: VoucherRequestOptional[] = [{ Id: FCE_OPTIONAL_IDS.cbu, Valor: input.cbu }];

  if (input.cbuAlias) {
    optionals.push({ Id: FCE_OPTIONAL_IDS.cbuAlias, Valor: input.cbuAlias });
  }

  optionals.push({
    Id: FCE_OPTIONAL_IDS.transferMode,
    Valor: (input.transferMode ?? DEFAULT_FCE_TRANSFER_MODE).toUpperCase(),
  });

  return optionals;
}
