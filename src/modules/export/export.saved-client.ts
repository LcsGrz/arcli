import { AppError, InputValidationError } from '../../lib/errors/app-error';
import { upperFirst } from '../../lib/text/title-case';
import { clientCommandRef } from '../clients/client-rules';
import type { StoredClient } from '../clients/client-store';
import { describeUnreadableClientsForName } from '../clients/client-warnings.presenter';
import { type SavedClientLink, savedClientLink } from '../clients/saved-client';
import { LocalDataError } from '../local-data/local-data-error';

import type { ExportJsonInput } from './export.json-input';
import { type ExportVoucherKind, isExportNote } from './export.kinds';
import { isSameExportCountry } from './export.same';
import type { ExportSavedClientCountry } from './export.types';

/**
 * El cliente guardado en la E y la transición de `--cliente` (CLIENTES-1 PR 3, "La transición en la E", decidido el
 * 1/12 y el 3/12). Hasta la 3.0, `--cliente x` (o la clave `cliente`) es un cliente guardado si `x` lo es (alias,
 * documento o id); si no, el nombre del receptor, como antes, con aviso de deprecado que nombra `--receptor-nombre`.
 * Con la base de clientes ilegible no se puede saber: se toma como nombre, con el aviso de la base (P4 a). El nombre y
 * el domicilio pasan a `--receptor-nombre` y `--receptor-domicilio` (`receptorNombre`, `receptorDomicilio`), y
 * `--domicilio-cliente` (`domicilioCliente`) sigue andando con aviso.
 */

/** De dónde salió `cliente`: el flag gana al archivo. */
type Level = 'file' | 'flag';

/** Lo que es `--cliente x` en la E, ya buscado (`lookupExportSavedClient`). */
export type ExportSavedClient =
  | { readonly client: StoredClient; readonly from: Level; readonly kind: 'saved'; readonly ref: string }
  | { readonly from: Level; readonly kind: 'name'; readonly ref: string; readonly unreadable?: unknown };

function clientRefOf({ file, flags }: { readonly file: ExportJsonInput; readonly flags: ExportJsonInput }) {
  if (flags.cliente?.trim()) {
    return { from: 'flag' as const, ref: flags.cliente.trim() };
  }

  return file.cliente?.trim() ? { from: 'file' as const, ref: file.cliente.trim() } : undefined;
}

/**
 * Antes de armar la entrada de la E: si `--cliente` (o la clave `cliente`) es un cliente guardado. Uno que no está es
 * un nombre; una base que no se puede leer también, con su error para el aviso. Sin `cliente`, `undefined` y no lee la
 * base (leer tampoco la crea).
 */
export async function lookupExportSavedClient(options: {
  readonly file?: ExportJsonInput;
  readonly find: (ref: string) => Promise<StoredClient>;
  readonly flags?: ExportJsonInput;
}): Promise<ExportSavedClient | undefined> {
  const written = clientRefOf({ file: options.file ?? {}, flags: options.flags ?? {} });

  if (!written) {
    return undefined;
  }

  try {
    return { ...written, client: await options.find(written.ref), kind: 'saved' };
  } catch (error) {
    if (error instanceof AppError && error.code === 'CLIENT_NOT_FOUND') {
      return { ...written, kind: 'name' };
    }

    // Solo la base que no se puede leer: cualquier otro error sale como vino.
    if (error instanceof LocalDataError || (error instanceof AppError && error.code === 'LOCAL_DATA_ERROR')) {
      return { ...written, kind: 'name', unreadable: error };
    }

    throw error;
  }
}

/** Lo que el receptor de la E toma de lo escrito y del cliente guardado. */
export interface ExportReceiverFields {
  readonly clientAddress?: string;
  readonly clientCountryCuit?: number;
  readonly clientName?: string;
  readonly clientTaxId?: string;
  readonly destinationCountry?: string;
  readonly savedClient?: SavedClientLink;
  readonly savedClientCountry?: ExportSavedClientCountry;
  readonly warnings: readonly string[];
}

const NAME_KEYS: Readonly<Record<Level, { readonly client: string; readonly name: string }>> = {
  file: { client: 'la clave `cliente` de `--cargar`', name: '"receptorNombre"' },
  flag: { client: '`--cliente`', name: '`--receptor-nombre`' },
};

function deprecatedNameWarning(level: Level, name: string): string {
  return level === 'flag'
    ? `\`--cliente\` con un nombre está deprecado: usá \`--receptor-nombre "${name}"\` (en la 3.0, \`--cliente\` es solo un cliente guardado).`
    : `La clave "cliente" de \`--cargar\` con un nombre está deprecada: usá "receptorNombre" (en la 3.0, "cliente" es solo un cliente guardado).`;
}

const DEPRECATED_ADDRESS_WARNINGS: Readonly<Record<Level, string>> = {
  file: 'La clave "domicilioCliente" de `--cargar` está deprecada: usá "receptorDomicilio", como en A, B y C.',
  flag: '`--domicilio-cliente` está deprecado: usá `--receptor-domicilio`, como en A, B y C.',
};

/** Un número escrito como texto o número: el CUIT del país guardado es texto. */
const countryCuitOf = (value: string | undefined) => (value === undefined ? undefined : Number(value));

const ADDRESS_KEYS: Readonly<Record<Level, { readonly current: string; readonly deprecated: string }>> = {
  file: { current: 'La clave "receptorDomicilio"', deprecated: '"domicilioCliente"' },
  flag: { current: '`--receptor-domicilio`', deprecated: '`--domicilio-cliente`' },
};

/**
 * El nombre y el domicilio escritos, por nivel: el flag gana al archivo, y en cada uno la clave nueva a la deprecada
 * (que avisa). `--cliente x` como nombre cuenta como nombre de su nivel.
 */
function writtenReceiver(
  layers: { readonly file: ExportJsonInput; readonly flags: ExportJsonInput },
  nameRef: { readonly from: Level; readonly ref: string } | undefined,
) {
  const warnings: string[] = [];
  const nameAt = (level: Level) => {
    const values = level === 'flag' ? layers.flags : layers.file;
    const asName = nameRef?.from === level ? nameRef.ref : undefined;

    if (values.receptorNombre !== undefined && asName !== undefined) {
      const keys = NAME_KEYS[level];

      throw new InputValidationError(
        `${upperFirst(keys.client)} ("${asName}") no es un cliente guardado y ${keys.name} ya dice el nombre: son dos nombres.`,
        { campo: 'receptorNombre' },
        `Dejá ${keys.name} para el nombre, o usá ${keys.client} con un cliente guardado.`,
      );
    }

    return values.receptorNombre ?? asName;
  };
  const addressAt = (level: Level) => {
    const values = level === 'flag' ? layers.flags : layers.file;

    // Como los dos nombres: el domicilio nuevo y el deprecado en el mismo nivel son dos domicilios.
    if (values.receptorDomicilio !== undefined && values.domicilioCliente !== undefined) {
      const keys = ADDRESS_KEYS[level];

      throw new InputValidationError(
        `${keys.current} y ${keys.deprecated} son dos domicilios.`,
        { campo: 'receptorDomicilio' },
        `Dejá ${keys.current}: ${keys.deprecated} está deprecado.`,
      );
    }

    if (values.receptorDomicilio === undefined && values.domicilioCliente !== undefined) {
      warnings.push(DEPRECATED_ADDRESS_WARNINGS[level]);
    }

    return values.receptorDomicilio ?? values.domicilioCliente;
  };
  const flagName = nameAt('flag');
  const fileName = nameAt('file');
  const flagAddress = addressAt('flag');
  const fileAddress = addressAt('file');

  return { address: flagAddress ?? fileAddress, name: flagName ?? fileName, warnings };
}

/** Lo del receptor que el comprobante de `--cargar` puede traer por su cuenta. */
/**
 * Un cliente guardado y un nombre propio en `--cargar` (`receptorNombre`, o `cliente` como nombre con `--cliente` en la
 * línea) son dos receptores, como el documento en A, B y C. El domicilio y el ID impositivo del archivo, en cambio,
 * pisan los del guardado (flags > `--cargar` > cliente > config).
 */
function assertOneExportReceiver(file: ExportJsonInput, saved: { readonly from: Level; readonly ref: string }): void {
  const fileRef = file.cliente?.trim().toLowerCase();
  const otherName = saved.from === 'flag' && fileRef && fileRef !== saved.ref.toLowerCase();
  const key = file.receptorNombre !== undefined ? 'receptorNombre' : otherName ? 'cliente' : undefined;

  if (key === undefined) {
    return;
  }

  const ref = NAME_KEYS[saved.from].client;

  throw new InputValidationError(
    `El comprobante de \`--cargar\` trae su receptor ("${key}") y ${ref} es un cliente guardado: son dos receptores.`,
    { campo: 'cliente' },
    `Dejá uno: el nombre del archivo o ${ref}. Para cambiar el nombre del cliente guardado, usá \`--receptor-nombre\`.`,
  );
}

/**
 * El receptor de la E con lo escrito, el cliente guardado y la transición. Lo escrito gana al guardado. Un guardado con
 * documento argentino no es del exterior: error, antes de ARCA.
 */
export function resolveExportReceiver(
  layers: { readonly file: ExportJsonInput; readonly flags: ExportJsonInput },
  saved: ExportSavedClient | undefined,
  written: {
    readonly countryCuit?: number;
    readonly destinationCountry?: string;
    readonly taxId?: string;
  },
  voucherKind: ExportVoucherKind,
  context: {
    /** La nota tiene comprobante asociado: el receptor sale de él. */
    readonly hasAssociated?: boolean;
    /** El archivo de `--cargar` como vino, antes de que un flag descarte nada: para los dos receptores. */
    readonly rawFile?: ExportJsonInput;
  } = {},
): ExportReceiverFields {
  // Sin buscar (quien llama no tiene la base de clientes), `cliente` es el nombre, como antes de los clientes guardados.
  const notLooked = saved === undefined ? clientRefOf(layers) : undefined;
  const asName = saved?.kind === 'name' ? saved : notLooked && { ...notLooked, kind: 'name' as const };
  const receiver = writtenReceiver(layers, asName);
  const nameWarnings =
    asName === undefined
      ? []
      : !('unreadable' in asName) || asName.unreadable === undefined
        ? [deprecatedNameWarning(asName.from, asName.ref)]
        : [describeUnreadableClientsForName(asName.ref, asName.unreadable)];

  if (saved?.kind !== 'saved') {
    return {
      clientAddress: receiver.address,
      clientCountryCuit: written.countryCuit,
      clientName: receiver.name,
      clientTaxId: written.taxId,
      destinationCountry: written.destinationCountry,
      warnings: [...nameWarnings, ...receiver.warnings],
    };
  }

  const { client, ref } = saved;

  // El receptor de una nota E con asociado sale de él; sin asociado, va el guardado, como en A, B y C (decidido el 4/12).
  if (isExportNote(voucherKind) && context.hasAssociated) {
    throw new InputValidationError(
      `Una nota E sobre un comprobante asociado va al receptor de ese comprobante: no lleva \`--cliente\`.`,
      { campo: 'cliente' },
      'Sacá `--cliente`, o emitila sin asociado (solo en bienes u otros, `--tipo-expo 1` o `4`).',
    );
  }

  assertOneExportReceiver(context.rawFile ?? {}, saved);

  if (client.numeroDocumento !== undefined) {
    throw new InputValidationError(
      `El cliente "${ref}" tiene documento argentino: no es un cliente del exterior, y la E es para exportaciones.`,
      { campo: 'cliente' },
      `Facturale con \`arcli fc --cliente ${clientCommandRef(client)}\` (o la letra que corresponda).`,
    );
  }

  const savedCountry = client.pais === undefined ? undefined : String(client.pais);
  // Otro país descarta el CUIT del país y el ID impositivo del guardado. Dos códigos se comparan acá; un nombre, recién
  // con la tabla de países (`savedClientCountry`, que mira `ExportService`).
  const byCode = written.destinationCountry !== undefined && /^\s*\d+\s*$/.test(written.destinationCountry);
  const otherCountry =
    byCode && savedCountry !== undefined && !isSameExportCountry(written.destinationCountry as string, savedCountry);
  const countryCuit = written.countryCuit ?? (otherCountry ? undefined : countryCuitOf(client.cuitPais));
  const taxId = written.taxId ?? (otherCountry ? undefined : client.idImpositivo);
  const fromSaved = {
    countryCuit: written.countryCuit === undefined && countryCuit !== undefined,
    taxId: written.taxId === undefined && taxId !== undefined,
  };
  const toCompare =
    written.destinationCountry !== undefined &&
    !byCode &&
    client.pais !== undefined &&
    (fromSaved.countryCuit || fromSaved.taxId);

  return {
    clientAddress: receiver.address ?? client.domicilio,
    clientCountryCuit: countryCuit,
    clientName: receiver.name ?? client.nombre ?? client.nombreFantasia,
    clientTaxId: taxId,
    destinationCountry: written.destinationCountry ?? savedCountry,
    savedClientCountry: toCompare ? { code: client.pais as number, ...fromSaved } : undefined,
    savedClient: savedClientLink(client),
    warnings: receiver.warnings,
  };
}
