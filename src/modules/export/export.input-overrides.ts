import { isSameCurrency } from '../billing/currency-codes';

import type { ExportJsonInput } from './export.json-input';
import { type ExportVoucherKind, isExportNote } from './export.kinds';
import { isSameExportClient, isSameExportCountry, isSameExportIncoterm } from './export.same';
import { DEFAULT_EXPORT_CURRENCY_CODE } from './export.types';

interface Levels {
  /** Los valores habituales del cliente guardado del exterior (`exportHabitualOf`). */
  readonly client?: ExportJsonInput;
  readonly file: ExportJsonInput;
  readonly flags: ExportJsonInput;
  readonly voucherKind: ExportVoucherKind;
}

type FileKey = keyof ExportJsonInput;

/** El flag dice otra cosa que el archivo; lo que el archivo no trae no contradice nada. */
function changes(
  { file, flags }: Levels,
  key: 'incoterm' | 'paisDestino',
  isSame: (flag: string, file: string) => boolean,
): boolean {
  const [flag, value] = [flags[key], file[key]];

  return flag !== undefined && value !== undefined && !isSame(String(flag), String(value));
}

/**
 * El nombre del receptor, por cualquiera de sus dos claves (`receptorNombre`, o `cliente` como nombre hasta la 3.0):
 * uno distinto en el flag que en el archivo cambia a quién, también si cada uno lo dice con una clave distinta.
 */
function changesClientName({ file, flags }: Levels): boolean {
  const flag = flags.receptorNombre ?? flags.cliente;
  const value = file.receptorNombre ?? file.cliente;

  return flag !== undefined && value !== undefined && !isSameExportClient(flag, value);
}

/**
 * La cotizacion del archivo es de su moneda. Si no la dice, en la factura es la de la E por defecto; en una nota sale
 * del asociado, asi que no se sabe y no va. La moneda habitual del cliente guardado cuenta como un flag si el archivo
 * no dice la suya (si la dice, gana a la habitual).
 */
function changesRateCurrency({ client, file, flags, voucherKind }: Levels): boolean {
  const currency = flags.codigoMoneda ?? (file.codigoMoneda === undefined ? client?.codigoMoneda : undefined);

  if (currency === undefined) {
    return false;
  }

  const fileCurrency = file.codigoMoneda || (isExportNote(voucherKind) ? undefined : DEFAULT_EXPORT_CURRENCY_CODE);

  return fileCurrency === undefined || !isSameCurrency(currency, fileCurrency);
}

/** Que flag hace que cada dato del archivo no vaya. */
const DISCARDS: ReadonlyArray<readonly [when: (levels: Levels) => boolean, keys: readonly FileKey[]]> = [
  [changesRateCurrency, ['cotizacionMoneda']],
  [({ flags }) => flags.mismaMoneda === true, ['cotizacionMoneda']],
  [({ flags }) => flags.cotizacionMoneda !== undefined, ['mismaMoneda']],
  [(levels) => changes(levels, 'paisDestino', isSameExportCountry), ['cuitPais']],
  [changesClientName, ['domicilioCliente', 'idImpositivo', 'receptorDomicilio']],
  [(levels) => changes(levels, 'incoterm', isSameExportIncoterm), ['descripcionIncoterm']],
  // `--item` reemplaza los items del archivo: su total era el de esos items. Sin el, el total es la suma de los del flag
  // (EXPO-14); un `-m` por flag se sigue comparando con ella.
  [({ flags }) => flags.items !== undefined, ['montoTotal', 'monto']],
];

/**
 * Como en A, B y C: un flag que cambia a quien, que comprobante o que moneda descarta del archivo los datos que
 * dependian del valor anterior. Los del comprobante asociado se deciden al mezclarlo.
 */
export function discardExportOverridden<T extends Levels>(levels: T): T {
  const discarded = new Set(DISCARDS.flatMap(([when, keys]) => (when(levels) ? keys : [])));
  const file = Object.fromEntries(
    Object.entries(levels.file).filter(([key]) => !discarded.has(key as FileKey)),
  ) as ExportJsonInput;

  return { ...levels, file };
}
