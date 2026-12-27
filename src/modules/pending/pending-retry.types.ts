import type { Clock } from '../../lib/time/clock';
import type { BillingPreviewGateways } from '../billing/billing.preview';
import type { BillingCommandInput } from '../billing/billing.schemas';
import type { BillingExecutionResult, BillingGateway, BillingRuntime } from '../billing/billing.types.internal';
import type { ArcliConfig } from '../config/config.schemas';
import type { EmissionInterruption } from '../emission/emission-interruption';
import type { ExportGateway } from '../export/export.gateway';
import type { ExportExecutionResult, ExportVoucherInput } from '../export/export.types';
import type { LocalDataErrorReason } from '../local-data/local-data-error';
import type { VoucherRecordStore } from '../vouchers/voucher-record-store';

import type { IssuedSave } from './pending-lookup';
import type { PendingStore, StoredPending } from './pending-store';

/**
 * Por qué uno no se emitió:
 *
 * - `a-destiempo`: estaba programado, y pasaron más de 3 días o cambió el mes (`cause`). No se mandó.
 * - `arca-no-contesta`: no se pudo consultar lo que hacía falta antes de mandarlo. No se mandó.
 * - `base-no-disponible`: no se pudo tomar en la cola (`failure`). No se mandó.
 * - `cancelado`: se contestó que no, se cortó, pasó demasiado desde que se tomó o iría con otra cotización que la confirmada
 *   (`cause`). No se mandó.
 * - `distinto-del-enviado`: rearmado, quedó con otro receptor o total que el que se mandó. No se mandó.
 * - `dudoso`: lo que hay en su número coincide a medias. Lo decide la persona.
 * - `entrada-invalida`: rearmado, ya no pasa los controles (`cause`). No se mandó.
 * - `fecha`: ARCA no la acepta (`accepted`) y no se eligió otra. No se mandó.
 * - `item-guardado`: programado con el precio de un ítem guardado que ya no está o cambió de moneda (`cause`). No se mandó.
 * - `numero-tomado`: otro programa tomó cada número con que se mandó (`MAX_RETRY_SENDS`). Quedó sin enviar.
 * - `otro-arcli-lo-emite`: lo tomó otro ARCLI. No se mandó.
 * - `otro-sin-confirmar`: uno anterior de su tipo y punto de venta quedó sin confirmar, y su número está en duda; o la que
 *   está en duda, o va a salir en esta corrida, es una venta igual que puede ser esta (`waitsFor`). No se mandó.
 * - `programado`: todavía no llegó su día. No se mandó.
 * - `rechazado`: ARCA lo rechazó (`pending.error`) y su número sigue libre.
 * - `sin-confirmar`: se mandó y no se sabe si salió.
 * - `ya-descartado`.
 */
export type NotRetriedReason =
  | 'a-destiempo'
  | 'arca-no-contesta'
  | 'base-no-disponible'
  | 'cancelado'
  | 'distinto-del-enviado'
  | 'dudoso'
  | 'entrada-invalida'
  | 'fecha'
  | 'item-guardado'
  | 'numero-tomado'
  | 'otro-arcli-lo-emite'
  | 'otro-sin-confirmar'
  | 'programado'
  | 'rechazado'
  | 'sin-confirmar'
  | 'ya-descartado';

/** Las fechas que ARCA acepta, `YYYY-MM-DD`: su ventana, sin las anteriores a la del último autorizado. */
export interface AcceptedDates {
  readonly from: string;
  readonly to: string;
}

/** El comprobante, con el resultado de siempre (el que dan `emitBilling` y `emitExport`) y su entrada, para el PDF. */
export type RetriedVoucher =
  | { readonly input: BillingCommandInput; readonly result: BillingExecutionResult; readonly servicio: 'wsfe' }
  | { readonly input: ExportVoucherInput; readonly result: ExportExecutionResult; readonly servicio: 'wsfex' };

/** Lo que pasó con uno. `pending` es como quedó; si perdió su número, el perdido está en `pending.hallazgo`. */
export type RetryResult = { readonly pending: StoredPending } & (
  | {
      readonly cae: string;
      /** ARCA lo autorizó en esta corrida, también si se cortó la respuesta y se confirmó al consultarlo. */
      readonly kind: 'emitido';
      readonly voucher: RetriedVoucher;
    }
  | {
      readonly cae?: string;
      /** Con `verifyOnly`: su fila sigue abierta hasta que quien llama lo dice y la cierra con esto. */
      readonly close?: () => Promise<unknown>;
      /** Ya estaba autorizado: por una solicitud anterior, o lo cerró otro ARCLI (sin `voucher`). */
      readonly kind: 'ya-emitido';
      /** Sin `voucher` porque no se pudo armar (ARCA no contestó sus tablas): lo que hay que avisar igual. */
      readonly notShown?: IssuedSave & { readonly unidentifiedReceiver: boolean };
      readonly voucher?: RetriedVoucher;
    }
  | {
      readonly accepted?: AcceptedDates;
      readonly cause?: unknown;
      readonly failure?: LocalDataErrorReason;
      readonly kind: 'sin-emitir';
      readonly reason: NotRetriedReason;
      /** La venta igual que puede ser esta y no está resuelta: primero hay que resolver esa. */
      readonly waitsFor?: StoredPending;
    }
);

/** Uno que se va a mandar. */
export interface RetryItem {
  /** La cotización con la que va, de la solicitud ya armada; en pesos, nada. */
  readonly cotizacion?: number;
  /** Con qué fecha, `YYYY-MM-DD`: la suya o la que se eligió. */
  readonly fecha: string;
  readonly pending: StoredPending;
  /** El vencimiento de pago, `YYYY-MM-DD`, solo si hubo que correrlo: quedaba antes de la fecha del comprobante o, en la factura FCE, de hoy. */
  readonly vencimiento?: string;
}

/** Los de un tipo y punto de venta cuya fecha ARCA ya no acepta. `accepted`: las que sirven para todos ellos. */
export interface RetryDateQuestion {
  readonly accepted: AcceptedDates;
  readonly pendings: readonly StoredPending[];
}

export interface RetryOptions extends EmissionInterruption {
  /**
   * La fecha (`YYYY-MM-DD`) para los que la tienen vencida, una vez por tipo y punto de venta. Sin respuesta, o sin
   * esto, no se mandan y vuelven con el motivo `fecha`. Si ninguna fecha sirve para todos, no se pregunta.
   */
  readonly chooseDate?: (question: RetryDateQuestion) => Promise<string | undefined>;
  readonly clock: Clock;
  /**
   * Una sola vez, con todos los que se van a mandar, ya consultados y con su fecha; si no hay ninguno, no se llama. Es
   * obligatoria para que nadie emita sin decidirlo: quien solo quiere saber qué se emitiría contesta que no.
   */
  readonly confirm: (toSend: readonly RetryItem[]) => Promise<boolean>;
  readonly gateways: Omit<BillingPreviewGateways, 'billing'> & {
    readonly billing: BillingGateway;
    readonly exportation: ExportGateway;
  };
  /**
   * El envío automático de las programadas (`arcli programadas correr`): una igual a consumidor final sin documento no las
   * frena, porque un precio fijo repetido es otra venta, y al emitir la otra a mano ya se avisó (`findScheduledAlike`).
   * Después de su día no vale: las decide la persona, como cualquier pendiente.
   */
  readonly isScheduledRun?: boolean;
  /** Los comprobantes de esta computadora: el que tiene CAE se guarda antes de cerrar su pendiente. */
  readonly records?: VoucherRecordStore;
  readonly runtime: BillingRuntime & { readonly config: ArcliConfig };
  readonly store: PendingStore;
  /**
   * Solo consulta el número de los que se mandaron y guarda los que resultaron emitidos: no prepara ni manda ninguno, y
   * no los cierra (`close`). El que ya consultó se guarda entero, aunque se deje de consultar (`abandoned`).
   */
  readonly verifyOnly?: boolean;
}
