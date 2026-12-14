import { ZodError } from 'zod';

import { isSameCbu, parseCbu } from '../../lib/identity/cbu';
import { parseCbuAlias } from '../../lib/identity/cbu-alias';
import { deleteAtPath, setAtPath } from '../../lib/json/object-path';

import {
  type BankAccount,
  type BankAccountsChange,
  listBankAccounts,
  type SavedBankAccounts,
  saveDefaultCbuAlias,
  storedBankAccounts,
} from './bank-accounts';
import { bankAccountListSchema } from './config.schemas';
import type { CanonicalConfigKey } from './config-key-table';
import { invalidSavedConfigError } from './config-problems';
import type { StoredConfig } from './config-store';
import { withUnknownAccountKeys } from './config-unknown-keys';

/**
 * Las cuentas bancarias en el `config.json`, sin validar el resto: `ConfigService` las lee y las escribe así en cada
 * cambio de cuentas. Las reglas están en `bank-accounts.ts`.
 */

/**
 * Un cambio ya validado, para aplicarlo sobre lo que se relee al escribir. `saved` es lo releído con los defaults: lo
 * que depende de lo guardado (el alias del CBU) se decide ahí y no al planear, por si otro proceso escribió en el medio.
 */
export interface PlannedChange {
  readonly apply: (draft: StoredConfig, saved: StoredConfig) => void;
  readonly keys: readonly CanonicalConfigKey[];
  /** Las cuentas que el cambio saca de la lista: para avisar a qué clientes les quedó una cuenta habitual que no está. */
  readonly removedBankAccounts?: (saved: StoredConfig) => readonly BankAccount[];
  readonly warnings?: (saved: StoredConfig) => readonly string[];
}

/** Lo que un cambio guardado dice además de la config, solo si hay. */
export interface PlannedChangeNotes {
  /**
   * Las cuentas bancarias que sacó de la lista (`eliminar cuenta|cbu`): quien llama avisa a qué clientes les quedó como
   * cuenta habitual (`removedHabitualAccountWarnings`). No sale en `--json`.
   */
  readonly removedBankAccounts?: readonly BankAccount[];
  /** Lo que el cambio hizo además de lo pedido, ya guardado. */
  readonly warnings?: readonly string[];
}

export function plannedChangeNotes(change: PlannedChange, saved: StoredConfig): PlannedChangeNotes {
  const warnings = change.warnings?.(saved) ?? [];
  const removed = change.removedBankAccounts?.(saved) ?? [];

  return {
    ...(warnings.length === 0 ? {} : { warnings }),
    ...(removed.length === 0 ? {} : { removedBankAccounts: removed }),
  };
}

/** Las claves del archivo que cambia un cambio de cuentas bancarias. */
const BANK_ACCOUNT_KEYS: readonly CanonicalConfigKey[] = ['cbu', 'aliasCbu', 'cuentas'];

/**
 * Un cambio de cuentas: se decide sobre lo releído y se escribe la lista con la predeterminada (`cbu`, `aliasCbu`).
 * `keys` son las que el cambio arregla: las claves deprecadas tocan una sola, y un dato roto en la otra queda como
 * estaba.
 */
export function planBankAccounts(
  configPath: string,
  change: (saved: SavedBankAccounts) => BankAccountsChange,
  keys: readonly CanonicalConfigKey[] = BANK_ACCOUNT_KEYS,
): PlannedChange {
  return {
    apply: (draft) => writeBankAccounts(draft, change(readBankAccounts(draft, configPath))),
    keys,
    removedBankAccounts: (saved) => {
      const before = readBankAccounts(saved, configPath);
      const after = change(before).accounts;

      return listBankAccounts(before).accounts.filter(
        (account) => !after.some((kept) => isSameCbu(kept.cbu, account.cbu)),
      );
    },
    warnings: (saved) => change(readBankAccounts(saved, configPath)).warnings,
  };
}

/** El alias de la predeterminada (`establecer|eliminar aliasCbu`); sin predeterminada, queda suelto como en la 2.7. */
export function planDefaultCbuAlias(configPath: string, alias: string | undefined): PlannedChange {
  const accounts = planBankAccounts(configPath, (saved) => saveDefaultCbuAlias(saved, alias), ['aliasCbu', 'cuentas']);

  return {
    ...accounts,
    apply: (draft, saved) => {
      if (listBankAccounts(readBankAccounts(draft, configPath)).predeterminada) {
        accounts.apply(draft, saved);
      } else if (alias === undefined) {
        deleteAtPath(draft, 'aliasCbu');
      } else {
        setAtPath(draft, 'aliasCbu', alias);
      }
    },
  };
}

/**
 * Las cuentas de lo guardado, para cambiarlas. Un `cbu` o un `aliasCbu` ilegible no frena: el cambio lo reemplaza, o
 * queda como dato inválido. Una lista ilegible sí: no se puede saber qué cuentas hay, y se arregla a mano.
 */
function readBankAccounts(stored: StoredConfig, configPath: string): SavedBankAccounts {
  const list = stored.cuentas === undefined ? undefined : bankAccountListSchema.safeParse(stored.cuentas);

  if (list && !list.success) {
    const error = new ZodError(list.error.issues.map((issue) => ({ ...issue, path: ['cuentas', ...issue.path] })));

    throw invalidSavedConfigError(error, error, configPath);
  }

  const cbu = typeof stored.cbu === 'string' && parseCbu(stored.cbu).ok ? stored.cbu.trim() : undefined;
  const aliasCbu =
    typeof stored.aliasCbu === 'string' && parseCbuAlias(stored.aliasCbu).ok ? stored.aliasCbu.trim() : undefined;

  return {
    aliasCbu,
    brokenAliasCbu: stored.aliasCbu !== undefined && aliasCbu === undefined,
    cbu,
    cuentas: list?.data,
  };
}

/** La lista y la predeterminada en el archivo. Sin lista que guardar (`storedBankAccounts`), `cuentas` no queda. */
function writeBankAccounts(draft: StoredConfig, change: BankAccountsChange): void {
  const accounts = storedBankAccounts(change);

  if (accounts === undefined) {
    deleteAtPath(draft, 'cuentas');
  } else {
    // Cada cuenta conserva lo que guardó una versión más nueva (`withUnknownAccountKeys`), emparejada por su CBU.
    setAtPath(
      draft,
      'cuentas',
      withUnknownAccountKeys(
        accounts.map(({ alias, cbu, nombre }) => (alias === undefined ? { nombre, cbu } : { nombre, cbu, alias })),
        draft.cuentas,
      ),
    );
  }

  if (change.keepsDefault) {
    return;
  }

  const { predeterminada } = change;

  if (!predeterminada) {
    deleteAtPath(draft, 'cbu');
    deleteAtPath(draft, 'aliasCbu');

    return;
  }

  setAtPath(draft, 'cbu', predeterminada.cbu);

  if (change.keepsDefaultAlias) {
    return;
  }

  if (predeterminada.alias === undefined) {
    deleteAtPath(draft, 'aliasCbu');
  } else {
    setAtPath(draft, 'aliasCbu', predeterminada.alias);
  }
}
