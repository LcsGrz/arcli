import {
  type BankAccount,
  type BankAccounts,
  findBankAccount,
  isAutomaticBankAccountName,
  listBankAccounts,
  requireBankAccount,
  type SavedBankAccounts,
} from './bank-accounts';
import type { ArcliConfig } from './config.schemas';

/**
 * `pdfCuenta`: la cuenta bancaria guardada que sale en el PDF para que el cliente sepa a dónde transferir. Regla propia
 * de ARCLI: ARCA no recibe este dato. Se guarda cuál es, no su CBU ni su alias: se buscan al hacer cada PDF, así nunca
 * sale uno viejo.
 */

/** Sin cuenta en el PDF: lo mismo que no tener la clave. */
export const PDF_ACCOUNT_NONE = 'no';
/** La predeterminada de ese momento, sea cual sea. */
export const PDF_ACCOUNT_DEFAULT = 'predeterminada';

const isReserved = (value: string): boolean => value === PDF_ACCOUNT_NONE || value === PDF_ACCOUNT_DEFAULT;

/**
 * Cómo se guarda una cuenta: por su nombre, como la habitual de un cliente. Una que se llama `no` o `predeterminada` va
 * por su CBU, para no confundirse con las opciones.
 */
export function pdfAccountRef({ cbu, nombre }: BankAccount): string {
  return isReserved(nombre) ? cbu : nombre;
}

/** Lo que se guarda de lo escrito: `no`, `predeterminada`, o la cuenta guardada con ese nombre, CBU o alias. */
export function parsePdfAccount({ accounts }: BankAccounts, raw: string): string {
  const option = raw.trim().toLowerCase();

  if (isReserved(option)) {
    return option;
  }

  const byAlias = accounts.find((account) => account.alias?.toLowerCase() === option);

  return pdfAccountRef(findBankAccount(accounts, raw) ?? byAlias ?? requireBankAccount(accounts, raw));
}

/** La cuenta que va en el PDF, o la elegida que ya no está guardada (`predeterminada`, si no hay una). */
export type PdfAccount =
  | { readonly account: BankAccount; readonly missing?: undefined }
  | { readonly account?: undefined; readonly missing: string };

/** La cuenta elegida, con los datos de ahora; `undefined` si el PDF va sin cuenta. */
export function resolvePdfAccount(config: Pick<ArcliConfig, 'pdfCuenta'> & SavedBankAccounts): PdfAccount | undefined {
  const { pdfCuenta: chosen = PDF_ACCOUNT_NONE } = config;

  if (chosen === PDF_ACCOUNT_NONE) {
    return undefined;
  }

  const { accounts, predeterminada } = listBankAccounts(config);
  const account = chosen === PDF_ACCOUNT_DEFAULT ? predeterminada : findBankAccount(accounts, chosen);

  return account ? { account } : { missing: chosen };
}

/** El nombre que le puso la persona; el automático (`cuenta-5678`) no le dice nada al cliente. */
export function givenAccountName(account: BankAccount): string | undefined {
  return isAutomaticBankAccountName(account) ? undefined : account.nombre;
}

/** Por qué no hay una cuenta para el PDF. */
export function describeMissingPdfAccount(missing: string): string {
  return missing === PDF_ACCOUNT_DEFAULT
    ? 'No hay una cuenta bancaria predeterminada'
    : `La cuenta ${missing} ya no está guardada`;
}

/** Qué hacer si la cuenta elegida no está. */
export const CHOOSE_PDF_ACCOUNT = 'Elegí otra con `arcli config establecer pdfCuenta <nombre|CBU>`.';

/**
 * Los A de quien emite con pago en CBU informada dicen `PAGO EN CBU INFORMADA` (RG 5762/2025, art. 21): el cliente
 * tiene que pagar en esa cuenta. ARCLI no sabe cuál es, así que avisa que la del PDF tiene que ser la misma.
 */
export function informedCbuWarning(facturaA: unknown, pdfCuenta: unknown): string | undefined {
  return facturaA === 'cbu-informada' && typeof pdfCuenta === 'string' && pdfCuenta !== PDF_ACCOUNT_NONE
    ? 'Tus comprobantes A dicen "PAGO EN CBU INFORMADA": la cuenta del PDF (`pdfCuenta`) tiene que ser la que le informaste a ARCA.'
    : undefined;
}
