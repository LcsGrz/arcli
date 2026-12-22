import type { EmittedClientSave, SaveClientSkipReason } from '../clients/client-to-save';
import type { SavedClientLink } from '../clients/saved-client';
import type { ArcliEnvironment } from '../config/config.schemas';
import type { PdfOutcome } from '../pdf/pdf.types';
import type { PendingSaveReport } from '../pending/pending-recorder';
import type { LocalSaveReport } from '../vouchers/voucher-record-saving';

import type { BillingAuthorizationAnswer } from './authorization-answer';
import type { VoucherKindDefinition } from './billing.types';
import type { EmissionRejection } from './emission-response';
import type { UnnumberedVoucherRequest, VoucherRequest } from './voucher-request';

/** Quien emite y donde: lo que facturar necesita del perfil de ARCA. */
export interface BillingRuntime {
  readonly cuit: number;
  readonly environment: ArcliEnvironment;
  readonly pointOfSale?: number;
}

export interface BillingGateway {
  /** Emite en ARCA. Un error aca puede haber dejado el comprobante autorizado. */
  createVoucher(voucher: VoucherRequest): Promise<BillingAuthorizationAnswer>;
  /** Autentica y pide el ultimo numero autorizado. Un error aca no emitio nada. */
  getNextVoucherNumber(pointOfSale: number, voucherType: number): Promise<number>;
  /**
   * La cotizacion oficial de ARCA. Sin `arcaDate`, la vigente (la del dia habil anterior a hoy); con `arcaDate`
   * (`yyyymmdd`), la ultima publicada hasta ese dia.
   */
  getQuotation(currencyCode: string, arcaDate?: string): Promise<number>;
  /**
   * Los codigos de la tabla de monedas de WSFEv1 (`FEParamGetTiposMonedas`). Opcional: un gateway sin ella (los
   * dobles de los tests, la sesion sin ARCA) no controla la moneda y decide ARCA.
   */
  getCurrencyCodes?(): Promise<readonly string[]>;
}

export interface BillingResponseSummary {
  /** El numero que informo ARCA, si lo informo. Se lee al pedirlo: ver `AuthorizationAnswer`. */
  readonly arcaNumber?: number;
  readonly cae: string | null;
  readonly caeVencimiento: string | null;
  readonly errors: unknown[];
  readonly events: unknown[];
  readonly observaciones: string[];
  readonly observacion: string | null;
  readonly raw: unknown;
  /** Por qué lo rechazó ARCA, para guardarlo. Solo en un rechazo. */
  readonly rejection?: EmissionRejection;
  readonly resultado: string | null;
  readonly suggestions: string[];
  readonly status: 'aprobado' | 'observado' | 'previsualizacion' | 'rechazado';
}

export interface BillingExecutionResult {
  /** Solo para mostrar: el nombre de la cuenta guardada elegida (`--cuenta`, o en el asistente), al lado del CBU. */
  readonly bankAccount?: string;
  readonly dryRun: boolean;
  readonly environment: 'produccion' | 'testing';
  /**
   * Si se guardó en esta computadora (LIBRO-1). Solo lo emitido con CAE, y solo si quien emite pasó la base: sin CAE
   * (vista previa, rechazo) no está.
   */
  readonly localRecord?: LocalSaveReport;
  readonly payload: UnnumberedVoucherRequest;
  /** Solo si se intento generar el PDF. */
  readonly pdf?: PdfOutcome;
  /** Lo que no se pudo hacer en la cola de pendientes con uno que se mandó: solo para avisarlo. */
  readonly pendingRecord?: PendingSaveReport;
  /** Solo para mostrar: ARCA no recibe el nombre del receptor. */
  readonly receiver?: {
    readonly ivaConditionFromPadron: boolean;
    readonly name?: string;
  };
  readonly response: BillingResponseSummary;
  /** El cliente guardado al que se facturó (`--cliente`, CLIENTES-1 PR 3): `clienteGuardado` en el `--json`. */
  readonly savedClient?: SavedClientLink;
  /**
   * El último uso del cliente guardado no se pudo anotar después del CAE: no cambia la emisión ni el `--json`; quien
   * llama lo avisa en stderr (`describeSavedClientUse`). Sin cliente o si se anotó, no está.
   */
  readonly savedClientUseFailed?: unknown;
  /**
   * Al guardar el receptor como cliente (`--guardar-cliente`, CLIENTES-1 PR 5): lo que pasó, con el vínculo y el último
   * uso. No cambia la emisión; quien llama lo avisa en stderr (`describeSavedClientUses`).
   */
  readonly savedClientSave?: EmittedClientSave;
  /** En un lote con `--guardar-cliente` sin alias, por qué este comprobante no guardó su receptor (también en `avisos`). */
  readonly savedClientSkipped?: SaveClientSkipReason;
  /** El numero con que se envio a ARCA; no esta en `payload` porque se pide al emitir. Solo si se emitio. */
  readonly voucherNumber?: number;
  readonly voucherKind: VoucherKindDefinition;
  readonly warnings?: readonly string[];
  /** De `warnings`, los que aparecieron al emitir y no estaban en la vista previa. */
  readonly warningsOnEmission?: readonly string[];
}
