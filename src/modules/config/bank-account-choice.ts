import { isSameCbu } from '../../lib/identity/cbu';

import { type BankAccount, type BankAccounts, findBankAccount } from './bank-accounts';

/** Lo que se eligió en una FCE del asistente: una cuenta guardada por nombre, o un CBU escrito con su alias. */
export interface BankAccountChoice {
  readonly alias?: string;
  readonly cbu?: string;
  readonly nombre?: string;
}

/** La cuenta que va en el comprobante según lo elegido. */
export interface ChosenBankAccount {
  /** La cuenta guardada que va. Un CBU escrito que no está guardado (o con otro alias) no tiene. */
  readonly account?: BankAccount;
  readonly alias?: string;
  readonly cbu?: string;
  /** Es la predeterminada: sin elegir nada, iría igual. */
  readonly isDefault: boolean;
}

/**
 * La cuenta de una FCE como la elige el asistente, con las mismas reglas que `--cuenta` y `--cbu`: por nombre, la
 * guardada; un CBU escrito que ya está guardado es esa cuenta, con su alias, salvo que se escriba otro alias (como
 * `--cbu` con `--alias`); sin elegir, la predeterminada.
 */
export function resolveBankAccountChoice(
  { accounts, predeterminada }: BankAccounts,
  choice: BankAccountChoice,
): ChosenBankAccount {
  const byName = choice.nombre === undefined ? undefined : findBankAccount(accounts, choice.nombre);
  const byCbu = choice.cbu === undefined ? undefined : findBankAccount(accounts, choice.cbu);
  const typedSaved = byCbu && (choice.alias === undefined || choice.alias === byCbu.alias) ? byCbu : undefined;
  const account = byName ?? typedSaved ?? (choice.cbu === undefined ? predeterminada : undefined);

  if (!account) {
    return { alias: choice.alias, cbu: choice.cbu, isDefault: false };
  }

  return {
    account,
    alias: account.alias,
    cbu: account.cbu,
    isDefault: predeterminada !== undefined && isSameCbu(predeterminada.cbu, account.cbu),
  };
}
