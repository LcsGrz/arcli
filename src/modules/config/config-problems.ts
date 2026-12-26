import { ZodError } from 'zod';

import { ConfigurationError, InputIssuesError } from '../../lib/errors/app-error';
import { parseZodInput } from '../../lib/json/zod-issues';
import { upperFirst } from '../../lib/text/title-case';

import { arcliConfigSchema } from './config.schemas';
import { describeConfigIssues } from './config-issues';
import { type CanonicalConfigKey, type ConfigPublicKey, configPublicKeySchema, storedKeyOf } from './config-key-table';
import { findDeprecatedConfigKey } from './config-keys';

/**
 * Un CBU guardado que ya no pasa la validación (por ejemplo, desde que se controlan los verificadores): el error
 * dice que viene de la config, el motivo y cómo cambiarlo.
 */
export function invalidSavedCbuError(reason: string, suggestion?: string): InputIssuesError {
  return new InputIssuesError(
    `El CBU guardado en la config no es válido: ${reason}.`,
    [{ label: 'CBU', mensaje: `${upperFirst(reason)}.`, ruta: ['cbu'] }],
    suggestion ??
      'Cambialo por el correcto con `arcli config establecer cuenta <CBU> [ALIAS]` (sin el alias, se borra el guardado); copialo desde el home banking o la constancia del banco.',
  );
}

/** Un config.json que no es JSON. `suggestion`: la de siempre no sirve con varios CUIT (`issuer-config-store.ts`). */
export function invalidConfigFileError(
  path: string,
  suggestion = 'Corregilo a mano, o renombralo (por ejemplo, a config.json.bak) y volvé a cargar los datos con `arcli config establecer` o desde "Configuración" en `arcli`. ARCLI no lo borra ni lo pisa.',
): ConfigurationError {
  return new ConfigurationError(
    'El archivo de configuración tiene JSON inválido y no se puede leer.',
    { path },
    suggestion,
  );
}

/** Como se llama en la config publica lo que esta en esa ruta del archivo, y con que clave se cambia. */
interface SavedKey {
  /** Solo se arregla a mano en el archivo: la lista de cuentas (`cuentas`). */
  readonly byHand?: boolean;
  /** Con `config eliminar` tambien se arregla: no alcanza para un grupo entero, como `emisor`. */
  readonly canDelete: boolean;
  readonly key: ConfigPublicKey;
  /** Un grupo con certificados o claves: `establecer` pide un PEM que quizas no se tiene a mano. */
  readonly needsFile?: boolean;
  readonly names: readonly string[];
}

function findSavedKey(path: string): SavedKey | undefined {
  // La lista de cuentas no se arregla con un comando: con un dato roto no se sabe qué cuentas hay.
  if (isSameOrInside(path, 'cuentas')) {
    return { byHand: true, canDelete: false, key: 'cuenta', names: ['cuentas'] };
  }

  const deprecated = findDeprecatedConfigKey(path);

  if (deprecated) {
    const { replacement, storedAs } = deprecated;

    // Con un alias invalido, eliminar la cuenta se llevaria tambien un CBU sano: se guarda de nuevo.
    return { canDelete: storedAs === 'cbu', key: replacement, names: [path] };
  }

  const publicKeys = configPublicKeySchema.options;
  const exact = publicKeys.find((key) => storedKeyOf(key) === path);

  if (exact) {
    return { canDelete: true, key: exact, names: [exact] };
  }

  const keys = publicKeys.filter((key) => storedKeyOf(key).startsWith(`${path}.`));
  const [first] = keys;

  return first === undefined
    ? undefined
    : {
        canDelete: false,
        key: first,
        names: keys.every((key) => key.startsWith(`${path}.`)) ? [path] : keys,
        needsFile: keys.some((key) => /(^|\.)(cert|key)\./.test(key)),
      };
}

export function issuePath(issue: { readonly path: PropertyKey[] }): string {
  return issue.path.map(String).join('.');
}

/** El motivo, para despues del nombre publico: sin el interno adelante y en minuscula. */
function describeReason(mensaje: string, path: string): string {
  const subject = `\`${path}\` `;
  const reason = mensaje.startsWith(subject) ? mensaje.slice(subject.length) : mensaje;
  const text = reason.replace(/^\p{Lu}(?=\p{Ll})/u, (letter) => letter.toLowerCase());

  return text.endsWith('.') ? text : `${text}.`;
}

/** Cada problema con sus claves publicas: "`cuit`: el CUIT debe tener 11 digitos." */
function describeSavedProblems(error: ZodError): string[] {
  const issues = describeConfigIssues(error);

  return error.issues.map((issue, index) => {
    const path = issuePath(issue);
    const names = findSavedKey(path)?.names ?? [path];
    // `describeConfigIssues` describe cada issue en el mismo orden: el de zod nunca se usa, solo le dice al tipo que hay.
    const mensaje = issues[index]?.mensaje ?? issue.message;

    return `${names.map((name) => `\`${name}\``).join(', ')}: ${describeReason(mensaje, path)}`;
  });
}

/**
 * Datos invalidos que ya estaban en el archivo: el error dice que vienen de la config guardada, con la clave publica y
 * que hacer. `detalles` es el de siempre, con las rutas internas (contrato).
 *
 * @param saved los problemas del archivo tal como esta, para la sugerencia.
 */
export function invalidSavedConfigError(error: ZodError, saved: ZodError, configPath: string): InputIssuesError {
  const issues = describeConfigIssues(error);
  const problems = describeSavedProblems(error);
  const subject = problems.length === 1 ? 'un dato inválido' : 'datos inválidos';

  return new InputIssuesError(
    `La configuración guardada tiene ${subject}. ${problems.join(' ')}`,
    issues,
    suggestConfigFix(saved, configPath),
  );
}

export function suggestConfigFix(saved: ZodError, configPath: string): string {
  // La lista de cuentas va aparte de `cuenta` (`cbu`, `aliasCbu`): se arregla de otra forma.
  const fixes = new Map<string, SavedKey>();

  for (const issue of saved.issues) {
    const key = findSavedKey(issuePath(issue));

    if (!key) {
      // La ruta va entera: hay que poder abrir el archivo, y `arcli config ruta` tampoco anda con la config rota.
      return `Corregilo en ${configPath}, o renombrá ese archivo y volvé a cargar los datos.`;
    }

    const id = key.byHand ? 'cuentas' : key.key;

    fixes.set(id, { ...key, canDelete: key.canDelete || (fixes.get(id)?.canDelete ?? false) });
  }

  const keys = [...fixes.values()];
  const [only, ...others] = keys;

  if (only && others.length === 0) {
    return suggestKeyFix(only, configPath);
  }

  const steps = keys.map(({ byHand, canDelete, key, needsFile }) =>
    byHand
      ? `las cuentas (\`cuentas\`), a mano en ${configPath}`
      : `${setCommand(key)}${canDelete ? ` o \`arcli config eliminar ${key}\`` : ''}${needsFile ? ` o a mano en ${configPath}` : ''}`,
  );

  return `Corregilos de a uno: ${steps.join('; ')}.`;
}

function setCommand(key: ConfigPublicKey): string {
  return key === 'cuenta'
    ? '`arcli config establecer cuenta <CBU> [ALIAS]` (sin el alias, se borra el guardado)'
    : `\`arcli config establecer ${key} <valor>\``;
}

function suggestKeyFix({ byHand, canDelete, key, needsFile }: SavedKey, configPath: string): string {
  if (byHand) {
    return `Corregí las cuentas (\`cuentas\`) a mano en ${configPath}: cada una con un nombre y un CBU que no se repitan.`;
  }

  const set = `Corregilo con ${setCommand(key)}`;

  if (needsFile) {
    return `${set} o a mano en ${configPath}.`;
  }

  return canDelete ? `${set} o borralo con \`arcli config eliminar ${key}\`.` : `${set}.`;
}

/** Lo que sigue mal en el archivo despues de guardar una clave. */
export interface PendingConfigProblems {
  /** Como se llaman en la config publica: una clave (`cuit`) o un grupo entero (`emisor`). */
  readonly keys: readonly string[];
  /** Uno por problema, con como arreglarlo. */
  readonly warnings: readonly string[];
}

/**
 * Cada problema que queda ya estaba, igual y en la misma ruta, y ninguno es de la clave que se cambia (tampoco de su
 * grupo: eliminar `emisor.logo` no arregla un `emisor` que no es un grupo).
 */
export function onlyOldProblems(error: ZodError, saved: ZodError | undefined, changedKey: CanonicalConfigKey): boolean {
  const old = new Set(saved?.issues.map((issue) => JSON.stringify(issue)));

  return error.issues.every((issue) => {
    const path = issuePath(issue);

    return old.has(JSON.stringify(issue)) && !isSameOrInside(path, changedKey) && !isSameOrInside(changedKey, path);
  });
}

/**
 * Lo que se saca para leer una config con un dato roto: el dato, o la lista entera si está adentro de una (una cuenta
 * sin el nombre roto seguiría rota).
 */
export function repairPath(issue: { readonly path: PropertyKey[] }): string {
  const path = issuePath(issue);

  return isSameOrInside(path, 'cuentas') ? 'cuentas' : path;
}

export function isSameOrInside(path: string, parent: string): boolean {
  return path === parent || path.startsWith(`${parent}.`);
}

export function parseConfigProblems(value: unknown): ZodError | undefined {
  try {
    parseZodInput(arcliConfigSchema, value);
  } catch (error) {
    if (error instanceof ZodError) {
      return error;
    }

    throw error;
  }

  return undefined;
}

export function describePending(error: ZodError, configPath: string): PendingConfigProblems {
  const problems = describeSavedProblems(error);

  return {
    keys: error.issues.flatMap((issue) => findSavedKey(issuePath(issue))?.names ?? []),
    warnings: error.issues.map((issue, index) => {
      const fix = suggestConfigFix(new ZodError([issue]), configPath);

      return `Sigue habiendo un dato inválido en la configuración guardada. ${problems[index]} ${fix}`;
    }),
  };
}
