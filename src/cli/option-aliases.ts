import type { Command, Option } from 'commander';

import { InputValidationError } from '../lib/errors/app-error';

/**
 * Cada alias y su flag largo: el mismo dato con dos nombres. Si un comando declara los dos y se pasan juntos, valen
 * solo si traen el mismo valor. Un alias nuevo se suma acá (lo controla un test).
 *
 * @internal Exportado para ese test.
 */
export const OPTION_ALIASES: Readonly<Record<string, string>> = {
  '--asociado-punto-venta': '--apv',
  '--cfinal': '--consumidor-final',
  '--cm': '--cotizacion-moneda',
  '--cv': '--condicion-venta',
  '--ir': '--iva-receptor',
  '--mda': '--moneda',
  '--pd': '--periodo-desde',
  '--pdf': '--exportar-pdf',
  '--ph': '--periodo-hasta',
  '--pv': '--punto-venta',
  '--sd': '--servicio-desde',
  '--sh': '--servicio-hasta',
  '--vto': '--vencimiento',
};

function findOption(command: Command, flag: string): Option | undefined {
  return command.options.find((option) => option.long === flag);
}

function describeValue(value: unknown): string {
  return typeof value === 'string' ? `"${value}"` : String(value);
}

/**
 * Un alias y su flag largo, con lo que trajo cada uno: si los dos vinieron con valores distintos, el error de entrada
 * que los nombra. Con el mismo valor, o con uno solo, no hace nada.
 */
export function assertSameAliasValue(long: string, alias: string, longValue: unknown, aliasValue: unknown): void {
  if (longValue !== undefined && aliasValue !== undefined && longValue !== aliasValue) {
    throw new InputValidationError(
      `\`${long}\` y \`${alias}\` son el mismo dato y llegaron con valores distintos (${describeValue(longValue)} y ${describeValue(aliasValue)}): dejá uno.`,
    );
  }
}

/**
 * `--ir` lo controla `resolveIvaReceptorFlags` con este mismo error: en su orden entre los otros flags de IVA y con el
 * campo que le suma `arcli clientes`.
 */
const CHECKED_BY_THEIR_PARSER: ReadonlySet<string> = new Set(['--ir']);

/** Tira el error si un alias y su flag largo traen valores distintos. */
function checkOptionAliases(command: Command): void {
  for (const [alias, long] of Object.entries(OPTION_ALIASES)) {
    const aliasOption = findOption(command, alias);
    const longOption = findOption(command, long);

    if (!aliasOption || !longOption || CHECKED_BY_THEIR_PARSER.has(alias)) {
      continue;
    }

    assertSameAliasValue(
      long,
      alias,
      command.getOptionValue(longOption.attributeName()),
      command.getOptionValue(aliasOption.attributeName()),
    );
  }
}

/** Antes de cada comando, igual en todos: un alias y su flag largo juntos con valores distintos son un error de entrada. */
export function rejectConflictingAliases(program: Command): void {
  program.hook('preAction', (_thisCommand, actionCommand) => {
    checkOptionAliases(actionCommand);
  });
}
