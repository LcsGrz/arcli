import { isSameCbu } from '../../lib/identity/cbu';

import { type BankAccount, type BankAccounts, findBankAccount, looksLikeCbu } from './bank-accounts';

/**
 * Lo que se eligió en una FCE (flags, `--cargar` o el asistente): una cuenta guardada por nombre o CBU, o un CBU escrito,
 * y el alias escrito.
 */
export interface BankAccountChoice {
  readonly alias?: string;
  readonly cbu?: string;
  /**
   * La cuenta habitual del cliente guardado (su nombre): va si no se eligió una cuenta ni se escribió un CBU, en lugar
   * de la predeterminada. Si ya no está guardada, `missingHabitual`.
   */
  readonly habitual?: string;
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
  /** Va la habitual del cliente (`choice.habitual`, guardada). */
  readonly isHabitual?: boolean;
  /**
   * La habitual del cliente que ya no está guardada: la cuenta es la predeterminada (o ninguna), y cada superficie
   * decide qué hacer (el comando corta, el asistente avisa).
   */
  readonly missingHabitual?: string;
}

/**
 * La cuenta de una FCE, una sola regla para `--cuenta`, `--cbu`, `--alias`, `--cargar` y el asistente: por nombre (o
 * CBU, en `nombre`), la guardada; un CBU escrito que ya está guardado es esa cuenta, con su alias, salvo que se escriba
 * otro alias (como `--cbu` con `--alias`); sin elegir, la habitual del cliente guardado si está guardada y, si no, la
 * predeterminada. El alias escrito gana siempre, clave por
 * clave (`--alias` con la cuenta del archivo).
 */
export function resolveBankAccountChoice(
  { accounts, predeterminada }: BankAccounts,
  choice: BankAccountChoice,
): ChosenBankAccount {
  const byName = choice.nombre === undefined ? undefined : findBankAccount(accounts, choice.nombre);
  // Solo por CBU: `--cbu nacion` no es la cuenta nacion, es un CBU inválido (lo dice la validación del CBU).
  const typedCbu = choice.cbu;
  const byCbu =
    typedCbu === undefined || !looksLikeCbu(typedCbu)
      ? undefined
      : accounts.find((saved) => isSameCbu(saved.cbu, typedCbu));
  const typedSaved = byCbu && (choice.alias === undefined || choice.alias === byCbu.alias) ? byCbu : undefined;
  // La habitual del cliente, solo sin cuenta elegida ni CBU escrito (`--alias` solo le cambia el alias).
  const habitualRef = choice.nombre === undefined && choice.cbu === undefined ? choice.habitual : undefined;
  const habitual = habitualRef === undefined ? undefined : findBankAccount(accounts, habitualRef);
  const missing = habitualRef !== undefined && !habitual ? { missingHabitual: habitualRef } : {};
  const account = byName ?? typedSaved ?? habitual ?? (choice.cbu === undefined ? predeterminada : undefined);

  if (!account) {
    return { alias: choice.alias, cbu: choice.cbu, isDefault: false, ...missing };
  }

  return {
    account,
    alias: choice.alias ?? account.alias,
    cbu: account.cbu,
    isDefault: predeterminada !== undefined && isSameCbu(predeterminada.cbu, account.cbu),
    ...(habitual && account === habitual ? { isHabitual: true } : {}),
    ...missing,
  };
}
