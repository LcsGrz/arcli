import type { Command, HelpContext } from 'commander';
import type { EventEmitter } from 'node:events';

import { stripAnsi, writeTerminalJson } from '../ui';

/** Un argumento posicional en la ayuda JSON. */
interface JsonHelpArgument {
  readonly descripcion: string;
  readonly nombre: string;
  readonly obligatorio: boolean;
}

/** `arcli fc --json --ayuda`: lo mismo que la ayuda en texto, para un script. */
interface JsonHelp {
  readonly argumentos: readonly JsonHelpArgument[];
  readonly comando: string;
  readonly comandos: ReadonlyArray<{ readonly descripcion: string; readonly nombre: string }>;
  readonly descripcion: string;
  /** Lo que la ayuda en texto muestra después de las opciones (reglas y ejemplos), sin colores; `null` si no hay. */
  readonly detalle: string | null;
  readonly opciones: ReadonlyArray<{ readonly descripcion: string; readonly flags: string }>;
  readonly uso: string;
}

function commandPath(command: Command): string {
  const names: string[] = [];

  for (let current: Command | null = command; current; current = current.parent) {
    names.unshift(current.name());
  }

  return names.join(' ');
}

/**
 * Lo que la ayuda en texto escribe después de las opciones (`addHelpText('after')` del comando y `afterAll` suyo y de
 * los de arriba), en el mismo orden. Commander lo emite como evento (`Command` es un `EventEmitter`, aunque sus tipos
 * no lo digan).
 */
function afterHelpText(command: Command): string | null {
  const chunks: string[] = [];
  const context = { command, error: false, write: (text: string) => chunks.push(text) };

  (command as unknown as EventEmitter).emit('afterHelp', context);

  for (let current: Command | null = command; current; current = current.parent) {
    (current as unknown as EventEmitter).emit('afterAllHelp', context);
  }

  const text = stripAnsi(chunks.join('')).trim();

  return text === '' ? null : text;
}

function describeCommandHelp(command: Command): JsonHelp {
  const helper = command.createHelp();

  return {
    argumentos: helper.visibleArguments(command).map((argument) => ({
      descripcion: helper.argumentDescription(argument),
      nombre: argument.name(),
      obligatorio: argument.required,
    })),
    comando: commandPath(command),
    comandos: helper.visibleCommands(command).map((subcommand) => ({
      descripcion: helper.subcommandDescription(subcommand),
      nombre: subcommand.name(),
    })),
    descripcion: helper.commandDescription(command),
    detalle: afterHelpText(command),
    opciones: helper.visibleOptions(command).map((option) => ({
      descripcion: helper.optionDescription(option),
      flags: option.flags,
    })),
    uso: helper.commandUsage(command),
  };
}

/**
 * `--json` en la línea, antes de `--`. No alcanza con las opciones parseadas: commander deja de leerlas después de
 * `--ayuda`. `rawArgs` (lo que recibió `parse`) existe en commander pero no está en sus tipos.
 */
function asksForJson(command: Command): boolean {
  let root = command;

  while (root.parent) {
    root = root.parent;
  }

  const args = ((root as Command & { readonly rawArgs?: readonly string[] }).rawArgs ?? []).slice(2);
  const end = args.indexOf('--');

  return (end === -1 ? args : args.slice(0, end)).includes('--json');
}

/**
 * Con `--json`, la ayuda pedida (`--ayuda` o `ayuda`) sale en JSON por stdout, como el resto de la salida. La que
 * acompaña un error de uso sigue en texto: el error ya sale en JSON por su lado. Va después de registrar los comandos.
 */
export function enableJsonHelp(command: Command): void {
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- la firma vieja es la otra, con un callback
  const textHelp = command.outputHelp.bind(command) as (contextOptions?: HelpContext) => void;
  const outputHelp = (contextOptions?: HelpContext): void => {
    if (contextOptions?.error === true || !asksForJson(command)) {
      textHelp(contextOptions);

      return;
    }

    writeTerminalJson(describeCommandHelp(command));
  };

  // eslint-disable-next-line @typescript-eslint/no-deprecated -- el callback deprecado (`outputHelp(cb)`) no se usa
  command.outputHelp = outputHelp as Command['outputHelp'];

  command.commands.forEach(enableJsonHelp);
}
