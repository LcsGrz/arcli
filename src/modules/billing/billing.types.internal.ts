import type { VoucherKindDefinition } from '../catalog/voucher-kind.types';
import type { EmittedClientSave, SaveClientSkipReason } from '../clients/client-to-save';
import type { SavedClientLink } from '../clients/saved-client';
import type { ArcliConfig, ArcliEnvironment } from '../config/config.schemas';
import type { EmailOutcome } from '../email/email.types';
import type { AuthorizationAnswer } from '../emission/authorization-answer';
import type { EmissionResponse } from '../emission/emission-result';
import type { PdfOutcome } from '../pdf/pdf.types';
import type { PendingSaveReport } from '../pending/pending-recorder';
import type { LocalSaveReport } from '../vouchers/voucher-record-saving';

import type { BillingItem } from './billing.items';
import type { UnnumberedVoucherRequest, VoucherRequest } from './voucher-request';

/** Quien emite y donde: lo que facturar necesita del perfil de ARCA. */
export interface BillingRuntime {
  /** De la config, solo lo que hace falta para nombrar en los comandos sugeridos lo que se emitió. */
  readonly config?: { readonly emisor?: Pick<ArcliConfig['emisor'], 'facturaA'> };
  readonly cuit: number;
  readonly environment: ArcliEnvironment;
  readonly pointOfSale?: number;
}

/** Lo que contesto ARCA al emitir A, B o C: ademas del CAE del SDK, lo que dice el detalle del comprobante. */
export interface BillingAuthorizationAnswer extends AuthorizationAnswer {
  /** Se lee al pedirlo: vale si no esta `cae`. */
  readonly detailCae: unknown;
  /** Se lee al pedirlo: vale si no esta `caeExpiration`. */
  readonly detailCaeExpiration: unknown;
  /** El resultado de la cabecera. Se lee al pedirlo: vale si no esta `result`. */
  readonly headerResult: unknown;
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

/** Los errores y eventos van como los manda WSFEv1: `{ Code, Msg }`, o lo que haya venido. */
export type BillingResponseSummary = EmissionResponse<unknown>;

export interface BillingExecutionResult {
  /** Solo para mostrar: el nombre de la cuenta guardada elegida (`--cuenta`, o en el asistente), al lado del CBU. */
  readonly bankAccount?: string;
  /** El tipo para los comandos sugeridos (`voucherCommandType`), si no es el atajo. */
  readonly commandType?: string;
  readonly dryRun: boolean;
  /** Solo si se pidió mandarlo por email. */
  readonly email?: EmailOutcome;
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
  /** Los renglones del PDF, de la entrada: ARCA no los recibe. */
  readonly items?: readonly BillingItem[];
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
  /** Lo mismo, de los ítems guardados que se facturaron. */
  readonly savedItemsUseFailed?: unknown;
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

/** El tipo con que nombrarlo en un comando sugerido. */
export const commandTypeOf = ({
  commandType,
  voucherKind,
}: Pick<BillingExecutionResult, 'commandType' | 'voucherKind'>) => commandType ?? voucherKind.shortcut;
