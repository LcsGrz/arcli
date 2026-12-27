import type { PriceDirection } from '../modules/items/item-prices';

import { compactList, section } from './help-format';

/** La ayuda de `arcli items` y sus subcomandos. */

const helpOf = (sections: ReadonlyArray<readonly [title: string, lines: readonly string[]]>): string =>
  ['', ...sections.flatMap(([title, lines]) => [section(title, compactList(lines)), ''])].join('\n');

export const createItemsHelp = (): string =>
  helpOf([
    [
      'Para qué sirve',
      [
        'Guardar una vez lo que vendés siempre: descripción, precio final (con IVA incluido), unidad y moneda.',
        'Subir o bajar todos los precios juntos, o algunos. Funciona sin certificado ni conexión.',
      ],
    ],
    [
      'Ejemplos',
      [
        'arcli items',
        'arcli items remera',
        'arcli items agregar "Remera lisa" --precio 15000 --alias remera',
        'arcli items ver remera',
        'arcli items editar remera --precio 16500',
        'arcli items aumentar 10 --redondear 100',
        'arcli items reducir 5 remera',
        'arcli items eliminar remera',
        'arcli items --exportar items.xlsx',
      ],
    ],
    [
      'Dónde quedan',
      [
        'En la carpeta de datos de ARCLI, en la misma base que tus clientes: arcli datos te dice dónde.',
        'Cambiar o eliminar un ítem no cambia lo emitido.',
      ],
    ],
  ]);

export const createItemsAddHelp = (): string =>
  helpOf([
    [
      'Ejemplos',
      [
        'arcli items agregar "Remera lisa" --precio 15000 --alias remera',
        'arcli items agregar "Yerba suelta" --precio "4.500,50" --unidad kg --codigo YER-1',
        'arcli items agregar "Hora de consultoría" --precio 60 --moneda USD --unidad hora --alias consultoria',
      ],
    ],
  ]);

export const createItemsEditHelp = (): string =>
  helpOf([
    [
      'Ejemplos',
      [
        'arcli items editar remera --precio 16500',
        'arcli items editar remera --descripcion "Remera lisa de algodón" --sin-codigo',
      ],
    ],
  ]);

export const createItemPricesHelp = (direction: PriceDirection): string =>
  helpOf([
    [
      'Cuáles cambian',
      [
        'Sin nombrar ninguno, todos los que están en pesos. Los de otra moneda, con --moneda.',
        'Si nombrás algunos, esos, sin importar la moneda.',
        'Se guardan todos o ninguno.',
      ],
    ],
    [
      'Ejemplos',
      [
        `arcli items ${direction} 10`,
        `arcli items ${direction} "8,3" --redondear 100`,
        `arcli items ${direction} 5 remera "Yerba suelta"`,
        `arcli items ${direction} 3 --moneda USD --confirmar`,
      ],
    ],
  ]);
