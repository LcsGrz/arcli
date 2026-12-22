import type { Clock } from '../../lib/time/clock';
import type { BillingPreviewGateways } from '../billing/billing.preview';
import type { BillingExecutionResult, BillingGateway, BillingRuntime } from '../billing/billing.types.internal';
import type { EmissionInterruption } from '../billing/emission-interruption';
import type { ArcliConfig } from '../config/config.schemas';
import type { ExportGateway } from '../export/export.gateway';
import type { ExportExecutionResult } from '../export/export.types';
import type { LocalDataErrorReason } from '../local-data/local-data-error';
import type { VoucherRecordStore } from '../vouchers/voucher-record-store';

import type { PendingStore, StoredPending } from './pending-store';

/*
 * Reintentar los pendientes: volver a mandar con su mismo número los que no se sabe si salieron, y con uno nuevo los que
 * nunca se mandaron o perdieron el suyo. Antes de mandar uno que ya se mandó, consulta su número.
 */

/**
 * Por qué uno no se emitió:
 *
 * - `arca-no-contesta`: no se pudo consultar lo que hacía falta antes de mandarlo. No se mandó.
 * - `base-no-disponible`: no se pudo tomar en la cola (`failure`). No se mandó.
 * - `cancelado`: se contestó que no, se cortó o pasó demasiado desde que se tomó (`cause`). No se mandó.
 * - `dudoso`: lo que hay en su número coincide a medias. Lo decide la persona.
 * - `entrada-invalida`: rearmado, ya no pasa los controles (`cause`). No se mandó.
 * - `fecha`: ARCA no la acepta (`accepted`) y no se eligió otra. No se mandó.
 * - `otro-arcli-lo-emite`: lo tomó otro ARCLI. No se mandó.
 * - `rechazado`: ARCA lo rechazó (`pending.error`) y su número sigue libre.
 * - `sin-confirmar`: se mandó y no se sabe si salió.
 * - `ya-descartado`.
 */
type NotRetriedReason =
  | 'arca-no-contesta'
  | 'base-no-disponible'
  | 'cancelado'
  | 'dudoso'
  | 'entrada-invalida'
  | 'fecha'
  | 'otro-arcli-lo-emite'
  | 'rechazado'
  | 'sin-confirmar'
  | 'ya-descartado';

/** Las fechas que ARCA acepta, `YYYY-MM-DD`: su ventana, sin las anteriores a la del último autorizado. */
interface AcceptedDates {
  readonly from: string;
  readonly to: string;
}

/** El comprobante, con el resultado de siempre: el que dan `emitBilling` y `emitExport`. */
type RetriedVoucher =
  | { readonly result: BillingExecutionResult; readonly servicio: 'wsfe' }
  | { readonly result: ExportExecutionResult; readonly servicio: 'wsfex' };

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
      /** Ya estaba autorizado: por una solicitud anterior, o lo cerró otro ARCLI (sin `voucher`). */
      readonly kind: 'ya-emitido';
      readonly voucher?: RetriedVoucher;
    }
  | {
      readonly accepted?: AcceptedDates;
      readonly cause?: unknown;
      readonly failure?: LocalDataErrorReason;
      readonly kind: 'sin-emitir';
      readonly reason: NotRetriedReason;
    }
);

/** Uno que se va a mandar. */
export interface RetryItem {
  /** Con qué fecha, `YYYY-MM-DD`: la suya o la que se eligió. */
  readonly fecha: string;
  readonly pending: StoredPending;
}

/** Los de un tipo y punto de venta cuya fecha ARCA ya no acepta. */
interface RetryDateQuestion {
  readonly accepted: AcceptedDates;
  readonly pendings: readonly StoredPending[];
}

export interface RetryOptions extends EmissionInterruption {
  /**
   * La fecha (`YYYY-MM-DD`) para los que la tienen vencida, una vez por tipo y punto de venta. Sin respuesta, o sin
   * esto, no se mandan y vuelven con el motivo `fecha`.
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
  /** Los comprobantes de esta computadora: el que tiene CAE se guarda antes de cerrar su pendiente. */
  readonly records?: VoucherRecordStore;
  readonly runtime: BillingRuntime & { readonly config: ArcliConfig };
  readonly store: PendingStore;
}

/**
 * Reintenta esos pendientes y dice qué pasó con cada uno, en el orden en que se pidieron. Los manda por tipo y punto de
 * venta, primero los que ya tienen número y después por fecha. Lo que falla en uno vuelve en su resultado.
 *
 * @internal Todavía no la llama ningún comando.
 */
export async function retryPendings(
  _pendings: readonly StoredPending[],
  _options: RetryOptions,
): Promise<readonly RetryResult[]> {
  throw new Error('sin implementar');
}
