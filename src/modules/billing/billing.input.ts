import type { AppError } from '../../lib/errors/app-error';
import { parseZodInput } from '../../lib/json/zod-issues';
import type { VoucherShortcut } from '../catalog/voucher-kind.types';
import { getVoucherKindByShortcut, isFceInvoice } from '../catalog/voucher-kind-map';
import type { StoredClient } from '../clients/client-store';
import type { SavedClients } from '../clients/saved-client';
import { resolveVoucherEmail } from '../email/email-request';
import { type EmitDecisionSource, resolveEmitDecision } from '../emission/emit-decision';
import type { StoredItem } from '../items/item-store';

import type { BillingDefaults } from './billing.defaults';
import {
  type BillingInputLayers,
  resolveAmounts,
  resolveAssociatedPeriod,
  resolveAssociatedVoucher,
  resolveConcept,
  resolveCurrency,
  resolveFceFields,
  resolveFileFields,
  resolveReceiver,
  written,
  writtenDate,
} from './billing.input-groups';
import { discardOverridden } from './billing.input-overrides';
import type { BillingFlagInput, BillingJsonInput } from './billing.json-input';
import { checkBillingSaveClient, resolveBillingSaveClientRequest } from './billing.save-client';
import {
  billingHabitualLayer,
  resolveSavedClient,
  savedClientReceiverFields,
  savedClientReceiverOrigin,
} from './billing.saved-client';
import { type BillingCommandInput, billingCommandSchema } from './billing.schemas';

/** Los grupos de flags que pueden ser incompatibles entre sí, en el orden en que se informan. */
export type BillingFlagGroup =
  'asociado' | 'identificacion' | 'moneda' | 'alicuota' | 'condicionVenta' | 'pdf' | 'cuenta';

/**
 * Lo escrito en los flags, con la forma del JSON de `--cargar`: `--sin-condicion-venta` es `condicionVenta: null` y
 * `--sin-pdf`, `pdf: false`. Quien los lee detecta los incompatibles y los deja en `errors` en lugar de tirarlos: son un
 * error de cada comprobante, y salen en su lugar entre los demás controles.
 */
export interface BillingFlags extends BillingFlagInput {
  readonly errors?: Partial<Record<BillingFlagGroup, AppError>>;
}

export interface BillingInputOptions {
  readonly defaults: BillingDefaults;
  /** Un comprobante de `--cargar`, ya validado con `parseBillingJsonInput`. */
  readonly file?: BillingJsonInput;
  /**
   * Quien los arma controla las incompatibilidades (`errors`): acá no se vuelven a mirar. Los arma el CLI; HTTP y MCP
   * mandan solo el comprobante (`file`, o `source` en `resolveBillingInputPlan`).
   */
  readonly flags?: BillingFlags;
  /** La referencia de las fechas relativas, la misma para todo el lote. */
  readonly now: Date;
  /**
   * Los clientes guardados de `--cliente` o de la clave `cliente`, ya buscados (`lookupSavedClients` con las
   * referencias de `billingSavedClientRefs`): armar la entrada no lee la base. Sin referencias, no hace falta.
   */
  readonly savedClients?: SavedClients;
  /** Los ítems guardados, ya leídos (`lookupSavedItems`), si lo escrito nombra alguno. */
  readonly savedItems?: readonly StoredItem[];
  /**
   * Con `--guardar-cliente` o la clave `guardarCliente` (CLIENTES-1 PR 5): los clientes guardados, ya leídos, para
   * rechazar antes de ARCA un alias que es de otro. Sin ellos, eso se mira al guardar.
   */
  readonly clientsForSaving?: readonly StoredClient[];
  /**
   * Es un comprobante de un lote: con `--guardar-cliente` sin alias, lo que no se puede guardar se saltea en lugar de
   * cortar el lote (CLIENTES-1 PR 5, decidido el 5/12).
   */
  readonly batch?: boolean;
  readonly shortcut: VoucherShortcut;
}

/**
 * Qué completó el cliente guardado (para no avisarlo como escrito: sus valores habituales y, si nadie los escribió, su
 * nombre y su domicilio) y qué de lo suyo no sirvió (para avisarlo).
 */
function habitualFields(
  { client, ignored }: ReturnType<typeof billingHabitualLayer>,
  receiverFromClient: ReadonlyArray<'receiverAddress' | 'receiverName'>,
) {
  const fromSavedClient = [
    ...HABITUAL_INPUT_FIELDS.filter(([key]) => client[key] !== undefined).map(([, field]) => field),
    ...receiverFromClient,
  ];

  return {
    fromSavedClient: fromSavedClient.length > 0 ? fromSavedClient : undefined,
    savedClientIgnored: ignored.length > 0 ? [...ignored] : undefined,
  };
}

const HABITUAL_INPUT_FIELDS = [
  ['alicuotaIva', 'ivaRate'],
  ['codigoMoneda', 'currencyCode'],
  ['concepto', 'concept'],
  ['condicionVenta', 'saleCondition'],
  ['descripcion', 'pdfDescription'],
] as const satisfies ReadonlyArray<readonly [keyof BillingJsonInput, keyof BillingCommandInput]>;

export interface ResolvedBillingInput {
  readonly input: BillingCommandInput;
  readonly modeSource: EmitDecisionSource;
}

/**
 * La entrada de un comprobante A, B, C o FCE: mezcla flags, archivo y config, y la valida. El orden de los controles
 * decide qué error sale cuando hay más de uno: no lo cambies sin mirar `billing.input-conflicts.test.ts`.
 */
export function resolveBillingInput({
  batch = false,
  clientsForSaving,
  file = {},
  flags = {},
  savedClients,
  ...context
}: BillingInputOptions): ResolvedBillingInput {
  // Los valores habituales del cliente guardado, entre el archivo y la config (flags > `--cargar` > cliente > config).
  const habitual = billingHabitualLayer({ ...context, file, flags }, savedClients);
  const layers: BillingInputLayers = discardOverridden({
    ...context,
    client: habitual.client,
    habitualAccount: habitual.account,
    file,
    flags,
  });
  const assertFlags = (group: BillingFlagGroup): void => {
    const error = flags.errors?.[group];

    if (error) {
      throw error;
    }
  };

  assertFlags('asociado');

  const { emit, source: modeSource } = resolveEmitDecision({
    bothFlagsMessage: 'Usá `--emitir` o `--previsualizar`, pero no ambos a la vez.',
    defaultEmit: context.defaults.defaultEmit,
    file,
    flags,
  });

  assertFlags('identificacion');

  const concept = resolveConcept(layers);
  const hasAssociatedVoucher = written(layers, 'comprobanteAsociado') !== undefined;
  // Guardar el receptor como cliente (CLIENTES-1 PR 5): lo que no aplica corta antes de mirar el receptor.
  const saveClientRequest = resolveBillingSaveClientRequest(layers, hasAssociatedVoucher, batch);
  // Con un cliente guardado, completa el receptor por debajo de lo escrito (CLIENTES-1 PR 3).
  const saved = resolveSavedClient({ ...layers, savedClients }, hasAssociatedVoucher);
  const receiver = saved
    ? savedClientReceiverFields(layers, saved.client, savedClients?.padron ?? false)
    : resolveReceiver(layers);
  const saveClient = checkBillingSaveClient(saveClientRequest, receiver, clientsForSaving);

  assertFlags('moneda');

  const currency = resolveCurrency(layers);
  const associatedPeriod = resolveAssociatedPeriod(layers);

  assertFlags('alicuota');

  const amounts = resolveAmounts(layers, currency.currencyCode);

  assertFlags('condicionVenta');

  const associatedVoucher = resolveAssociatedVoucher(layers);
  const billingDate = writtenDate(layers, 'fechaComprobante', 'day');
  const paymentDueDate = writtenDate(layers, 'vencimientoPago', 'day');

  assertFlags('pdf');

  const voucherEmail = resolveVoucherEmail({
    asunto: written(layers, 'asunto'),
    email: written(layers, 'email'),
    pdf: written(layers, 'pdf'),
  });

  const serviceEndDate = writtenDate(layers, 'servicioHasta', 'to');
  const serviceStartDate = writtenDate(layers, 'servicioDesde', 'from');

  // `--cuenta` con `--cbu` o `--alias` es un error de la factura FCE: en otro comprobante, el error es que no los lleva.
  if (isFceInvoice(getVoucherKindByShortcut(context.shortcut))) {
    assertFlags('cuenta');
  }

  const fce = resolveFceFields(layers);

  const input = parseZodInput(billingCommandSchema, {
    ...receiver,
    ...currency,
    ...amounts,
    ...fce,
    ...voucherEmail,
    associatedPeriod,
    associatedVoucher,
    billingDate,
    concept,
    dueDay: written(layers, 'dia'),
    emit,
    fromFile: resolveFileFields(layers),
    paymentDueDate,
    pdfDescription: written(layers, 'descripcion'),
    pointOfSale: written(layers, 'puntoVenta'),
    // En los flags, `null` es que no va: no pasa al archivo (ni al habitual del cliente).
    saleCondition:
      flags.condicionVenta !== undefined
        ? flags.condicionVenta
        : file.condicionVenta !== undefined
          ? file.condicionVenta
          : layers.client?.condicionVenta,
    ...habitualFields(habitual, saved ? savedClientReceiverOrigin(layers, receiver) : []),
    ...saveClient,
    savedClient: saved?.link,
    serviceEndDate,
    serviceStartDate,
    shortcut: context.shortcut,
  });

  return { input, modeSource };
}
