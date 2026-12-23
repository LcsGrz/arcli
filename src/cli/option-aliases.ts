import type { Command, Option } from 'commander';

import type { DateInputRole } from '../lib/dates/date-input-text';
import { parseDateInputAsArcaDate } from '../lib/dates/relative-date';
import { InputValidationError } from '../lib/errors/app-error';
import { toArcaCurrencyCode } from '../modules/catalog/currency-codes';
import { formatSaleCondition } from '../modules/catalog/sale-condition';
import { systemClock } from '../services/time/system-clock';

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

/** Una fecha como la usa el comando (`hoy` y la de hoy son la misma); si no se lee, el texto: el error lo da el comando. */
function resolvedDate(role: DateInputRole): (value: string) => string {
  return (value) => {
    try {
      return parseDateInputAsArcaDate(value, role, systemClock.now());
    } catch {
      return value.trim();
    }
  };
}

/**
 * Cómo usa el comando el valor de cada flag largo, para comparar el dato y no cómo se escribió: `usd` y `USD`, `hoy` y
 * la fecha de hoy. Los números ya llegan parseados; los que no están acá se comparan tal cual.
 */
const SAME_VALUE: Readonly<Record<string, (value: string) => unknown>> = {
  '--condicion-venta': (value) => formatSaleCondition(value) ?? value,
  '--iva-receptor': (value) => value.trim().toLowerCase(),
  '--moneda': toArcaCurrencyCode,
  '--periodo-desde': resolvedDate('from'),
  '--periodo-hasta': resolvedDate('to'),
  '--servicio-desde': resolvedDate('from'),
  '--servicio-hasta': resolvedDate('to'),
  '--vencimiento': resolvedDate('day'),
};

function normalized(long: string, value: unknown): unknown {
  const normalize = SAME_VALUE[long];

  return normalize && typeof value === 'string' ? normalize(value) : value;
}

function findOption(command: Command, flag: string): Option | undefined {
  return command.options.find((option) => option.long === flag);
}

function describeValue(value: unknown): string {
  return typeof value === 'string' ? `"${value}"` : String(value);
}

/**
 * Un alias y su flag largo, con lo que trajo cada uno: si los dos vinieron con valores distintos, el error de entrada
 * que los nombra. Con el mismo valor (aunque escrito de otra forma, ver `SAME_VALUE`), o con uno solo, no hace nada.
 */
export function assertSameAliasValue(long: string, alias: string, longValue: unknown, aliasValue: unknown): void {
  if (
    longValue !== undefined &&
    aliasValue !== undefined &&
    normalized(long, longValue) !== normalized(long, aliasValue)
  ) {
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
