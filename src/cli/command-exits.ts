import { type Command, CommanderError, type Option } from 'commander';

import { looksLikePastedPem, PASTED_PEM } from '../lib/security/pasted-pem';
import { formatShellCommand } from '../lib/shell/shell-argument';

import { ResentSignalError } from './interruption';
import { ReportedError } from './reported-error';
import { UsageErrorWithSuggestion } from './usage-error';

/*
 * Cómo corta commander: ayuda, versión y errores de uso. Lo usa cada corrida; lo que escribe un error está en
 * `error-output`, que se carga recién al fallar.
 */

/** Lo que commander señaliza por `exitOverride` sin que sea un error de uso: ayuda y version, ya impresas. */
const COMMANDER_NON_ERROR_CODES = new Set(['commander.help', 'commander.helpDisplayed', 'commander.version']);

/** Ayuda o version: commander ya las imprimio y solo queda salir con su exit code. */
function isCommanderExit(error: unknown): error is CommanderError {
  return error instanceof CommanderError && COMMANDER_NON_ERROR_CODES.has(error.code);
}

/** Solo da el exit code: no hay nada que escribir. */
export function isSilentExit(error: unknown): error is CommanderError | ReportedError | ResentSignalError {
  return isCommanderExit(error) || error instanceof ResentSignalError || error instanceof ReportedError;
}

/** Un error de uso de commander: opcion desconocida, valor faltante, argumento de mas, etc. */
export function isCommanderUsageError(error: unknown): error is CommanderError {
  return error instanceof CommanderError && !COMMANDER_NON_ERROR_CODES.has(error.code);
}

/**
 * `-V, --version` sigue en la ayuda y en el contrato, pero commander solo reconoce `--version`: con `-V` registrado,
 * toma `-Varios` o `-Ventas.sa` como `-V` seguido de otras letras e imprime la versión. El `-V` exacto llega como
 * opción desconocida y lo contesta `handleCommanderExit`, en cualquier lugar del comando salvo que otro error salga
 * antes. Va después de `program.version(…)`.
 *
 * `is` no está en los tipos de commander, pero es lo que usa `parseOptions` para reconocer una opción, también la
 * primera letra de un grupo como `-Vx`. Si una versión de commander deja de usarlo, `-Varios` vuelve a mostrar la
 * versión y lo detecta `version-flag.test.ts`.
 */
export function matchVersionByLongFlagOnly(program: Command): void {
  const versionOption = findVersionOption(program);

  if (versionOption) {
    (versionOption as typeof versionOption & { is: (arg: string) => boolean }).is = (arg) => arg === versionOption.long;
  }
}

function findVersionOption(program: Command): Option | undefined {
  return program.options.find((option) => option.long === '--version');
}

/** La opción desconocida de un error de commander, si es eso. */
function unknownOptionOf(error: CommanderError): string | undefined {
  return error.code === 'commander.unknownOption' ? /unknown option '([^']+)'/.exec(error.message)?.[1] : undefined;
}

/** El comando y sus ancestros, desde el programa. */
function commandChain(command: Command): Command[] {
  const chain: Command[] = [];

  for (let current: Command | null = command; current; current = current.parent) {
    chain.unshift(current);
  }

  return chain;
}

/** `config establecer`: los nombres desde el programa hasta el comando. */
export function commandNames(command: Command): string[] {
  return commandChain(command)
    .slice(1)
    .map((current) => current.name());
}

function isWritableValue(value: unknown): value is number | string {
  return typeof value === 'string' || typeof value === 'number';
}

/** Una opción que vino de la línea de comandos, como se volvería a escribir: `--json`, `--pv 2`. */
function optionArguments(command: Command, option: Option): string[] {
  const flag = option.long ?? option.short;
  const name = option.attributeName();

  if (!flag || command.getOptionValueSource(name) !== 'cli') {
    return [];
  }

  const value: unknown = command.getOptionValue(name);

  if (typeof value === 'boolean') {
    return [flag];
  }

  return (Array.isArray(value) ? value : [value]).filter(isWritableValue).flatMap((item) => [flag, String(item)]);
}

/** Los flags que se usaron, del programa al comando: van antes del `--`. */
function usedFlags(command: Command): string[] {
  return commandChain(command).flatMap((current) =>
    current.options.flatMap((option) => optionArguments(current, option)),
  );
}

/** Los nombres de esos flags, sin lo que se les pasó. */
export function usedFlagNames(command: Command): string[] {
  return commandChain(command).flatMap((current) =>
    current.options
      .filter((option) => current.getOptionValueSource(option.attributeName()) === 'cli')
      .map((option) => option.long ?? option.short ?? ''),
  );
}

/**
 * `arcli config establecer --json -- cuenta <CBU> -Ventas.sa`: el comando con sus flags y `--` antes de los valores.
 * En Windows va `'--'`: PowerShell se queda con un `--` sin comillas al llamar al script que instala npm.
 */
function commandWithValues(command: Command): string {
  const { platform } = process;
  const separator = platform === 'win32' ? "'--'" : '--';
  const before = formatShellCommand(['arcli', ...commandNames(command), ...usedFlags(command)], platform);

  return [before, separator, formatShellCommand(command.args, platform)].filter(Boolean).join(' ');
}

/**
 * Una opción desconocida de un solo guion en un comando que lleva argumentos (`-Ventas.sa` como alias) puede ser un
 * valor: la sugerencia lo dice con el comando armado y, por si era un flag mal escrito, manda a la ayuda del comando.
 */
function valuesSuggestion(command: Command, flag: string): string | undefined {
  if (flag.startsWith('--') || command.registeredArguments.length === 0) {
    return undefined;
  }

  const help = ['arcli', ...commandNames(command), '--ayuda'].join(' ');

  return `Si \`${flag}\` es un valor, poné \`--\` antes de los valores: \`${commandWithValues(command)}\`. Si es una opción, mirá \`${help}\`.`;
}

const EMAIL_SETUP_SUGGESTION =
  'Para que ARCLI te la pida y arme el archivo, corré `arcli email configurar`, sin nada más.';

/**
 * Donde alguien puede escribir por error la contraseña del email o pegar una clave privada, y qué decirle. Es la única
 * lista.
 */
const SECRET_ARGUMENTS: ReadonlyArray<{
  readonly matches: (names: string, args: readonly string[]) => boolean;
  readonly message: string;
  readonly suggestion: string;
}> = [
  {
    // También sin terminar de escribir la clave, como `email.clave` o `email.contraseña`.
    matches: (names, args) =>
      names === 'config establecer' && args.some((arg) => /^\s*email\.(?:clave|contra|pass)/i.test(arg)),
    message: 'En `email.claveArchivo` va solo la ruta de un archivo que tiene la contraseña, no la contraseña.',
    suggestion: EMAIL_SETUP_SUGGESTION,
  },
  {
    matches: (names) => names === 'email configurar',
    message: '`arcli email configurar` va solo: la contraseña la pide después, sin mostrarla.',
    suggestion: EMAIL_SETUP_SUGGESTION,
  },
  {
    // Por lo que se pegó y no por la clave: puede ir antes, pegada con `=` o sin `establecer`.
    matches: (names, args) => /^(?:config|certificado)\b/.test(names) && args.some(looksLikePastedPem),
    ...PASTED_PEM,
  },
];

/**
 * El error de uso de un comando donde pudo quedar escrito un secreto: no repite nada de lo que se escribió, que es lo
 * que hacen los de commander y la sugerencia de `--`.
 */
function secretSafeError(command: Command, code: string): CommanderError | undefined {
  const names = commandNames(command).join(' ');
  const found = SECRET_ARGUMENTS.find(({ matches }) => matches(names, command.args));

  return found && new UsageErrorWithSuggestion(code, found.message, found.suggestion);
}

/**
 * Lo que hace ARCLI cuando commander corta en `command`: el `-V` exacto muestra la versión y una opción desconocida
 * que puede ser un valor lleva su sugerencia. Como el default de commander, no tira por `executeSubCommandAsync`.
 *
 * @internal Exportado para los tests.
 */
export function handleCommanderExit(program: Command, command: Command, error: CommanderError): void {
  if (error.code === 'commander.executeSubCommandAsync') {
    return;
  }

  const safeError = isCommanderUsageError(error) ? secretSafeError(command, error.code) : undefined;

  if (safeError) {
    throw safeError;
  }

  const flag = unknownOptionOf(error);

  if (flag !== undefined && flag === findVersionOption(program)?.short) {
    const version = program.version() ?? '';

    process.stdout.write(`${version}\n`);
    throw new CommanderError(0, 'commander.version', version);
  }

  const suggestion = flag === undefined ? undefined : valuesSuggestion(command, flag);

  throw suggestion === undefined ? error : new UsageErrorWithSuggestion(error.code, error.message, suggestion);
}

/**
 * Cada comando corta con `handleCommanderExit`, que necesita saber cuál falló: commander no se lo pasa al callback de
 * `exitOverride`, así que cada uno lleva el suyo. Va después de registrar todos los comandos.
 */
export function configureCommandExits(program: Command): void {
  const walk = (command: Command): void => {
    command.exitOverride((error) => handleCommanderExit(program, command, error));
    command.commands.forEach(walk);
  };

  walk(program);
}

/**
 * Commander tira los errores de uso en vez de cortar el proceso, para que `index.ts` los maneje como el resto: los
 * escribe `reportCliError`, en panel o en JSON, y commander se calla.
 * Va antes de registrar los comandos: los subcomandos copian esta config al crearse.
 */
export function configureUsageErrors(program: Command): void {
  let failing = false;

  program.exitOverride();

  program.configureOutput({
    outputError: () => {
      failing = true;
    },
    writeErr: (text) => {
      // Despues de un error no se escribe nada mas (ni una pista de la ayuda): la sugerencia del panel ya la da.
      if (!failing) {
        process.stderr.write(text);
      }
    },
  });
}
