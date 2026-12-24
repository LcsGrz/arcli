import type { Command } from 'commander';

import { integerOption } from './option-parsers';

/** Las opciones comunes de `ultimos`, `consultar` y `pdf generar`: el punto de venta y `--arca`. */
export interface VoucherQueryOptions {
  readonly arca?: boolean;
  readonly pv?: number;
  readonly puntoVenta?: number;
}

export function addPointOfSaleOptions(command: Command): Command {
  return command
    .option('--pv <numero>', 'punto de venta; por defecto el de la config', integerOption('--pv'))
    .option('--punto-venta <numero>', 'punto de venta; por defecto el de la config', integerOption('--punto-venta'))
    .option('--arca', 'consultar en ARCA aunque esté guardado en esta computadora');
}
