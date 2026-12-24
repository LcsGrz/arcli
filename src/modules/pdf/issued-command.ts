import type { ArcliEnvironment } from '../config/config.schemas';

/** Un comprobante emitido, para nombrarlo en un comando que lo busca después (`pdf generar`, `email enviar`). */
export interface IssuedVoucherRef {
  readonly environment: ArcliEnvironment;
  readonly number: number | null | undefined;
  readonly pointOfSale: number;
  readonly shortcut: string;
}

/**
 * El comando que hace algo con ese comprobante, con los `flags` propios al final: si se copia cortado, no apunta a otro.
 * Sin número no hay comando que dar.
 */
export function issuedVoucherCommand(
  command: string,
  { environment, number, pointOfSale, shortcut }: IssuedVoucherRef,
  flags: readonly string[] = [],
): string | undefined {
  return number
    ? ['arcli', command, shortcut, number, '--pv', pointOfSale, `--${environment}`, ...flags].join(' ')
    : undefined;
}
