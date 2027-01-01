import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { ZodError } from 'zod';

import { InputIssuesError, InputValidationError } from '../../lib/errors/app-error';
import { withFilePath } from '../../lib/files/file-error';
import type { LocalFiles } from '../../lib/files/local-files';
import { parseCbu } from '../../lib/identity/cbu';
import { deleteAtPath, setAtPath } from '../../lib/json/object-path';
import { parseZodInput } from '../../lib/json/zod-issues';
import { looksLikePastedPem, PASTED_PEM } from '../../lib/security/pasted-pem';
import {
  EMAIL_PASSWORD_SECRET,
  PRIVATE_KEY_SECRET,
  secretPermissionWarning,
} from '../../lib/security/secret-permissions';

import {
  addBankAccount,
  aliasWithNameError,
  changeBankAccountAlias,
  chooseDefaultBankAccount,
  looksLikeCbu,
  removeBankAccount,
  removeDefaultBankAccount,
  requireBankAccountName,
  saveBankAccount,
  saveDefaultCbu,
} from './bank-accounts';
import {
  planBankAccounts,
  planDefaultCbuAlias,
  type PlannedChange,
  type PlannedChangeNotes,
  plannedChangeNotes,
  planPdfAccount,
} from './bank-accounts.file';
import {
  type ArcliConfig,
  arcliConfigSchema,
  CONFIG_DEFAULTS,
  MCP_CHAT_WARNING,
  type McpConfirmation,
} from './config.schemas';
import { describeConfigIssues } from './config-issues';
import {
  type AccountStoredKey,
  type CanonicalConfigKey,
  type ConfigPublicKey,
  configPublicKeySchema,
  storedKeyOf,
} from './config-key-table';
import { findDeprecatedConfigKey } from './config-keys';
import {
  describePending,
  invalidConfigFileError,
  invalidSavedCbuError,
  invalidSavedConfigError,
  isSameOrInside,
  issuePath,
  onlyOldProblems,
  parseConfigProblems,
  type PendingConfigProblems,
  repairPath,
  suggestConfigFix,
} from './config-problems';
import { configFilePath, type ConfigStore, type StoredConfig } from './config-store';
import { withUnknownKeys } from './config-unknown-keys';
import { parseConfigValue } from './config-value-parser';
import { informedCbuWarning } from './pdf-account';
import { themeBackgroundWarning } from './theme-name';

/** Las claves con la ruta de un secreto, y cuál es: al guardarlas se avisa si otros usuarios lo pueden leer. */
const SECRET_PATH_KEYS: Readonly<Partial<Record<CanonicalConfigKey, string>>> = {
  'email.claveArchivo': EMAIL_PASSWORD_SECRET,
  'exportacion.key.produccion': PRIVATE_KEY_SECRET,
  'exportacion.key.testing': PRIVATE_KEY_SECRET,
  'key.produccion': PRIVATE_KEY_SECRET,
  'key.testing': PRIVATE_KEY_SECRET,
};

/**
 * Claves guardadas que se borran al cambiar o borrar la clave publica: la deprecada no puede quedar en el archivo
 * con otro valor, porque se seguiria leyendo si se borra la nueva.
 */
const LEGACY_STORED_KEYS: Partial<Record<AccountStoredKey | ConfigPublicKey, readonly string[]>> = {
  filasPorLista: ['comprobantesPorLista'],
};

/** El aviso de una clave deprecada (`comprobantesPorLista`, `cbu`), para mostrarlo al guardarla o borrarla. */
export function deprecatedConfigKeyWarning(
  rawKey: string,
  action: 'eliminar' | 'establecer' = 'establecer',
): string | undefined {
  const key = rawKey.trim();

  const deprecated = findDeprecatedConfigKey(key);

  if (!deprecated) {
    return undefined;
  }

  const { removeWarning, warning } = deprecated;

  return action === 'eliminar' ? (removeWarning ?? warning) : warning;
}

/** Donde ver las claves y sus valores, si el rechazo no trae una sugerencia propia. */
const CONFIG_SET_HELP_SUGGESTION =
  'Mirá cada clave con sus valores válidos en `arcli config establecer --ayuda`, y la config actual con `arcli config`.';

function withConfigHelp<T>(parse: () => T): T {
  try {
    return parse();
  } catch (error) {
    if (error instanceof InputIssuesError && !error.suggestion) {
      throw new InputIssuesError(error.message, error.issues, CONFIG_SET_HELP_SUGGESTION);
    }

    if (error instanceof InputValidationError && !error.suggestion) {
      throw new InputValidationError(error.message, error.details, CONFIG_SET_HELP_SUGGESTION);
    }

    throw error;
  }
}

/** Valida un valor como lo haria `arcli config establecer`, sin guardarlo. Lanza un Error con el motivo. */
export function validateConfigValue(publicKey: ConfigPublicKey, rawValue: string, files: LocalFiles): void {
  parseConfigValue(storedKeyOf(publicKey), rawValue, files);
}

export interface ConfigServiceOptions {
  /** Para validar las rutas que se guardan (certificado, clave, logo, navegador). */
  readonly files: LocalFiles;
  /** El config.json: la app pasa el adaptador sobre la carpeta de datos (src/services/files). */
  readonly store: ConfigStore;
}

function defaultTicketPathFor(configPath: string): string {
  return join(dirname(configPath), 'tickets');
}

/**
 * Dónde quedarían el config.json y la carpeta de tickets por defecto, sin leer ni escribir el archivo. Lo usa el
 * setup de los tests para frenar la suite si apuntan fuera de la carpeta temporal.
 *
 * @internal Solo para el setup de los tests: guardarraíl de aislamiento de la config.
 */
export function resolveConfigLocation({ cwd }: { readonly cwd: string }): {
  readonly configPath: string;
  readonly ticketPath: string;
} {
  const configPath = configFilePath(cwd);

  return { configPath, ticketPath: defaultTicketPathFor(configPath) };
}

/** El cambio guardado: la config como quedó, sus avisos y las cuentas que sacó (`PlannedChangeNotes`). */
export interface ConfigChange extends PlannedChangeNotes {
  /** Con `pending`, sin las claves rotas: las que tienen default lo traen y no es lo guardado. */
  readonly config: ArcliConfig;
  readonly pending?: PendingConfigProblems;
}

/** `config agregar cuenta`: el nombre y si pasa a ser la predeterminada. */
export interface AddAccountOptions {
  readonly nombre?: string;
  readonly predeterminada?: boolean;
}

/**
 * Lo guardado (o la config recien validada, que es lo que se escribe), completo con los defaults. El archivo se
 * completa solo si esta sano (`completeDefaults`): con una clave rota no se toca nada que la persona no haya pedido.
 */
function withDefaults(stored: ArcliConfig | StoredConfig): StoredConfig {
  return { ...CONFIG_DEFAULTS, ...stored };
}

/** Si a lo guardado le faltan defaults y, completo, queda sano. */
function lacksDefaults(stored: StoredConfig): boolean {
  return (
    Object.keys(CONFIG_DEFAULTS).some((key) => stored[key] === undefined) &&
    arcliConfigSchema.safeParse(withDefaults(stored)).success
  );
}

/**
 * La config de arcli sobre el puerto `ConfigStore`. Cada operacion publica que escribe es un solo `update` y decide
 * sobre lo que relee ahi: lo que otro proceso guardo en el medio se conserva.
 */
export class ConfigService {
  private readonly files: LocalFiles;
  private readonly store: ConfigStore;

  public constructor(options: ConfigServiceOptions) {
    this.files = options.files;
    this.store = options.store;

    try {
      withFilePath(this.store.path, () => this.completeDefaults());
    } catch (error) {
      if (error instanceof SyntaxError) {
        throw invalidConfigFileError(this.store.path);
      }

      throw error;
    }
  }

  public getConfig(): ArcliConfig {
    return this.parseSaved(this.store.read());
  }

  /** La config guardada, validada; con una clave rota, el error dice cual y como arreglarla. */
  private parseSaved(stored: StoredConfig): ArcliConfig {
    try {
      return parseZodInput(arcliConfigSchema, withDefaults(stored));
    } catch (error) {
      const savedCbu = stored.cbu;
      const cbuResult = typeof savedCbu === 'string' ? parseCbu(savedCbu) : undefined;

      if (cbuResult && !cbuResult.ok) {
        // Con otra clave rota, la sugerencia del CBU sola no alcanza.
        throw invalidSavedCbuError(
          cbuResult.reason,
          error instanceof ZodError && error.issues.length > 1 ? suggestConfigFix(error, this.getPath()) : undefined,
        );
      }

      throw error instanceof ZodError ? invalidSavedConfigError(error, error, this.getPath()) : error;
    }
  }

  /** El archivo de la config; con varios CUIT, el del elegido. */
  public getPath(): string {
    return this.store.issuerPath ?? this.store.path;
  }

  /** Si la config es la de uno de varios CUIT, también si quedó uno solo: su CUIT no se cambia. Vale para la última lectura. */
  public hasFixedCuit(): boolean {
    return this.store.issuerPath !== undefined;
  }

  public getDefaultTicketPath(): string {
    return defaultTicketPathFor(this.store.path);
  }

  /** Carpeta donde las versiones anteriores instalaban el plugin de PDF, junto a config.json. */
  public getPluginsPath(): string {
    return join(dirname(this.store.path), 'plugins');
  }

  public resolveTicketPath(config: ArcliConfig): string {
    return config.ticketPath ?? this.getDefaultTicketPath();
  }

  /** Absoluta por defecto, para que los PDFs no queden repartidos segun desde donde se ejecuta arcli. */
  public resolvePdfFolder(config: ArcliConfig): string {
    return config.pdfCarpeta ?? join(homedir(), 'arcli', 'comprobantes');
  }

  /** Carpeta de `arcli certificado`, junto a config.json: una subcarpeta por CUIT. */
  public getCertificatesPath(): string {
    return join(dirname(this.store.path), 'certificados');
  }

  /** Donde `arcli email configurar` guarda la contraseña del email, junto a la config de ese CUIT. */
  public getEmailPasswordPath(): string {
    return join(dirname(this.getPath()), 'email.clave');
  }

  public resolvePaths(config: ArcliConfig): {
    readonly certificatesFolder: string;
    readonly pdfFolder: string;
    readonly ticketPath: string;
  } {
    return {
      certificatesFolder: this.getCertificatesPath(),
      pdfFolder: this.resolvePdfFolder(config),
      ticketPath: this.resolveTicketPath(config),
    };
  }

  /** `alias` es solo de `cuenta`: sin el, borra el guardado. */
  public setValue(rawKey: string, rawValue: string, alias?: string): ArcliConfig {
    return this.saveIfValid(this.planSet(rawKey, rawValue, alias));
  }

  public unsetValue(rawKey: string): ArcliConfig {
    return this.saveIfValid(this.planUnset(rawKey));
  }

  /** Varios cambios juntos: se guardan todos o ninguno. */
  public changeValues(changes: {
    readonly remove: readonly string[];
    readonly set: ReadonlyArray<readonly [key: string, value: string]>;
  }): ArcliConfig {
    const plans = [
      ...changes.remove.map((key) => this.planUnset(key)),
      ...changes.set.map(([key, value]) => this.planSet(key, value)),
    ];

    const last = plans.at(-1);

    // Los que llaman siempre traen algun cambio; sin ninguno, antes fallaba con un TypeError al leer `.keys`.
    if (!last) {
      throw new Error('No hay cambios para guardar en la config.');
    }

    return this.saveIfValid({
      apply: (draft, saved) => plans.forEach((plan) => plan.apply(draft, saved)),
      // Los valores ya se validaron al planearlos: lo que falle al guardar es de otra clave.
      keys: last.keys,
    });
  }

  /**
   * `config establecer`: como `setValue`, pero guarda aunque queden otras claves que ya estaban rotas. En `cuenta`,
   * `rawValue` es el CBU o el nombre de una guardada (P3).
   */
  public repairValue(rawKey: string, rawValue: string, alias?: string): ConfigChange {
    return this.saveIfNotWorse(this.planSet(rawKey, rawValue, alias));
  }

  /** `config eliminar`: como `unsetValue`, pero guarda aunque queden otras claves que ya estaban rotas. */
  public repairUnset(rawKey: string, account?: string): ConfigChange {
    return this.saveIfNotWorse(this.planUnset(rawKey, account));
  }

  /** `config agregar cuenta <CBU> [ALIAS]`: suma una cuenta sin tocar las otras. */
  public addAccount(rawCbu: string, rawAlias: string | undefined, options: AddAccountOptions = {}): ConfigChange {
    const { alias, cbu } = this.parseAccount(rawCbu, rawAlias);
    const nombre = options.nombre === undefined ? undefined : requireBankAccountName(options.nombre);

    return this.saveIfNotWorse(
      planBankAccounts(this.getPath(), (saved) =>
        addBankAccount(saved, { alias, cbu, nombre, predeterminada: options.predeterminada }),
      ),
    );
  }

  /** El alias de una cuenta guardada (`<nombre|CBU>`), sin cambiar la predeterminada; sin alias, lo borra. */
  public changeAccountAlias(ref: string, rawAlias: string | undefined): ConfigChange {
    const alias =
      rawAlias === undefined
        ? undefined
        : String(withConfigHelp(() => parseConfigValue('aliasCbu', rawAlias, this.files, 'cuenta')));

    return this.saveIfNotWorse(planBankAccounts(this.getPath(), (saved) => changeBankAccountAlias(saved, ref, alias)));
  }

  private planSet(rawKey: string, rawValue: string, alias?: string): PlannedChange {
    const key = this.resolveKey(rawKey);

    if (key === 'cuenta') {
      return this.planAccount(rawValue, alias);
    }

    if (alias !== undefined) {
      throw new InputValidationError(`El alias solo se guarda con \`cuenta\`, no con \`${rawKey.trim()}\`.`);
    }

    const canonicalKey = storedKeyOf(key);
    const parsedValue = withConfigHelp(() => parseConfigValue(canonicalKey, rawValue, this.files, key));

    if (key === 'cbu') {
      return planBankAccounts(this.getPath(), (saved) => saveDefaultCbu(saved, String(parsedValue)), [
        'cbu',
        'cuentas',
      ]);
    }

    if (key === 'aliasCbu') {
      return planDefaultCbuAlias(this.getPath(), String(parsedValue));
    }

    if (key === 'pdfCuenta') {
      return planPdfAccount(this.getPath(), String(parsedValue));
    }

    // Se guarda igual: el aviso sale junto a los demás (en `--json`, en `avisos`).
    const warning = this.valueWarning(canonicalKey, String(parsedValue));

    return {
      apply: (draft) => {
        deleteLegacyKeys(draft, key);
        setAtPath(draft, canonicalKey, parsedValue);
      },
      keys: [canonicalKey],
      warnings: (saved) =>
        [warning, key === 'emisor.facturaA' ? informedCbuWarning(parsedValue, saved.pdfCuenta) : undefined].filter(
          (text) => text !== undefined,
        ),
    };
  }

  /** Lo que hay que saber de un valor que se guarda igual. */
  private valueWarning(key: CanonicalConfigKey, value: string): string | undefined {
    if (key === 'tema') {
      return themeBackgroundWarning(value);
    }

    if (key === 'mcp.confirmacion') {
      return value === ('chat' satisfies McpConfirmation) ? MCP_CHAT_WARNING : undefined;
    }

    const secret = SECRET_PATH_KEYS[key];

    return secret && secretPermissionWarning(this.files, value, secret);
  }

  /**
   * `establecer cuenta <CBU> [ALIAS]` guarda esa cuenta como predeterminada, sin borrar las otras (sin alias, borra el
   * suyo: P10); `establecer cuenta <nombre>` elige una guardada (P3).
   */
  private planAccount(rawValue: string, rawAlias: string | undefined): PlannedChange {
    if (!looksLikeCbu(rawValue)) {
      if (rawAlias !== undefined) {
        throw aliasWithNameError(rawValue);
      }

      return planBankAccounts(this.getPath(), (saved) => chooseDefaultBankAccount(saved, rawValue));
    }

    const { alias, cbu } = this.parseAccount(rawValue, rawAlias);

    return planBankAccounts(this.getPath(), (saved) => saveBankAccount(saved, cbu, alias));
  }

  /** El CBU y su alias, validados como los de `establecer cuenta`. */
  private parseAccount(rawCbu: string, rawAlias: string | undefined): { alias?: string; cbu: string } {
    const cbu = String(withConfigHelp(() => parseConfigValue('cbu', rawCbu, this.files, 'cuenta')));

    return rawAlias === undefined
      ? { cbu }
      : { alias: String(withConfigHelp(() => parseConfigValue('aliasCbu', rawAlias, this.files, 'cuenta'))), cbu };
  }

  private planUnset(rawKey: string, account?: string): PlannedChange {
    const key = this.resolveKey(rawKey);

    if (account !== undefined && key !== 'cuenta') {
      throw new InputValidationError(
        `Solo \`cuenta\` lleva cuál se borra, no \`${rawKey.trim()}\`.`,
        undefined,
        CONFIG_SET_HELP_SUGGESTION,
      );
    }

    if (key === 'cuenta') {
      return planBankAccounts(this.getPath(), (saved) => removeBankAccount(saved, account));
    }

    if (key === 'cbu') {
      return planBankAccounts(this.getPath(), removeDefaultBankAccount);
    }

    if (key === 'aliasCbu') {
      return planDefaultCbuAlias(this.getPath(), undefined);
    }

    const storedKey = storedKeyOf(key);

    return {
      apply: (draft) => {
        deleteLegacyKeys(draft, key);
        deleteAtPath(draft, storedKey);
      },
      keys: [storedKey],
    };
  }

  /**
   * Completa los defaults que falten, solo si lo guardado esta sano. Si no falta nada, no escribe. Corre al abrir, tambien
   * para leer: si otro ARCLI esta cambiando la config no lo espera, y quedan para la proxima (`getConfig` los suma igual).
   */
  private completeDefaults(): void {
    if (lacksDefaults(this.store.read())) {
      this.store.update((stored) => (lacksDefaults(stored) ? withDefaults(stored) : undefined), { ifBusy: 'skip' });
    }
  }

  /**
   * Aplica el cambio sobre una copia y la guarda solo si queda valida: un valor invalido no puede dejar el CLI
   * inutilizable. Una config que ya estaba rota se puede arreglar cambiando o borrando la clave que falla. Lo que se
   * escribe conserva las claves que esta version no conoce (`withUnknownKeys`).
   */
  private saveIfValid(change: PlannedChange): ArcliConfig {
    let config: ArcliConfig | undefined;

    this.store.update((stored) => {
      const saved = withDefaults(stored);
      const draft = structuredClone(saved);

      change.apply(draft, saved);
      config = this.parseDraft(change.keys, draft, saved);

      return withUnknownKeys(withDefaults(config), draft);
    });

    return definedAfterUpdate(config);
  }

  /**
   * Si el cambio deja la config sana, guarda como `saveIfValid`. Si no, guarda solo esa clave sobre lo que hay en el
   * archivo, sin normalizar ni completar el resto, y nada mas que si no hay problemas nuevos. Los avisos salen de lo
   * releido, en el mismo `update`.
   */
  private saveIfNotWorse(change: PlannedChange): ConfigChange {
    let result: ConfigChange | undefined;

    this.store.update((stored) => {
      const saved = withDefaults(stored);
      const draft = structuredClone(saved);
      const warnings = plannedChangeNotes(change, saved);

      change.apply(draft, saved);

      // Los problemas que quedan y los que ya estaban.
      const [error, old] = [parseConfigProblems(draft), parseConfigProblems(saved)];

      if (!error || !change.keys.every((key) => onlyOldProblems(error, old, key))) {
        const config = this.parseDraft(change.keys, draft, saved);

        result = { config, ...warnings };

        return withUnknownKeys(withDefaults(config), draft);
      }

      for (const issue of error.issues) {
        deleteAtPath(draft, repairPath(issue));
      }

      result = {
        config: parseZodInput(arcliConfigSchema, draft),
        pending: describePending(error, this.getPath()),
        ...warnings,
      };

      const next = structuredClone(stored);

      change.apply(next, saved);

      return next;
    });

    return definedAfterUpdate(result);
  }

  private parseDraft(
    changedKeys: readonly CanonicalConfigKey[],
    draft: StoredConfig,
    saved: StoredConfig,
  ): ArcliConfig {
    try {
      return parseZodInput(arcliConfigSchema, draft);
    } catch (error) {
      // El valor recien pasado no es un dato guardado: ese error sale como siempre.
      if (
        !(error instanceof ZodError) ||
        error.issues.some((issue) => changedKeys.some((key) => isSameOrInside(issuePath(issue), key)))
      ) {
        throw error;
      }

      throw invalidSavedConfigError(error, parseConfigProblems(saved) ?? error, this.getPath());
    }
  }

  private resolveKey(rawKey: string): AccountStoredKey | ConfigPublicKey {
    const key = rawKey.trim();

    const deprecated = findDeprecatedConfigKey(key);

    if (deprecated) {
      const { replacement, storedAs } = deprecated;

      return storedAs ?? replacement;
    }

    const result = configPublicKeySchema.safeParse(key);

    if (!result.success) {
      const pasted = looksLikePastedPem(key);

      throw new InputIssuesError(
        pasted ? PASTED_PEM.message : `La clave \`${key}\` no existe.`,
        describeConfigIssues(result.error),
        pasted ? PASTED_PEM.suggestion : CONFIG_SET_HELP_SUGGESTION,
      );
    }

    return result.data;
  }
}

/** Lo que la funcion de `update` dejo listo: si `update` volvio sin correrla, el adaptador no cumple el puerto. */
function definedAfterUpdate<T>(value: T | undefined): T {
  if (value === undefined) {
    throw new Error('El almacenamiento de la config no aplicó el cambio.');
  }

  return value;
}

function deleteLegacyKeys(draft: Record<string, unknown>, key: AccountStoredKey | ConfigPublicKey): void {
  for (const legacyKey of LEGACY_STORED_KEYS[key] ?? []) {
    deleteAtPath(draft, legacyKey);
  }
}
