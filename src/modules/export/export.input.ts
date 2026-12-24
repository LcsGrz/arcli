import { formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { resolveRelativeDateInput } from '../../lib/dates/relative-date';
import { type AppError, InputValidationError } from '../../lib/errors/app-error';
import { emptyVoucherDateWarning } from '../billing/billing.dates';
import {
  EXPORT_VOUCHER_KIND,
  type ExportVoucherKind,
  getExportVoucherKindByShortcut,
  isExportNote,
} from '../catalog/export-kinds';
import { formatVoucherWithArticle } from '../catalog/voucher-names';
import { exportHabitualOf } from '../clients/client-habitual';
import type { StoredClient } from '../clients/client-store';
import { resolveVoucherEmail } from '../email/email-request';
import { resolveEmitDecision } from '../emission/emit-decision';
import { mergeAssociatedVoucher } from '../vouchers/associated-voucher.merge';

import { exportAmountDeprecations } from './export.amount-deprecation';
import { discardExportOverridden } from './export.input-overrides';
import { type ExportFlagInput, type ExportJsonInput, mapExportJsonItems } from './export.json-input';
import { exportReceiverIdentity, resolveExportSaveClient } from './export.save-client';
import { type ExportSavedClient, resolveExportReceiver } from './export.saved-client';
import type { ExportAssociatedVoucherInput, ExportModeSource, ExportVoucherInput } from './export.types';

const ITEMS_DESCRIPTION_WARNING =
  '`--descripcion` se usa solo cuando no hay `--item`: el detalle del comprobante sale de los items.';

/**
 * Lo escrito en los flags, con la forma del JSON de `--cargar`. Quien los lee detecta los incompatibles y los deja en
 * `errors` en lugar de tirarlos, para que salgan en su lugar entre los demás controles.
 */
export interface ExportFlags extends ExportFlagInput {
  readonly errors?: { readonly pdf?: AppError };
}

export interface ExportInputOptions {
  /** `output.emitirPorDefecto` de la config. */
  readonly defaultEmit?: boolean;
  /** El CUIT de la config, para saber si un asociado es propio. */
  readonly emitterCuit?: number;
  /** El comprobante de `--cargar`, ya validado con `readExportJsonInput`. */
  readonly file?: ExportJsonInput;
  /** Los arma el CLI, que controla las incompatibilidades (`errors`); HTTP y MCP mandan solo `file`. */
  readonly flags?: ExportFlags;
  /** La referencia de las fechas relativas. */
  readonly now: Date;
  /**
   * Lo que es `--cliente` (o la clave `cliente`), ya buscado con `lookupExportSavedClient`: un cliente guardado o, hasta
   * la 3.0, un nombre (CLIENTES-1 PR 3). Sin `cliente`, no hace falta.
   */
  readonly savedClient?: ExportSavedClient;
  /**
   * Con `--guardar-cliente` o la clave `guardarCliente` (CLIENTES-1 PR 5): los clientes guardados, ya leídos, para
   * rechazar antes de ARCA un alias que es de otro. Sin ellos, eso se mira al guardar.
   */
  readonly clientsForSaving?: readonly StoredClient[];
  /** Que E arma el comando. Sin esto, la factura. */
  readonly voucherKind?: ExportVoucherKind;
}

export interface ExportInputPlan {
  readonly input: ExportVoucherInput;
  /** De donde salio la decision de emitir: define si se pregunta antes de emitir. */
  readonly modeSource: ExportModeSource;
  /** Avisos de lo que trae el JSON de `--cargar`. */
  readonly warnings: readonly string[];
}

interface ExportInputLayers {
  readonly file: ExportJsonInput;
  readonly flags: ExportFlagInput;
}

/** El valor de una clave: el del flag o, si no, el del archivo. */
function written<K extends keyof ExportJsonInput>({ file, flags }: ExportInputLayers, key: K): ExportJsonInput[K] {
  return flags[key] ?? file[key];
}

/**
 * Los valores habituales del cliente guardado del exterior (descripción, moneda, tipo, idioma, incoterm y forma de
 * pago), entre el archivo y lo que completa `ExportService` por defecto: flags > `--cargar` > cliente > defaults. Un
 * guardado con documento argentino no es de la E: el error lo da `resolveExportReceiver`.
 */
function habitualLayer(savedClient: ExportSavedClient | undefined): ExportJsonInput {
  return savedClient?.kind === 'saved' && savedClient.client.numeroDocumento === undefined
    ? exportHabitualOf(savedClient.client)
    : {};
}

/** En la factura, los flags del asociado no se usan y el del archivo es un error. */
function resolveExportAssociatedVoucher(
  layers: ExportInputLayers,
  voucherKind: ExportVoucherKind,
  now: Date,
  emitterCuit: number | undefined,
): ExportAssociatedVoucherInput | undefined {
  if (!isExportNote(voucherKind)) {
    if (layers.file.comprobanteAsociado) {
      throw new InputValidationError(
        'La factura E no lleva comprobante asociado: sacá "comprobanteAsociado" del JSON o usá `arcli nce` o `arcli nde`.',
      );
    }

    return undefined;
  }

  const fromFile = layers.file.comprobanteAsociado;
  const fromFlags = layers.flags.comprobanteAsociado;
  const merged = mergeAssociatedVoucher(fromFlags, fromFile, {
    arcaTypeOf: (shortcut) => getExportVoucherKindByShortcut(shortcut)?.arcaType,
    emitterCuit,
  });
  const voucher = merged.voucher ?? {};

  // Como en A, B, C y FCE: no se sabe de quien es, asi que no se toma el de la nota.
  if (merged.ownerUnknown && voucher.numero !== undefined && voucher.puntoVenta === undefined) {
    throw new InputValidationError(
      `Falta el punto de venta del comprobante asociado de ${formatVoucherWithArticle(voucherKind)}. Usá \`--apv <número>\`.`,
    );
  }

  return {
    arcaType: voucher.tipo,
    cuit: voucher.cuit,
    // En la E la fecha sale de ARCA: la del archivo se conserva siempre, para avisar que no se usa.
    date: resolveRelativeDateInput(fromFlags?.fecha ?? fromFile?.fecha, 'day', now),
    number: voucher.numero,
    pointOfSale: voucher.puntoVenta,
    shortcut: voucher.atajo,
  };
}

/** La descripción con ítems no se usa. Si la descripción o los ítems vinieron del JSON, nombra sus claves. */
function itemsDescriptionWarnings(layers: ExportInputLayers): string[] {
  const { flags } = layers;

  if (!written(layers, 'descripcion')?.trim() || !written(layers, 'items')?.length) {
    return [];
  }

  if (flags.descripcion !== undefined && flags.items !== undefined) {
    return [ITEMS_DESCRIPTION_WARNING];
  }

  const description =
    flags.descripcion === undefined ? 'La clave "descripcion" del JSON de `--cargar`' : '`--descripcion`';
  const items = flags.items === undefined ? '"items"' : '`--item`';

  return [`${description} se usa solo cuando no hay ${items}: el detalle del comprobante sale de los ítems.`];
}

/** La fecha del comprobante escrita pero vacia, en el flag o en el JSON: va la de hoy y se avisa. */
function emptyDateWarnings(layers: ExportInputLayers, now: Date): string[] {
  return written(layers, 'fechaComprobante')?.trim() === ''
    ? [
        emptyVoucherDateWarning(
          layers.flags.fechaComprobante === undefined ? 'file' : 'flag',
          formatDateAsArcaDate(now),
        ),
      ]
    : [];
}

/**
 * La entrada de una E: mezcla flags, archivo y config, igual que en A, B y C. Los valores los valida `ExportService`,
 * vengan de donde vengan. El orden de los controles decide qué error sale cuando hay más de uno.
 */
export function resolveExportInput({
  clientsForSaving,
  defaultEmit,
  emitterCuit,
  file = {},
  flags = {},
  now,
  savedClient,
  voucherKind = EXPORT_VOUCHER_KIND,
}: ExportInputOptions): ExportInputPlan {
  const client = habitualLayer(savedClient);
  const layers: ExportInputLayers = discardExportOverridden({ client, file, flags, voucherKind });
  // Lo escrito gana; si no, el valor habitual del cliente guardado.
  const habitual = <K extends keyof ExportJsonInput>(key: K): ExportJsonInput[K] => written(layers, key) ?? client[key];
  // Las fechas relativas (`hoy`, `+10`...) se resuelven aca, para flags y `--cargar`. En la E todas son de un dia.
  const day = (value: string | undefined) => resolveRelativeDateInput(value, 'day', now);
  const { emit, source: modeSource } = resolveEmitDecision({
    bothFlagsMessage: 'Usá `--emitir` o `--previsualizar`, no los dos.',
    defaultEmit,
    file,
    flags,
  });

  if (flags.errors?.pdf) {
    throw flags.errors.pdf;
  }

  const voucherEmail = resolveVoucherEmail({
    asunto: written(layers, 'asunto'),
    email: written(layers, 'email'),
    pdf: written(layers, 'pdf'),
  });

  const associatedVoucher = resolveExportAssociatedVoucher(layers, voucherKind, now, emitterCuit);
  const receiver = resolveExportReceiver(
    layers,
    savedClient,
    {
      countryCuit: written(layers, 'cuitPais'),
      destinationCountry: written(layers, 'paisDestino')?.toString(),
      taxId: written(layers, 'idImpositivo'),
    },
    voucherKind,
    { hasAssociated: associatedVoucher?.number !== undefined, rawFile: file },
  );
  // Guardar el receptor como cliente (CLIENTES-1 PR 5): con el receptor ya resuelto, para reconocerlo si ya está.
  const saveClient = resolveExportSaveClient(
    { file, flags },
    {
      existing: clientsForSaving,
      hasAssociatedVoucher: associatedVoucher?.number !== undefined,
      receiver: exportReceiverIdentity(receiver),
    },
  );

  // Los ítems que se usan, con los del archivo ya descartados si hay `--item`.
  const itemsSource = layers.flags.items?.length ? 'flag' : layers.file.items?.length ? 'file' : undefined;
  // Del archivo como vino: la clave deprecada se avisa aunque `--item` la descarte.
  const deprecations = exportAmountDeprecations({ file, flags }, itemsSource);

  return {
    input: {
      ...voucherEmail,
      activity: written(layers, 'actividad'),
      // Deprecados hasta la 3.0.0, con `monto`, la clave vieja del archivo: el total sale de los ítems.
      amount: written(layers, 'montoTotal') ?? written(layers, 'monto'),
      associatedVoucher,
      clientAddress: receiver.clientAddress,
      clientCountryCuit: receiver.clientCountryCuit,
      clientName: receiver.clientName,
      clientTaxId: receiver.clientTaxId,
      commercialObservations: written(layers, 'observacionesComerciales'),
      currencyCode: habitual('codigoMoneda'),
      ...(deprecations.length > 0 ? { deprecations } : {}),
      // Con ítems la descripción no se usa: la habitual no va (lo escrito sí, con su aviso).
      description: written(layers, 'items')?.length ? written(layers, 'descripcion') : habitual('descripcion'),
      destinationCountry: receiver.destinationCountry,
      emit,
      exchangeRate: written(layers, 'cotizacionMoneda'),
      exportType: habitual('tipoExpo'),
      ...(layers.flags.cotizacionMoneda === undefined && layers.file.cotizacionMoneda !== undefined
        ? { fromFile: ['exchangeRate' as const] }
        : {}),
      incoterm: habitual('incoterm'),
      incotermDescription: written(layers, 'descripcionIncoterm'),
      items: mapExportJsonItems(written(layers, 'items')),
      language: habitual('idioma'),
      modeSource,
      observations: written(layers, 'observaciones'),
      paymentDate: day(written(layers, 'fechaPago')),
      paymentTerms: habitual('formaPago'),
      permits: written(layers, 'permisos')?.slice(),
      permitsExisting: written(layers, 'permisoExistente'),
      pointOfSale: written(layers, 'puntoVenta'),
      requestId: written(layers, 'idSolicitud'),
      sameCurrency: written(layers, 'mismaMoneda'),
      saveClient,
      savedClient: receiver.savedClient,
      savedClientCountry: receiver.savedClientCountry,
      voucherDate: day(written(layers, 'fechaComprobante')),
      voucherKind,
      voucherNumber: written(layers, 'numero'),
    },
    modeSource,
    warnings: [
      ...deprecations,
      ...emptyDateWarnings(layers, now),
      ...receiver.warnings,
      ...itemsDescriptionWarnings(layers),
    ],
  };
}
