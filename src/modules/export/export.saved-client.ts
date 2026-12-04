import { AppError, InputValidationError } from '../../lib/errors/app-error';
import type { StoredClient } from '../clients/client-store';
import { describeUnreadableClientsForName } from '../clients/client-warnings.presenter';
import { type SavedClientLink, savedClientLink } from '../clients/saved-client';
import { LocalDataError } from '../local-data/local-data-error';

import type { ExportJsonInput } from './export.json-input';
import { type ExportVoucherKind, isExportNote } from './export.kinds';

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
 *
 * @internal Todavía sin uso en producción: lo conecta la CLI de `--cliente` (CLIENTES-1 PR 3).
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

    if (error instanceof LocalDataError || error instanceof AppError) {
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
        `${keys.client.charAt(0).toUpperCase()}${keys.client.slice(1)} ("${asName}") no es un cliente guardado y ${keys.name} ya dice el nombre: son dos nombres.`,
        { campo: 'receptorNombre' },
        `Dejá ${keys.name} para el nombre, o usá ${keys.client} con un cliente guardado.`,
      );
    }

    return values.receptorNombre ?? asName;
  };
  const addressAt = (level: Level) => {
    const values = level === 'flag' ? layers.flags : layers.file;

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

  // El receptor de una nota E sale de su asociado (decidido el 4/12).
  if (isExportNote(voucherKind)) {
    throw new InputValidationError(
      `Una nota E va al receptor de su comprobante asociado: no lleva \`--cliente\`.`,
      { campo: 'cliente' },
      'Sacá `--cliente`: el receptor sale del asociado.',
    );
  }

  if (client.numeroDocumento !== undefined) {
    throw new InputValidationError(
      `El cliente "${ref}" tiene documento argentino: no es un cliente del exterior, y la E es para exportaciones.`,
      { campo: 'cliente' },
      `Facturale con \`arcli fc --cliente ${ref}\` (o la letra que corresponda).`,
    );
  }

  return {
    clientAddress: receiver.address ?? client.domicilio,
    clientCountryCuit: written.countryCuit ?? countryCuitOf(client.cuitPais),
    clientName: receiver.name ?? client.nombre ?? client.nombreFantasia,
    clientTaxId: written.taxId ?? client.idImpositivo,
    destinationCountry: written.destinationCountry ?? (client.pais === undefined ? undefined : String(client.pais)),
    savedClient: savedClientLink(client),
    warnings: receiver.warnings,
  };
}
