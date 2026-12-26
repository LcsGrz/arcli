import { AppError, InputValidationError } from '../../lib/errors/app-error';
import { defined } from '../../lib/objects/defined';
import { lowerFirst, upperFirst } from '../../lib/text/title-case';
import { CONSUMER_DOCUMENT_NUMBER, ivaConditionFromCode, ivaConditionLabel } from '../catalog/arca-codes';
import type { VoucherKindDefinition, VoucherShortcut } from '../catalog/voucher-kind.types';
import {
  getVoucherKindByFamilyAndLetter,
  getVoucherKindByShortcut,
  isFceInvoice,
  isNote,
} from '../catalog/voucher-kind-map';
import {
  formatVoucherSubject,
  formatVoucherWithArticle,
  formatVoucherWithIndefiniteArticle,
} from '../catalog/voucher-names';
import { billingDocumentTypeSchema } from '../catalog/voucher-values';
import {
  type BillingHabitual,
  billingHabitualFor,
  billingHabitualOf,
  type IgnoredHabitualKey,
} from '../clients/client-habitual';
import { clientCommandRef } from '../clients/client-rules';
import type { StoredClient } from '../clients/client-store';
import {
  clientDocumentType,
  isForeignClient,
  lookupSavedClients,
  type SavedClientLink,
  savedClientLink,
  savedClientOf,
  type SavedClientRef,
  type SavedClients,
  writtenClientRef,
} from '../clients/saved-client';

import type { BillingInputLayers } from './billing.input-groups';
import { isIvaConditionAllowed, missingIvaReceiverMessage } from './billing.iva-receptor';
import type { BillingJsonInput } from './billing.json-input';
import { formatDocumentFlag } from './billing.rules';
import type { BillingCommandInput } from './billing.schemas';

/**
 * El cliente guardado en la entrada de A, B y C (CLIENTES-1 PR 3, diseño "El flag `--cliente`"): completa documento,
 * condición de IVA, nombre y domicilio del receptor por debajo de lo escrito (flags > `--cargar` > cliente > config).
 * Reglas propias de ARCLI: las de ARCA sobre el receptor (letra, consumidor final) siguen en la validación de siempre.
 */

/**
 * Las referencias a buscar antes de armar la entrada (`lookupSavedClients`): la de `--cliente` o la de cada comprobante
 * de `--cargar` (sin validar todavía: una clave que no es texto la informa después `parseBillingJsonInput`).
 *
 * @internal Exportado para los tests.
 */
export function billingSavedClientRefs(flags: { readonly cliente?: string }, source: unknown): string[] {
  if (flags.cliente?.trim()) {
    return [flags.cliente.trim()];
  }

  const items: readonly unknown[] = Array.isArray(source) ? source : source === undefined ? [] : [source];

  return items.flatMap((item) => {
    const ref = (item as { readonly cliente?: unknown } | null)?.cliente;

    return typeof ref === 'string' && ref.trim() ? [ref.trim()] : [];
  });
}

/**
 * Antes de armar la entrada de A, B y C (`resolveBillingInputPlan` con `savedClients`): busca los clientes de
 * `--cliente` o de la clave `cliente` de cada comprobante, una vez cada uno. Sin ninguno, `undefined` y no lee la base.
 * `padron`: `canCompleteSavedClientFromPadron` (producción y `consultarPadron`).
 */
export async function lookupBillingSavedClients(options: {
  readonly find: (ref: string) => Promise<StoredClient>;
  readonly flags: { readonly cliente?: string };
  readonly padron: boolean;
  readonly source: unknown;
}): Promise<SavedClients | undefined> {
  const refs = billingSavedClientRefs(options.flags, options.source);

  return refs.length === 0
    ? undefined
    : { byRef: await lookupSavedClients(refs, options.find), padron: options.padron };
}

/**
 * En una planilla, un documento de un cliente guardado es ese cliente, como `--cliente <documento>`; el que no está, sigue
 * suelto. Con otro receptor o un alias para guardar en los flags, los documentos quedan como están: manda el flag.
 */
export async function withSavedClientsByDocument(
  source: unknown,
  flags: Pick<BillingInputLayers['flags'], 'cliente' | 'guardarCliente' | 'numeroDocumento' | 'tipoDocumento'>,
  find: (ref: string) => Promise<StoredClient>,
): Promise<unknown> {
  if (
    !Array.isArray(source) ||
    flags.cliente !== undefined ||
    flags.numeroDocumento !== undefined ||
    flags.tipoDocumento !== undefined ||
    typeof flags.guardarCliente === 'string'
  ) {
    return source;
  }

  const items: ReadonlyArray<AppError | BillingJsonInput> = source;
  const documentOf = (item: AppError | BillingJsonInput) =>
    item instanceof AppError || !item.numeroDocumento ? undefined : String(item.numeroDocumento);
  const clients = await lookupSavedClients(items.map(documentOf), find);

  return items.map((item) => {
    const document = documentOf(item);

    if (item instanceof AppError || document === undefined || clients.get(document) instanceof AppError) {
      return item;
    }

    return defined({ ...item, cliente: document, numeroDocumento: undefined, tipoDocumento: undefined });
  });
}

function refText({ from }: SavedClientRef): string {
  return from === 'flag' ? '`--cliente`' : 'la clave `cliente` de `--cargar`';
}

/**
 * Un cliente guardado y otro documento son dos receptores (decidido el 4/12): con un flag de documento o con el
 * documento de `--cargar`. Corta antes de mirar la base.
 */
function assertOneReceiver(layers: Pick<BillingInputLayers, 'file' | 'flags'>, ref: SavedClientRef): void {
  const { file, flags } = layers;

  if (flags.tipoDocumento !== undefined || flags.numeroDocumento !== undefined) {
    const type = billingDocumentTypeSchema.safeParse(flags.tipoDocumento);
    const flag = type.success ? `\`${formatDocumentFlag(type.data)}\`` : 'el documento de los flags';

    throw new InputValidationError(
      `${upperFirst(refText(ref))} y ${flag} son dos receptores: el cliente guardado ya trae su documento.`,
      { campo: 'cliente' },
      `Dejá uno: ${refText(ref)} o ${flag}.`,
    );
  }

  if (file.tipoDocumento !== undefined || file.numeroDocumento !== undefined) {
    throw new InputValidationError(
      `El comprobante de \`--cargar\` trae su documento (\`tipoDocumento\`, \`numeroDocumento\`) y ${refText(ref)}: son dos receptores.`,
      { campo: 'cliente' },
      `Dejá uno: el documento del archivo o ${refText(ref)}.`,
    );
  }
}

/**
 * Que el cliente sirva para este comprobante: no una nota sobre un asociado (el receptor sale del asociado), no uno del
 * exterior (va en la E) y, en una A o una FCE, con CUIT. El resto (consumidor final en la B, la condición para la
 * letra) lo controla la validación del receptor de siempre.
 */
function assertSavedClientFits(
  client: StoredClient,
  ref: string,
  voucherKind: VoucherKindDefinition,
  hasAssociatedVoucher: boolean,
): void {
  if (isNote(voucherKind) && hasAssociatedVoucher) {
    throw new InputValidationError(
      `${formatVoucherSubject(voucherKind)} sobre un comprobante asociado va al receptor del asociado: no lleva \`--cliente\`.`,
      { campo: 'cliente' },
      'Sacá `--cliente`, o emitila por período (`--periodo-desde` y `--periodo-hasta`).',
    );
  }

  if (isForeignClient(client)) {
    throw new InputValidationError(
      `El cliente "${ref}" es del exterior: se le factura con una factura E.`,
      { campo: 'cliente' },
      `Usá \`arcli fe --cliente ${clientCommandRef(client)}\`.`,
    );
  }

  if ((voucherKind.letter === 'a' || isFceInvoice(voucherKind)) && clientDocumentType(client) !== 'cuit') {
    throw new InputValidationError(
      `El cliente "${ref}" no tiene CUIT, y ${formatVoucherWithArticle(voucherKind)} solo se emite a un CUIT.`,
      { campo: 'cliente' },
      `Agregale el CUIT con \`arcli clientes editar ${clientCommandRef(client)} --cuit <numero>\`, o usá una factura B o C.`,
    );
  }
}

/** Lo que el cliente guardado suma como capa: sus valores habituales que van, y los que no sirven (para avisar). */
export interface BillingHabitualLayer {
  /** Sus valores habituales que van, sin la cuenta (va aparte, en `account`). */
  readonly client: BillingJsonInput;
  /** La cuenta bancaria habitual, en una factura FCE, si no se escribió otra cuenta ni un CBU. */
  readonly account?: HabitualAccountLayer;
  readonly ignored: readonly IgnoredHabitualKey[];
}

/** La cuenta habitual del cliente guardado y cómo nombrarlo en su error, si ya no está guardada. */
export interface HabitualAccountLayer {
  /** El cliente en un comando sugerido (`clientCommandRef`: entre comillas si hace falta). */
  readonly clientCommand: string;
  /** El cliente como se escribió en `--cliente` o en la clave `cliente`, para el texto. */
  readonly clientRef: string;
  /** El nombre de la cuenta que guarda el cliente. */
  readonly cuenta: string;
}

/** Lo escrito (flag o archivo) que pisa cada valor habitual. `alicuotas` también pisa la alícuota. */
const OVERRIDDEN_BY: Readonly<Record<keyof BillingHabitual, ReadonlyArray<keyof BillingJsonInput>>> = {
  alicuotaIva: ['alicuotaIva', 'alicuotas'],
  codigoMoneda: ['codigoMoneda'],
  concepto: ['concepto'],
  // `null` (`--sin-condicion-venta`) también está escrito: dice que no va.
  condicionVenta: ['condicionVenta'],
  // La cuenta: `--cuenta` o `"cuenta"`, y también un CBU escrito (`--cbu`, `"cbu"`), que elige otra. El alias solo
  // no: va el CBU de la habitual con el alias escrito, como con la cuenta del archivo.
  cuenta: ['cuenta', 'cbu'],
  // Con ítems la descripción no se usa, así que la habitual no va.
  descripcion: ['descripcion', 'items'],
};

/**
 * Los valores habituales del cliente guardado de esta entrada, como capa entre el archivo y la config: solo lo que no
 * se escribió (en un flag o en el archivo) y sirve para el comprobante (`billingHabitualFor`: la alícuota en la C no).
 * Sin cliente, o con uno que no está (el error lo da después `resolveSavedClient`), nada. No valida ni corta: los dos
 * receptores y la letra los mira `resolveSavedClient`.
 */
export function billingHabitualLayer(
  layers: Pick<BillingInputLayers, 'file' | 'flags' | 'shortcut'>,
  savedClients: SavedClients | undefined,
): BillingHabitualLayer {
  const ref = writtenClientRef(layers);
  const found = ref && savedClients?.byRef.get(ref.ref);

  if (!found || found instanceof Error) {
    return { client: {}, ignored: [] };
  }

  const isWritten = (key: keyof BillingJsonInput) => layers.flags[key] !== undefined || layers.file[key] !== undefined;
  const habitual = billingHabitualOf(found);
  const notWritten = Object.fromEntries(
    Object.entries(habitual).filter(([key]) => !OVERRIDDEN_BY[key as keyof BillingHabitual].some(isWritten)),
  ) as BillingHabitual;
  const { ignored, values } = billingHabitualFor(notWritten, getVoucherKindByShortcut(layers.shortcut));
  const { cuenta, ...client } = values;
  const account =
    cuenta === undefined ? {} : { account: { clientCommand: clientCommandRef(found), clientRef: ref.ref, cuenta } };

  return { client, ...account, ignored };
}

/**
 * El aviso de los valores habituales que no se usaron porque no sirven para el comprobante (decidido en el plan: se
 * ignoran con aviso, como la alícuota de la config en la C, y no cortan la factura).
 */
export function ignoredHabitualWarnings(
  input: Pick<BillingCommandInput, 'documentNumber' | 'savedClient' | 'savedClientIgnored' | 'shortcut'>,
): string[] {
  const voucherKind = getVoucherKindByShortcut(input.shortcut);

  if (!input.savedClientIgnored?.includes('alicuotaIva') || !voucherKind) {
    return [];
  }

  const { documentNumber, savedClient } = input;
  // Como `clientRef`: el alias, si no el documento (el del receptor es el del cliente; sin documento, el 0 del
  // consumidor final) y si no el id.
  const document =
    documentNumber === undefined || documentNumber === CONSUMER_DOCUMENT_NUMBER ? undefined : String(documentNumber);
  const client = savedClient ? `del cliente "${savedClient.alias ?? document ?? savedClient.id}"` : 'del cliente';

  // La C no informa IVA (WSFEv1 v4.8, 10071).
  return [`La alícuota habitual ${client} no se usa: ${formatVoucherWithArticle(voucherKind)} no discrimina IVA.`];
}

/** Los datos del receptor que completa el cliente: los de `resolveReceiver`, más el vínculo. */
export interface SavedClientReceiver {
  readonly client: StoredClient;
  readonly link: SavedClientLink;
}

/** El cliente de esta entrada, ya buscado; sin `--cliente` ni clave `cliente`, nada. */
export function resolveSavedClient(
  layers: Pick<BillingInputLayers, 'file' | 'flags' | 'shortcut'> & { readonly savedClients?: SavedClients },
  hasAssociatedVoucher: boolean,
): SavedClientReceiver | undefined {
  const ref = writtenClientRef(layers);

  if (!ref) {
    return undefined;
  }

  assertOneReceiver(layers, ref);

  const client = savedClientOf(layers.savedClients, ref.ref);
  const voucherKind = getVoucherKindByShortcut(layers.shortcut);

  if (voucherKind) {
    assertSavedClientFits(client, ref.ref, voucherKind, hasAssociatedVoucher);
  }

  return { client, link: savedClientLink(client) };
}

/** Cómo se lo nombra en un comando: su alias, su documento o su id. */
const clientRef = (client: StoredClient) => client.alias ?? client.numeroDocumento ?? client.id;

/**
 * La condición guardada no sirve para la letra y no se consulta el padrón: la regla de la letra, con el comprobante de
 * la familia que sí le sirve (`fb` → `fa`) o la condición escrita. El asistente la muestra al elegir el cliente de la
 * lista (CLIENTES-1 PR 4), para decir lo mismo que el comando.
 */
export function savedConditionDoesNotFit(
  client: StoredClient,
  shortcut: VoucherShortcut,
): { readonly error: string; readonly suggestion: string } {
  const voucherKind = getVoucherKindByShortcut(shortcut);
  const condition = ivaConditionLabel(client.condicionIva) ?? '';
  const displayName = client.nombre ?? client.nombreFantasia;
  // Como los otros errores del cliente guardado: con su referencia y, si tiene, su nombre.
  const name = `El cliente "${clientRef(client)}"${displayName ? ` (${displayName})` : ''}`;
  const saved = ivaConditionFromCode(client.condicionIva);
  const other = (['a', 'b', 'c'] as const)
    .filter((letter) => letter !== voucherKind?.letter && saved !== undefined && isIvaConditionAllowed(letter, saved))
    .map((letter) => voucherKind && getVoucherKindByFamilyAndLetter(voucherKind.family, letter))
    .find((kind) => kind !== null && kind !== undefined);
  const alternative = other ? `Usá \`arcli ${other.shortcut} --cliente ${clientCommandRef(client)}\`, o pasá` : 'Pasá';

  return {
    error: `${name} es ${lowerFirst(condition)}: no va en ${voucherKind ? formatVoucherWithIndefiniteArticle(voucherKind) : 'este comprobante'}.`,
    suggestion: `${alternative} la condición con \`--ir-*\` (o \`--iva-receptor\`).`,
  };
}

/**
 * Qué del receptor puso el cliente guardado y no quien factura: el nombre y el domicilio que nadie escribió (ni flag ni
 * `--cargar`). Así el aviso de lo que solo va en el PDF no los nombra como escritos, como con los valores habituales.
 */
export function savedClientReceiverOrigin(
  { file, flags }: Pick<BillingInputLayers, 'file' | 'flags'>,
  receiver: Pick<BillingCommandInput, 'receiverAddress' | 'receiverName'>,
): Array<'receiverAddress' | 'receiverName'> {
  return [
    ...(receiver.receiverName !== undefined && (flags.receptorNombre ?? file.receptorNombre) === undefined
      ? (['receiverName'] as const)
      : []),
    ...(receiver.receiverAddress !== undefined && (flags.receptorDomicilio ?? file.receptorDomicilio) === undefined
      ? (['receiverAddress'] as const)
      : []),
  ];
}

type ReceiverFields = Pick<
  BillingCommandInput,
  | 'documentNumber'
  | 'documentType'
  | 'ivaCondition'
  | 'ivaConditionSource'
  | 'ivaConditionUnfit'
  | 'receiverAddress'
  | 'receiverName'
>;

/**
 * El receptor con el cliente guardado debajo de lo escrito y encima de la config. La condición guardada manda, sin
 * padrón, si sirve para la letra; si falta o no sirve, el padrón la completa (solo `padron`, con CUIT) y, mientras, la
 * de la config. Sin padrón: si falta, la de la config; si no sirve para la letra, error con la regla (decidido el 4/12:
 * la de la config no la reemplaza).
 */
export function savedClientReceiverFields(
  layers: Pick<BillingInputLayers, 'defaults' | 'file' | 'flags' | 'shortcut'>,
  client: StoredClient,
  padron: boolean,
): ReceiverFields {
  const { defaults, file, flags } = layers;
  const documentType: BillingCommandInput['documentType'] = clientDocumentType(client) ?? 'consumidor-final';
  // Sin documento, consumidor final con el 0, como `--consumidor-final` (REV-61): así la entrada es la misma que arma
  // el asistente y la vista previa dice "Consumidor final".
  const documentNumber =
    client.numeroDocumento === undefined ? CONSUMER_DOCUMENT_NUMBER : Number(client.numeroDocumento);
  const written = flags.ivaReceptor ?? file.ivaReceptor;
  const base = {
    documentNumber,
    documentType,
    receiverAddress: flags.receptorDomicilio ?? file.receptorDomicilio ?? client.domicilio,
    // La razón social o, sin ella, el nombre de fantasía: la misma regla que la E y el asistente.
    receiverName: flags.receptorNombre ?? file.receptorNombre ?? client.nombre ?? client.nombreFantasia,
  };

  if (written) {
    return { ...base, ivaCondition: written as BillingCommandInput['ivaCondition'], ivaConditionSource: undefined };
  }

  const saved = ivaConditionFromCode(client.condicionIva);
  const letter = getVoucherKindByShortcut(layers.shortcut)?.letter;
  const fits = saved !== undefined && (letter === undefined || isIvaConditionAllowed(letter, saved));

  if (fits) {
    return { ...base, ivaCondition: saved, ivaConditionSource: undefined };
  }

  const fallback = defaults.defaultIvaCondition;

  if (padron && documentType === 'cuit') {
    // Una guardada que no sirve espera al padrón sin la de la config: si el padrón no trae una, es el error de la regla.
    if (saved !== undefined) {
      return {
        ...base,
        ivaCondition: 'consumidor-final',
        ivaConditionSource: 'missing',
        ivaConditionUnfit: savedConditionDoesNotFit(client, layers.shortcut),
      };
    }

    return {
      ...base,
      ivaCondition: fallback ?? 'consumidor-final',
      ivaConditionSource: fallback ? 'default' : 'missing',
    };
  }

  // Decidido el 4/12: una condición guardada que no sirve para la letra no se reemplaza por la de la config.
  if (saved !== undefined) {
    const { error, suggestion } = savedConditionDoesNotFit(client, layers.shortcut);

    throw new InputValidationError(error, { campo: 'cliente' }, suggestion);
  }

  const ivaCondition = fallback;

  if (!ivaCondition) {
    throw new InputValidationError(missingIvaReceiverMessage('El cliente guardado no tiene condición de IVA'));
  }

  return { ...base, ivaCondition, ivaConditionSource: undefined };
}
