import type { Command } from 'commander';
import { describe, expect, it, vi } from 'vitest';

import { resolveIvaReceptorFlags } from '../commands/billing.command.shortcuts';
import { OPTION_ALIASES } from '../option-aliases';
import { createProgram } from '../program';

/** Corre el comando hasta su acción (sin llamar a ARCA: la acción se reemplaza) y devuelve el error, si hubo. */
async function parse(
  ...args: string[]
): Promise<{ readonly error?: unknown; readonly options?: Record<string, unknown> }> {
  const program = createProgram();
  let options: Record<string, unknown> | undefined;
  const stub = (command: Command): void => {
    command.action((...actionArgs: unknown[]) => {
      options = (actionArgs.at(-1) as Command).opts();
    });
    command.commands.forEach(stub);
  };

  program.commands.forEach(stub);
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

  try {
    await program.parseAsync(['node', 'arcli', ...args]);

    return { options };
  } catch (error) {
    return { error };
  } finally {
    vi.restoreAllMocks();
  }
}

/** Hoy en Argentina, como D/M/YYYY. */
function today(): string {
  const [day, month, year] = new Intl.DateTimeFormat('es-AR', {
    day: 'numeric',
    month: 'numeric',
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
  })
    .format(new Date())
    .split('/');

  return `${day}/${month}/${year}`;
}

function firstOfMonth(): string {
  return today().replace(/^\d+\//, '1/');
}

const allCommands = (command: Command): Command[] => [command, ...command.commands.flatMap(allCommands)];

describe('un alias y su flag largo juntos', () => {
  it.each([
    [['fc', '--punto-venta', '3', '--pv', '4'], '--punto-venta', '--pv'],
    [['factura', 'c', '--pv', '4', '--punto-venta', '3'], '--punto-venta', '--pv'],
    [['nce', '--pv', '4', '--punto-venta', '3'], '--punto-venta', '--pv'],
    [['fe', '--moneda', 'USD', '--mda', 'EUR'], '--moneda', '--mda'],
    [['nce', '--apv', '2', '--asociado-punto-venta', '3'], '--apv', '--asociado-punto-venta'],
    [['ultimos', 'fc', '--pv', '3', '--punto-venta', '4'], '--punto-venta', '--pv'],
    [['consultar', 'fc', '1', '--pv', '3', '--punto-venta', '4'], '--punto-venta', '--pv'],
    [['fc', '--vencimiento', 'hoy', '--vto', 'ayer'], '--vencimiento', '--vto'],
    [['nca', '--periodo-desde', '1/12', '--pd', '2/12'], '--periodo-desde', '--pd'],
    [['fc', '--condicion-venta', 'contado', '--cv', 'cheque'], '--condicion-venta', '--cv'],
    [['fe', '--cotizacion-moneda', '1000', '--cm', '1100'], '--cotizacion-moneda', '--cm'],
  ])('con valores distintos, %j es un error de entrada que nombra los dos', async (args, long, alias) => {
    const { error } = await parse(...args);

    expect(error).toMatchObject({ code: 'INPUT_VALIDATION_ERROR' });
    expect((error as Error).message).toContain(`\`${long}\` y \`${alias}\``);
  });

  it.each([
    [['fc', '--punto-venta', '3', '--pv', '3'], 'puntoVenta', 3],
    [['ultimos', 'fc', '--pv', '3', '--punto-venta', '3'], 'pv', 3],
    [['fa', '--iva-receptor', 'exento', '--ir', 'exento'], 'ivaReceptor', 'exento'],
    [['fe', '--moneda', 'USD', '--mda', 'USD'], 'moneda', 'USD'],
    [['fc', '--exportar-pdf', '--pdf'], 'pdf', true],
    // El mismo dato escrito de otra forma: como lo usa el comando.
    [['fe', '--mda', 'usd', '--moneda', 'USD'], 'mda', 'usd'],
    [['fc', '--moneda', 'DOL', '--mda', 'USD'], 'moneda', 'DOL'],
    [['fc', '--condicion-venta', 'Contado', '--cv', 'contado'], 'cv', 'contado'],
    [['fc', '--vto', 'hoy', '--vencimiento', today()], 'vto', 'hoy'],
    [['nca', '--pd', 'mes-actual', '--periodo-desde', firstOfMonth()], 'pd', 'mes-actual'],
  ])('con el mismo valor, %j vale', async (args, key, value) => {
    const { error, options } = await parse(...args);

    expect(error).toBeUndefined();
    expect(options?.[key]).toBe(value);
  });

  // `--ir` lo controla `resolveIvaReceptorFlags` (emisión y `clientes`), con el mismo error.
  it('--iva-receptor y --ir: con el mismo valor valen, con distintos el mismo error que el resto', () => {
    expect(resolveIvaReceptorFlags({ ir: 'exento', ivaReceptor: 'exento' })).toBe('exento');
    expect(resolveIvaReceptorFlags({ ir: 'Exento ', ivaReceptor: 'exento' })).toBe('exento');
    expect(() => resolveIvaReceptorFlags({ ir: 'exento', ivaReceptor: 'consumidor-final' })).toThrow(
      '`--iva-receptor` y `--ir` son el mismo dato y llegaron con valores distintos ("consumidor-final" y "exento"): dejá uno.',
    );
  });

  // Un alias nuevo tiene que entrar en la tabla, o volvería a ganar uno u otro según el comando.
  it('cada opción descrita como "alias de --x" está en la tabla', () => {
    const declared = new Map<string, string>();

    for (const command of allCommands(createProgram())) {
      for (const option of command.options) {
        const long = /^alias de (--[\w-]+)$/.exec(option.description)?.[1];

        if (option.long && long) {
          declared.set(option.long, long);
        }
      }
    }

    expect(declared.size).toBeGreaterThan(0);
    expect(Object.fromEntries(declared)).toEqual(
      Object.fromEntries([...declared.keys()].map((alias) => [alias, OPTION_ALIASES[alias]])),
    );
  });
});
