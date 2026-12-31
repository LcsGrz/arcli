import type { Command } from 'commander';

import { registerQueryOptions } from '../global-options';
import { addPointOfSaleOptions, type VoucherQueryOptions } from '../voucher-query-options';

/** Lo de un comprobante ya emitido y su PDF, igual en `pdf generar` y `email enviar`. */
export interface IssuedPdfOptions extends VoucherQueryOptions {
  readonly condicionVenta?: string;
  readonly cv?: string;
  readonly descripcion?: string;
  readonly receptorDomicilio?: string;
  readonly receptorNombre?: string;
}

/** Qué comprobante es y lo que va solo en su PDF. */
export function addIssuedPdfOptions(command: Command): Command {
  const withOptions = addPointOfSaleOptions(
    command
      .argument('<tipo>', 'atajo del comprobante (fb, fc, nca, fe…) o su código de ARCA (6, 11, 51…)')
      .argument('<numero>', 'número del comprobante'),
  )
    .option('--descripcion <texto>', 'detalle del comprobante en el PDF; por defecto el guardado o "Según detalle"')
    .option(
      '--condicion-venta <tipo>',
      'condición de venta en el PDF, salvo en la E; por defecto la guardada o la de la config (alias: --cv)',
    )
    .option('--cv <tipo>', 'alias de --condicion-venta')
    .option('--receptor-nombre <texto>', 'nombre o razón social del receptor en el PDF; por defecto el guardado')
    .option('--receptor-domicilio <texto>', 'domicilio del receptor en el PDF; por defecto el guardado');

  registerQueryOptions(withOptions);

  return withOptions;
}
