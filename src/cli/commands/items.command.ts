import type { Command } from 'commander';

import type { PriceDirection } from '../../modules/items/item-prices';
import { type ExportOptions, registerExportOptions, rejectExportInSubcommands } from '../export-options';
import { registerJsonOption } from '../global-options';
import { configureSpanishHelp } from '../help';
import { createItemPricesHelp, createItemsAddHelp, createItemsEditHelp, createItemsHelp } from '../items-help';

import type { OptionValues } from './option-values';

/** Interno: `arcli mcp` guarda con él los precios que la persona vio y confirmó en su cuadro. No se usa a mano. */
export const SAVE_SEEN_PRICES_COMMAND = '__guardar-precios';

const ITEM_ARGUMENT = 'el ítem: su alias, su descripción o su id';

/** Cuáles y cómo se redondea, igual en `aumentar` y `reducir`. */
const registerPriceOptions = (command: Command): Command =>
  registerJsonOption(command)
    .option('--moneda <codigo>', 'sin nombrar ítems, los de esta moneda; pesos por defecto')
    .option('--redondear <numero>', 'llevar cada precio al múltiplo más cercano: 100 da 16.200 en vez de 16.245');

/** Los datos de un ítem que `agregar` y `editar` reciben con los mismos flags. */
const registerItemOptions = (command: Command): Command =>
  command
    .option('--precio <numero>', 'el precio final, con IVA incluido: "15.000" o "1.500,50"')
    .option('--alias <texto>', 'nombre corto para encontrarlo (`remera`). No puede ser solo números')
    .option('--unidad <texto>', 'por qué unidad es el precio (kg, hora, m²…); unidad si no se dice otra')
    .option('--moneda <codigo>', 'la moneda del precio: código ISO (ARS, USD) o de ARCA (PES, DOL); pesos por defecto')
    .option('--codigo <texto>', 'el código del producto, para el PDF');

export function registerItemsCommand(program: Command): void {
  const itemsCommand = registerJsonOption(
    registerExportOptions(
      program
        .command('items')
        .argument('[texto]', 'buscar por descripción, alias o código')
        .description(
          'lo que vendés siempre, con su precio: listar, ver, agregar, editar, eliminar, exportar y cambiar precios',
        ),
    ),
  )
    .addHelpText('after', createItemsHelp())
    .action(async (text: string | undefined, options: ExportOptions, command: Command) =>
      (await import('./items.action')).listItems(text, options, command),
    );

  configureSpanishHelp(itemsCommand);
  rejectExportInSubcommands(itemsCommand);

  const viewCommand = registerJsonOption(
    itemsCommand.command('ver').argument('<item>', ITEM_ARGUMENT).description('la ficha de un ítem'),
  ).action(async (ref: string, _options: unknown, command: Command) =>
    (await import('./items.action')).viewItem(ref, command),
  );

  configureSpanishHelp(viewCommand);

  const addCommand = registerJsonOption(
    registerItemOptions(
      itemsCommand
        .command('agregar')
        .argument('<descripcion>', 'cómo sale en el comprobante')
        .description('guardar un ítem con su precio'),
    ),
  )
    .addHelpText('after', createItemsAddHelp())
    .action(async (description: string, options: OptionValues, command: Command) =>
      (await import('./items.action')).addItemCommand(description, options, command),
    );

  configureSpanishHelp(addCommand);

  const editCommand = registerJsonOption(
    registerItemOptions(
      itemsCommand
        .command('editar')
        .argument('<item>', ITEM_ARGUMENT)
        .description('cambiar solo los datos que pases; --sin-<dato> lo vacía')
        .option('--descripcion <texto>', 'cómo sale en el comprobante'),
    )
      .option('--sin-alias', 'sacarle el alias (se lo encuentra por su descripción)')
      .option('--sin-codigo', 'vaciar el código'),
  )
    .addHelpText('after', createItemsEditHelp())
    .action(async (ref: string, options: OptionValues, command: Command) =>
      (await import('./items.action')).editItemCommand(ref, options, command),
    );

  configureSpanishHelp(editCommand);

  const removeCommand = registerJsonOption(
    itemsCommand
      .command('eliminar')
      .argument('<item>', ITEM_ARGUMENT)
      .description('eliminar un ítem; lo emitido no cambia'),
  )
    .option('--confirmar', 'eliminar sin preguntar (sin terminal o con --json, hace falta)')
    .action(async (ref: string, options: OptionValues, command: Command) =>
      (await import('./items.action')).removeItemCommand(ref, options, command),
    );

  configureSpanishHelp(removeCommand);

  for (const direction of ['aumentar', 'reducir'] as const) {
    const pricesCommand = registerPriceOptions(
      itemsCommand
        .command(direction)
        .argument('<porcentaje>', 'cuánto: 10 o "8,3"')
        .argument('[items...]', 'cuáles, por alias, descripción o id; sin ninguno, todos los de una moneda')
        .description(`${direction} los precios en un porcentaje; muestra antes y después, y pregunta`),
    )
      .option('--confirmar', 'cambiarlos sin preguntar (sin terminal o con --json, hace falta)')
      .addHelpText('after', createItemPricesHelp(direction))
      .action(async (percentage: string, refs: readonly string[], options: OptionValues, command: Command) =>
        (await import('./items.action')).changeItemPrices({ direction, percentage, refs }, options, command),
      );

    configureSpanishHelp(pricesCommand);
  }

  registerPriceOptions(
    itemsCommand
      .command(SAVE_SEEN_PRICES_COMMAND, { hidden: true })
      .argument('<huella>', 'la de los precios que se vieron')
      .argument('<sentido>', 'aumentar o reducir')
      .argument('<porcentaje>')
      .argument('[items...]')
      .description('interno: guardar los precios ya confirmados, si siguen siendo los que se vieron'),
  ).action(
    async (
      fingerprint: string,
      direction: PriceDirection,
      percentage: string,
      refs: readonly string[],
      options: OptionValues,
      command: Command,
    ) =>
      (await import('./items.action')).saveSeenItemPrices(
        fingerprint,
        { direction, percentage, refs },
        options,
        command,
      ),
  );
}
