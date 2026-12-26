import type { Command } from 'commander';

import { COMPLETE_COMMAND } from '../modules/completion/shell-scripts';

import { selectIssuer } from './config-service';

/** Los que no usan la config de un CUIT, solo la de quien usa ARCLI o ninguna. */
const COMMANDS_WITHOUT_ISSUER: ReadonlySet<string> = new Set([
  COMPLETE_COMMAND,
  'acceso-directo',
  'completado',
  'ejemplos',
  'storybook',
  'temas',
]);

const ISSUER_FLAG = '--emisor';

const ownsFlag = (command: Command): boolean => command.options.some(({ long }) => long === ISSUER_FLAG);

/** El `--emisor` de antes del comando (`takeLeadingIssuer`): vale para esta corrida. */
let leadingIssuer: string | undefined;

/**
 * `--emisor <alias|CUIT>` en cada comando que usa la config de un CUIT; sus subcomandos lo aceptan porque lo lee el de
 * arriba. No lo declara el programa, como las demás opciones globales: commander se lo sacaría a `constatar`, donde es
 * el CUIT de quien emitió el comprobante. Ahí el propio se elige antes del comando o con `ARCLI_EMISOR`.
 */
export function registerIssuerOption(program: Command): void {
  const constatar = program.commands.filter(ownsFlag);

  for (const command of program.commands) {
    if (!constatar.includes(command) && !COMMANDS_WITHOUT_ISSUER.has(command.name())) {
      command.option(
        '--emisor <alias|CUIT>',
        'con cuál de tus CUIT trabajar en esta ejecución; sin él, el que está en uso',
      );
    }
  }

  program.hook('preAction', (_thisCommand, actionCommand) => {
    const { emisor } = constatar.includes(actionCommand)
      ? {}
      : actionCommand.optsWithGlobals<{ readonly emisor?: string }>();

    // Vacía, la variable es como si no estuviera; el flag vacío no encuentra a ninguno.
    selectIssuer(emisor ?? leadingIssuer ?? (process.env.ARCLI_EMISOR?.trim() || undefined));
  });
}

/**
 * `arcli --emisor estudio fa …`: saca el flag de antes del comando, para que commander no lo busque en el programa, y lo
 * deja elegido. El que va después del comando queda como está.
 */
export function takeLeadingIssuer(argv: readonly string[]): string[] {
  const command = argv.findIndex((arg, index) => index >= 2 && !arg.startsWith('-') && argv[index - 1] !== ISSUER_FLAG);
  const end = command === -1 ? argv.length : command;
  const rest = [...argv.slice(0, 2)];

  leadingIssuer = undefined;

  for (let index = 2; index < end; index += 1) {
    const arg = argv[index] ?? '';
    const next = argv[index + 1];

    if (arg.startsWith(`${ISSUER_FLAG}=`)) {
      leadingIssuer = arg.slice(ISSUER_FLAG.length + 1);
    } else if (arg === ISSUER_FLAG && next !== undefined) {
      leadingIssuer = next;
      index += 1;
    } else {
      rest.push(arg);
    }
  }

  return [...rest, ...argv.slice(end)];
}
