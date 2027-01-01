import { InputValidationError } from '../../lib/errors/app-error';
import { isSameCbu } from '../../lib/identity/cbu';
import { commandSafeAlias, normalizeClientAlias } from '../clients/client-rules';

import type { ArcliConfig } from './config.schemas';

/**
 * Las cuentas bancarias de la FCE (CBU y alias), con un nombre corto y una predeterminada. Reglas propias de ARCLI, no
 * de ARCA: ARCA recibe un solo CBU por comprobante (opcional 2101, 10168) y su alias (2102, 10166). Una sola fuente
 * para `config agregar|establecer|eliminar cuenta`, `arcli config` y el asistente.
 *
 * En el archivo (P2 del diseño): `cuentas` es la lista y la predeterminada es la que tiene el CBU de `cbu`, que con
 * `aliasCbu` se sigue escribiendo (una versión vieja o un script que los lee ven la predeterminada). Si `cbu` no está en
 * la lista (una config de la 2.7, o uno escrito a mano o con una versión vieja), esa cuenta es la predeterminada, con
 * nombre automático, y entra a la lista con el próximo cambio. Para la predeterminada, `aliasCbu` manda.
 */

export interface BankAccount {
  readonly alias?: string;
  readonly cbu: string;
  readonly nombre: string;
}

/** Lo que guarda la config de las cuentas. */
export type SavedBankAccounts = Pick<ArcliConfig, 'aliasCbu' | 'cbu' | 'cuentas'> & {
  /** Hay un `aliasCbu` guardado que no se puede leer: se borra igual que uno sano, y el aviso no lo nombra. */
  readonly brokenAliasCbu?: boolean;
};

export interface BankAccounts {
  /** En el orden en que se agregaron; la de `cbu` que no estaba en la lista, al final. */
  readonly accounts: readonly BankAccount[];
  readonly predeterminada?: BankAccount;
}

/** Lo que queda después de un cambio, y los avisos de lo que hizo además de lo pedido. */
export interface BankAccountsChange extends BankAccounts {
  /** La predeterminada no cambió: `cbu` y `aliasCbu` no se tocan (así un dato roto que ya estaba no se pierde). */
  readonly keepsDefault?: boolean;
  /** Se escribe el CBU de la predeterminada, pero `aliasCbu` queda como está (uno ilegible, sin CBU guardado). */
  readonly keepsDefaultAlias?: boolean;
  readonly warnings: readonly string[];
}

/** Un nombre que son solo números se leería como un CBU: `establecer cuenta <nombre|CBU>` los distingue así (P3). */
const CBU_LIKE = /^[\d\s.-]*$/;

export type BankAccountNameResult =
  { readonly ok: false; readonly reason: string } | { readonly ok: true; readonly value: string };

/**
 * El nombre como se guarda y se busca: las reglas del alias de un cliente (minúsculas, sin tildes, no solo números),
 * para no tener dos formas de escribir un nombre corto (diseño, "Forma de la config").
 */
export function parseBankAccountName(raw: string): BankAccountNameResult {
  const result = normalizeClientAlias(raw, 'un CBU');

  // Solo signos (`-`, `.`) también se leería como un CBU en `establecer cuenta <nombre|CBU>`.
  return result.ok && looksLikeCbu(result.value)
    ? { ok: false, reason: 'no puede ser solo números o signos: se confundiría con un CBU' }
    : result;
}

/** El mensaje de un nombre inválido, el mismo en el comando, la config guardada y el asistente. */
export function describeInvalidBankAccountName(reason: string): string {
  return `El nombre de la cuenta ${reason}.`;
}

/** El nombre de `--nombre`, con el mismo error que la config guardada. */
export function requireBankAccountName(raw: string): string {
  const result = parseBankAccountName(raw);

  if (!result.ok) {
    throw new InputValidationError(describeInvalidBankAccountName(result.reason));
  }

  return result.value;
}

/** `<nombre|CBU>`: lo que son solo números (con espacios, puntos o guiones) es un CBU. Vacío también: falta el CBU. */
export function looksLikeCbu(ref: string): boolean {
  return CBU_LIKE.test(ref.trim());
}

/** `cuenta-<últimos 4 dígitos>` (P4), con `-2`, `-3`... si ya hay una con ese nombre. */
export function automaticBankAccountName(cbu: string, taken: readonly string[]): string {
  const base = `cuenta-${cbu.trim().slice(-4)}`;
  let name = base;

  for (let index = 2; taken.includes(name); index += 1) {
    name = `${base}-${index}`;
  }

  return name;
}

/** Si el nombre es el que puso ARCLI, y no la persona. */
export function isAutomaticBankAccountName({ cbu, nombre }: BankAccount): boolean {
  const base = automaticBankAccountName(cbu, []);

  return nombre === base || (nombre.startsWith(`${base}-`) && /^\d+$/.test(nombre.slice(base.length + 1)));
}

/**
 * Lo que va en `cuentas` del archivo después de un cambio, o `undefined` si no hace falta la lista: sin cuentas, o con
 * una sola que es la predeterminada y tiene el nombre automático (`cbu` y `aliasCbu` ya la dicen). Así quien usa una
 * cuenta sigue con el archivo de la 2.7, y una versión vieja que lo reescribe no pierde nada.
 */
export function storedBankAccounts({ accounts, predeterminada }: BankAccounts): readonly BankAccount[] | undefined {
  const [only, ...others] = accounts;

  if (!only) {
    return undefined;
  }

  const isImplicit =
    others.length === 0 &&
    predeterminada !== undefined &&
    isSameCbu(only.cbu, predeterminada.cbu) &&
    only.nombre === automaticBankAccountName(only.cbu, []);

  return isImplicit ? undefined : accounts;
}

/** La lista con la predeterminada resuelta, como se muestra y se usa. */
export function listBankAccounts(saved: SavedBankAccounts): BankAccounts {
  const stored = saved.cuentas ?? [];
  const { aliasCbu, cbu } = saved;

  if (cbu === undefined) {
    return { accounts: stored };
  }

  const index = stored.findIndex((account) => isSameCbu(account.cbu, cbu));

  if (index < 0) {
    const predeterminada = withAlias(
      {
        cbu,
        nombre: automaticBankAccountName(
          cbu,
          stored.map((account) => account.nombre),
        ),
      },
      aliasCbu,
    );

    return { accounts: [...stored, predeterminada], predeterminada };
  }

  const predeterminada = withAlias(stored[index] as BankAccount, aliasCbu);

  return {
    accounts: stored.map((account, position) => (position === index ? predeterminada : account)),
    predeterminada,
  };
}

function withAlias({ cbu, nombre }: BankAccount, alias: string | undefined): BankAccount {
  return alias === undefined ? { cbu, nombre } : { alias, cbu, nombre };
}

/** La cuenta por nombre o CBU; `undefined` si no está. */
export function findBankAccount(accounts: readonly BankAccount[], ref: string): BankAccount | undefined {
  if (looksLikeCbu(ref)) {
    return accounts.find((account) => isSameCbu(account.cbu, ref));
  }

  const name = parseBankAccountName(ref);

  return name.ok ? accounts.find((account) => account.nombre === name.value) : undefined;
}

/** `galicia (0070…), nacion (0110…)`: para las sugerencias de los errores y avisos. */
export function describeBankAccounts(accounts: readonly BankAccount[]): string {
  return accounts.map((account) => `${account.nombre} (${account.cbu})`).join(', ');
}

/** `galicia: 0110… (mi.alias)`, como se muestra una cuenta en `arcli config` y en el asistente. */
export function formatBankAccount(account: BankAccount): string {
  return `${account.nombre}: ${account.cbu}${account.alias ? ` (${account.alias})` : ''}`;
}

/** Una cuenta en `config --json`. */
export interface PublicBankAccount {
  readonly alias?: string;
  readonly cbu: string;
  readonly nombre: string;
  /** La misma que `cbu` y `aliasCbu`. */
  readonly predeterminada: boolean;
}

/**
 * `cuentas` de `config --json`: solo si hay alguna. Una config de la 2.7 con `cbu` trae esa, con su nombre automático.
 */
export function serializeBankAccounts(saved: SavedBankAccounts): readonly PublicBankAccount[] | undefined {
  const { accounts, predeterminada } = listBankAccounts(saved);

  return accounts.length === 0
    ? undefined
    : accounts.map(({ alias, cbu, nombre }) => ({
        nombre,
        cbu,
        ...(alias === undefined ? {} : { alias }),
        predeterminada: predeterminada?.cbu === cbu,
      }));
}

const ADD_SUGGESTION = 'Agregá una con `arcli config agregar cuenta <CBU> [ALIAS]`.';

export interface RequireBankAccountOptions {
  /** El `detalles.campo` del error (`clientes agregar --cuenta`); sin él, `detalles` va vacío, como al facturar. */
  readonly field?: string;
  /** Lo que se sugiere antes de la lista si lo buscado es un CBU (al facturar, que para uno sin guardar está `--cbu`). */
  readonly unsavedCbuHint?: string;
}

function notFoundError(
  ref: string,
  accounts: readonly BankAccount[],
  { field, unsavedCbuHint }: RequireBankAccountOptions = {},
): InputValidationError {
  const isCbu = looksLikeCbu(ref);
  const saved =
    accounts.length === 0
      ? `No hay cuentas guardadas. ${ADD_SUGGESTION}`
      : `Las guardadas: ${describeBankAccounts(accounts)}. ${ADD_SUGGESTION}`;

  return new InputValidationError(
    `No hay una cuenta guardada con ${isCbu ? 'el CBU' : 'el nombre'} ${ref.trim()}.`,
    field === undefined ? undefined : { campo: field },
    isCbu && unsavedCbuHint ? `${unsavedCbuHint} ${saved}` : saved,
  );
}

/** La cuenta por nombre o CBU; si no está, el error con la lista de las guardadas. */
export function requireBankAccount(
  accounts: readonly BankAccount[],
  ref: string,
  options: RequireBankAccountOptions = {},
): BankAccount {
  const account = findBankAccount(accounts, ref);

  if (!account) {
    throw notFoundError(ref, accounts, options);
  }

  return account;
}

function replaceAccount(accounts: readonly BankAccount[], updated: BankAccount): readonly BankAccount[] {
  return accounts.map((account) => (isSameCbu(account.cbu, updated.cbu) ? updated : account));
}

/**
 * Un `aliasCbu` sin CBU guardado (suelto) o que no se puede leer se pisa al guardar otra predeterminada: si la nueva no
 * trae alias, se avisa que se borró (podría ser de otra cuenta).
 */
function looseAliasWarning(
  saved: SavedBankAccounts,
  predeterminada: BankAccount | undefined,
  alias: string | undefined,
): string[] {
  const loose = predeterminada ? undefined : saved.aliasCbu;

  return alias === undefined && (loose !== undefined || saved.brokenAliasCbu === true)
    ? [accountAliasRemovedWarning(loose)]
    : [];
}

/**
 * `establecer cuenta <nombre>` con el nombre listo para copiar, con la regla del alias de un cliente
 * (`commandSafeAlias`): entre comillas si tiene espacios. Uno que no va en un comando queda `<nombre>`: con el CBU,
 * `establecer cuenta` le borraría el alias.
 */
function chooseAccountCommand(account: BankAccount): string {
  return `\`arcli config establecer cuenta ${commandSafeAlias(account.nombre) ?? '<nombre>'}\``;
}

/** El aviso de cambiar de predeterminada: la anterior no se borra (diseño, "Transición y contrato"). */
function defaultChangedWarning(previous: BankAccount | undefined, next: BankAccount): string[] {
  return previous && !isSameCbu(previous.cbu, next.cbu)
    ? [
        `La predeterminada ahora es ${next.nombre}; ${previous.nombre} sigue guardada. Para volver a usarla, ${chooseAccountCommand(previous)}.`,
      ]
    : [];
}

export interface NewBankAccount {
  readonly alias?: string;
  readonly cbu: string;
  /** Sin nombre, `cuenta-<últimos 4>` (P4). */
  readonly nombre?: string;
  readonly predeterminada?: boolean;
}

/**
 * `config agregar cuenta <CBU> [ALIAS]`: suma una. La primera queda predeterminada, y otra solo con `--predeterminada`.
 * Un CBU o un nombre que ya está es error: para cambiarle el alias está `establecer cuenta`.
 */
export function addBankAccount(saved: SavedBankAccounts, added: NewBankAccount): BankAccountsChange {
  const { accounts, predeterminada } = listBankAccounts(saved);
  const repeated = accounts.find((account) => isSameCbu(account.cbu, added.cbu));

  if (repeated) {
    throw new InputValidationError(
      `El CBU ${added.cbu} ya está guardado, en la cuenta ${repeated.nombre}.`,
      undefined,
      `Para cambiarle el alias, \`arcli config establecer cuenta ${added.cbu} <ALIAS>\`; para usarla por defecto, ${chooseAccountCommand(repeated)}.`,
    );
  }

  const names = accounts.map((account) => account.nombre);
  const nombre = added.nombre === undefined ? automaticBankAccountName(added.cbu, names) : added.nombre;

  if (names.includes(nombre)) {
    throw new InputValidationError(
      `Ya hay una cuenta con el nombre ${nombre}.`,
      undefined,
      `Elegí otro con \`--nombre\`. Las guardadas: ${describeBankAccounts(accounts)}.`,
    );
  }

  const account = withAlias({ cbu: added.cbu, nombre }, added.alias);
  const becomesDefault = added.predeterminada === true || accounts.length === 0;

  return becomesDefault
    ? {
        accounts: [...accounts, account],
        predeterminada: account,
        warnings: [
          ...looseAliasWarning(saved, predeterminada, added.alias),
          ...defaultChangedWarning(predeterminada, account),
        ],
      }
    : { accounts: [...accounts, account], keepsDefault: true, predeterminada, warnings: [] };
}

/**
 * `config establecer cuenta <CBU> [ALIAS]`: "esta es mi cuenta". Si el CBU ya está, le cambia el alias (sin alias lo
 * borra, como en la 2.7: P10); si no, la suma con nombre automático. En los dos casos queda predeterminada, y la
 * anterior sigue en la lista.
 */
export function saveBankAccount(saved: SavedBankAccounts, cbu: string, alias: string | undefined): BankAccountsChange {
  const { accounts, predeterminada } = listBankAccounts(saved);
  const existing = accounts.find((account) => isSameCbu(account.cbu, cbu));
  // Un alias sin CBU guardado (o con uno inválido) se borra igual: podría ser de otra cuenta.
  const removed = existing?.alias === undefined ? looseAliasWarning(saved, predeterminada, alias) : [];

  if (alias === undefined && existing?.alias !== undefined) {
    removed.push(accountAliasRemovedWarning(existing.alias));
  }

  if (existing) {
    const updated = withAlias(existing, alias);

    return {
      accounts: replaceAccount(accounts, updated),
      predeterminada: updated,
      warnings: [...removed, ...defaultChangedWarning(predeterminada, updated)],
    };
  }

  const account = withAlias(
    {
      cbu,
      nombre: automaticBankAccountName(
        cbu,
        accounts.map((candidate) => candidate.nombre),
      ),
    },
    alias,
  );

  return {
    accounts: [...accounts, account],
    predeterminada: account,
    warnings: [...removed, ...defaultChangedWarning(predeterminada, account)],
  };
}

/**
 * El alias de una cuenta guardada, sin cambiar cuál es la predeterminada (el asistente, "Cambiar el alias"). Sin alias,
 * lo borra.
 */
export function changeBankAccountAlias(
  saved: SavedBankAccounts,
  ref: string,
  alias: string | undefined,
): BankAccountsChange {
  const { accounts, predeterminada } = listBankAccounts(saved);
  const updated = withAlias(requireBankAccount(accounts, ref), alias);
  const isDefault = predeterminada !== undefined && isSameCbu(predeterminada.cbu, updated.cbu);

  return {
    accounts: replaceAccount(accounts, updated),
    ...(isDefault ? { predeterminada: updated } : { keepsDefault: true, predeterminada }),
    warnings: [],
  };
}

/** `config establecer cuenta <nombre>`: esa pasa a ser la predeterminada (P3). Con un alias es error: va con el CBU. */
export function chooseDefaultBankAccount(saved: SavedBankAccounts, name: string): BankAccountsChange {
  const { accounts, predeterminada } = listBankAccounts(saved);
  const account = requireBankAccount(accounts, name);

  return { accounts, predeterminada: account, warnings: defaultChangedWarning(predeterminada, account) };
}

/** El aviso de cuando se elige la cuenta por nombre y además se pasa un alias. */
export function aliasWithNameError(name: string): InputValidationError {
  return new InputValidationError(
    `El alias va con el CBU, no con el nombre de la cuenta (${name.trim()}).`,
    undefined,
    'Para cambiarle el alias, `arcli config establecer cuenta <CBU> <ALIAS>`; para usarla por defecto, `arcli config establecer cuenta <nombre>`.',
  );
}

/**
 * `config eliminar cuenta [nombre|CBU]`. Sin cuál, con una sola cuenta (o ninguna) la borra como en la 2.7; con varias
 * es error, con la lista. Al borrar la predeterminada (P5): si queda una, pasa a serlo; si quedan varias, ninguna.
 */
export function removeBankAccount(saved: SavedBankAccounts, ref: string | undefined): BankAccountsChange {
  const { accounts, predeterminada } = listBankAccounts(saved);

  if (ref === undefined) {
    if (accounts.length > 1) {
      throw new InputValidationError(
        `Hay ${accounts.length} cuentas guardadas: decí cuál se elimina.`,
        undefined,
        `Usá \`arcli config eliminar cuenta <nombre|CBU>\`. Las guardadas: ${describeBankAccounts(accounts)}.`,
      );
    }

    const alias = predeterminada?.alias ?? saved.aliasCbu;

    return {
      accounts: [],
      warnings: alias === undefined && !saved.brokenAliasCbu ? [] : [cbuRemovalWarning(alias)],
    };
  }

  const removed = requireBankAccount(accounts, ref);
  const rest = accounts.filter((account) => !isSameCbu(account.cbu, removed.cbu));

  if (!predeterminada || !isSameCbu(predeterminada.cbu, removed.cbu)) {
    return { accounts: rest, keepsDefault: true, predeterminada, warnings: [] };
  }

  const [only, ...others] = rest;

  if (only && others.length === 0) {
    return { accounts: rest, predeterminada: only, warnings: [`La predeterminada ahora es ${only.nombre}.`] };
  }

  return {
    accounts: rest,
    warnings:
      rest.length === 0
        ? []
        : [
            `No quedó una cuenta predeterminada: elegila con \`arcli config establecer cuenta <nombre>\`. Las guardadas: ${describeBankAccounts(rest)}.`,
          ],
  };
}

/**
 * `config establecer cbu <CBU>` (deprecada hasta la 3.0.0): cambia la predeterminada como `establecer cuenta`, pero sin
 * tocar el alias de una cuenta que ya estaba. Un CBU nuevo va sin alias; sin CBU guardado, el alias suelto queda y se
 * avisa que se va a usar con este (como en la 2.7).
 */
export function saveDefaultCbu(saved: SavedBankAccounts, cbu: string): BankAccountsChange {
  const { accounts, predeterminada } = listBankAccounts(saved);
  const existing = accounts.find((account) => isSameCbu(account.cbu, cbu));

  // Como en la 2.7, un alias ilegible: sin CBU guardado o con el mismo, queda (sigue avisado como dato inválido); con
  // otro CBU guardado se borra, porque era del anterior, y se avisa.
  const broken = saved.brokenAliasCbu === true;
  const isOtherCbu = predeterminada !== undefined && !isSameCbu(predeterminada.cbu, cbu);
  const keepsBrokenAlias = (account: BankAccount) => broken && !isOtherCbu && account.alias === undefined;
  const brokenRemoved = broken && isOtherCbu ? [BROKEN_PREVIOUS_ALIAS_REMOVED] : [];

  if (existing) {
    return {
      accounts,
      keepsDefaultAlias: keepsBrokenAlias(existing),
      predeterminada: existing,
      warnings: [...brokenRemoved, ...defaultChangedWarning(predeterminada, existing)],
    };
  }

  const orphanAlias = predeterminada ? undefined : saved.aliasCbu;
  const account = withAlias(
    {
      cbu,
      nombre: automaticBankAccountName(
        cbu,
        accounts.map((candidate) => candidate.nombre),
      ),
    },
    orphanAlias,
  );

  return {
    accounts: [...accounts, account],
    keepsDefaultAlias: keepsBrokenAlias(account),
    predeterminada: account,
    warnings:
      orphanAlias === undefined
        ? [...brokenRemoved, ...defaultChangedWarning(predeterminada, account)]
        : [
            `El alias guardado (${orphanAlias}) se va a usar con este CBU. Si es de otro, guardá la cuenta de nuevo con \`arcli config establecer cuenta <CBU> [ALIAS]\`: sin alias, borra el guardado.`,
          ],
  };
}

/**
 * `config establecer|eliminar aliasCbu` (deprecadas hasta la 3.0.0): el alias de la predeterminada. Sin predeterminada
 * queda suelto en `aliasCbu`, como en la 2.7.
 */
export function saveDefaultCbuAlias(saved: SavedBankAccounts, alias: string | undefined): BankAccountsChange {
  const { accounts, predeterminada } = listBankAccounts(saved);

  if (!predeterminada) {
    return { accounts, keepsDefault: true, warnings: [] };
  }

  const updated = withAlias(predeterminada, alias);

  return { accounts: replaceAccount(accounts, updated), predeterminada: updated, warnings: [] };
}

/** `config eliminar cbu` (deprecada hasta la 3.0.0): borra la predeterminada, como `eliminar cuenta <predeterminada>`. */
export function removeDefaultBankAccount(saved: SavedBankAccounts): BankAccountsChange {
  const { accounts, predeterminada } = listBankAccounts(saved);

  if (!predeterminada) {
    return {
      accounts,
      warnings: saved.aliasCbu === undefined && !saved.brokenAliasCbu ? [] : [cbuRemovalWarning(saved.aliasCbu)],
    };
  }

  const change = removeBankAccount(saved, predeterminada.cbu);

  return predeterminada.alias === undefined && !saved.brokenAliasCbu
    ? change
    : { ...change, warnings: [cbuRemovalWarning(predeterminada.alias), ...change.warnings] };
}

/** `establecer cbu` con otro CBU y un alias ilegible: el texto de la 2.7, sin nombrarlo. */
const BROKEN_PREVIOUS_ALIAS_REMOVED =
  'Se borró el alias de la config, que era del CBU anterior. Si el nuevo tiene alias, guardá los dos con `arcli config establecer cuenta <CBU> <ALIAS>`.';

/** Un alias que no se puede leer se borra igual, sin nombrarlo. */
function aliasLabel(alias: string | undefined): string {
  return alias === undefined ? 'alias' : `alias ${alias}`;
}

/** Sin alias, el guardado se borra aunque el CBU sea el mismo (P10). */
function accountAliasRemovedWarning(alias: string | undefined): string {
  return `Se borró el ${aliasLabel(alias)} de la config: la cuenta quedó sin alias. Si lo tiene, guardá los dos con \`arcli config establecer cuenta <CBU> <ALIAS>\`.`;
}

/** Con el CBU se va su alias. */
function cbuRemovalWarning(alias: string | undefined): string {
  return `Se borró también el ${aliasLabel(alias)} de la config: sin el CBU no se usa.`;
}

/** La predeterminada como se mostraba en la 2.7 (`cbu (alias)`): `arcli config` con una sola cuenta, y el asistente. */
export function formatSavedAccount({
  aliasCbu,
  cbu,
}: {
  readonly aliasCbu?: string;
  readonly cbu?: string;
}): string | undefined {
  return aliasCbu ? `${cbu ?? 'sin CBU'} (${aliasCbu})` : cbu;
}
