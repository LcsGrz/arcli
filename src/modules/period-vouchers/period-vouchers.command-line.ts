import { formatShellCommand } from '../../lib/shell/shell-argument';
import type { ArcliEnvironment } from '../config/config.schemas';
import { voucherShortcut } from '../vouchers/voucher-fetch-command';

import type { PeriodRangeInput } from './period-vouchers.range';

/** Lo que se eligió en el asistente, para escribirlo como `arcli comprobantes`. */
export interface PeriodVouchersCommand extends PeriodRangeInput {
  readonly cliente?: string;
  /** Solo si no es el de la config: así va a la misma base. */
  readonly environment?: ArcliEnvironment;
  readonly exportar?: string;
  readonly puntoVenta?: number;
  readonly reemplazar?: boolean;
  /** El código de ARCA. */
  readonly tipo?: number;
}

export function buildPeriodVouchersCommand(
  { cliente, desde, environment, exportar, hasta, periodo, puntoVenta, reemplazar, tipo }: PeriodVouchersCommand,
  platform: NodeJS.Platform,
): string {
  const flag = (name: string, value: string | number | undefined) => (value === undefined ? [] : [name, String(value)]);

  return formatShellCommand(
    [
      'arcli',
      'comprobantes',
      ...(tipo === undefined ? [] : [voucherShortcut(tipo)]),
      ...flag('--periodo', periodo),
      ...flag('--desde', desde),
      ...flag('--hasta', hasta),
      ...flag('--pv', puntoVenta),
      ...flag('--cliente', cliente),
      ...flag('--exportar', exportar),
      ...(reemplazar ? ['--reemplazar'] : []),
      ...(environment === undefined ? [] : [`--${environment}`]),
    ],
    platform,
  );
}
