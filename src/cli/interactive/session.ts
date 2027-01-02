import { expected } from '../../lib/objects/expected';
import { type BatchRows, rowOf } from '../../lib/text/batch-place';
import type { Clock } from '../../lib/time/clock';
import type { ReadAssociated } from '../../modules/billing/billing.associated-lookup';
import { emitBilling, planBillingEmission } from '../../modules/billing/billing.emission';
import { assertSchedulableBilling } from '../../modules/billing/billing.pending';
import {
  type BillingPreviewItem,
  previewBilling,
  type PreviewBillingOptions,
} from '../../modules/billing/billing.preview';
import { clientDataFromBillingInput } from '../../modules/billing/billing.save-client';
import type { BillingCommandInput } from '../../modules/billing/billing.schemas';
import { BillingService } from '../../modules/billing/billing.service';
import type { BillingExecutionResult, BillingGateway } from '../../modules/billing/billing.types.internal';
import { unsentAfterBillingPreview } from '../../modules/billing/billing.unsent';
import { ARCA_LOCAL_CURRENCY_CODE, resolveBillingCurrencyCode } from '../../modules/catalog/currency-codes';
import { listBankAccounts } from '../../modules/config/bank-accounts';
import { buildEquivalentCommand } from '../../modules/interactive/equivalent-command';
import type { SalesPointsCache } from '../../modules/interactive/sales-points';
import type { SavedClientChoice } from '../../modules/interactive/saved-client-choice';
import { BACK, type Back, type WizardConfirmContext, type WizardConfirmResult } from '../../modules/interactive/wizard';
import { assertSavedItemCurrencies } from '../../modules/items/saved-items';
import { localSaveOfBilling } from '../../modules/local-data/local-save.presenter';
import type { UnsentVoucher } from '../../modules/pending/unsent';
import type { VoucherHistoryGateway } from '../../modules/vouchers/voucher-history';
import { ArcaBillingGateway } from '../../services/arca/arca-billing.gateway';
import { type ArcaClient, ArcaClientFactory } from '../../services/arca/arca-client.factory';
import { ArcaVoucherHistoryGateway } from '../../services/arca/arca-voucher-history.gateway';
import { systemClock } from '../../services/time/system-clock';
import { type CliArcaRuntime, loadArcaRuntime } from '../arca-runtime';
import { createBillingGateways } from '../billing-gateways';
import { formatBillingOutputs } from '../commands/billing.command.output';
import { scheduledBillingPending } from '../commands/billing.command.schedule';
import { batchScheduleError, clockOfDay, officialRateFor } from '../commands/schedule-flag';
import { recordEmission } from '../emitted-vouchers';
import { openLocalClients, type SavedClientsAccess, writeSavedClientNotices } from '../local-clients';
import { batchIdFor, openLocalPendings, openLocalVoucherRecords, writeLocalDataNotices } from '../local-records';
import { savedWarningsFor } from '../saved-warnings';
import type { GlobalCliOptions } from '../types';

import { waitForArca } from './arca-wait';
import {
  closeWithEmission,
  type EmissionClosing,
  type EmissionContext,
  type EmissionResult,
  type EmittedVoucher,
  type FixedData,
  WITHOUT_EDIT,
} from './emission-closing';
import { offerPdf } from './pdf.flow';
import { createAssistantSalesPoints } from './point-of-sale';
import { writeSavedClientUseNotices } from './saved-clients';
import { itemsUseStore } from './saved-items';
import { type ClosingSchedule, withEmail } from './schedule.flow';
import { billingRecipient } from './send-email';

export interface InteractiveSession {
  readonly arca: ArcaClient;
  readonly billingGateway: BillingGateway;
  readonly historyGateway: VoucherHistoryGateway;
  readonly runtime: CliArcaRuntime;
  /**
   * Los puntos de venta de ARCA, consultados una vez en lo que dura el asistente (TUI-38): cada opcion del menu arma
   * una sesion nueva, asi que la cache vive afuera (`createAssistantSalesPoints`).
   */
  readonly salesPoints: SalesPointsCache;
  readonly service: BillingService;
  /**
   * El punto de venta se escribio en el asistente porque la config no tiene uno: la entrada y el comando equivalente
   * lo llevan explicito, porque el comando pegado no lo encontraria en la config.
   */
  readonly typedPointOfSale?: number;
}

/**
 * Resuelve config y credenciales; si falta algo, el error explica que configurar. `salesPoints` es la cache del
 * asistente; sin ella (la barra de estado, un flujo suelto), una propia, que no consulta hasta que se le pida.
 */
export function createInteractiveSession(
  options: GlobalCliOptions,
  salesPoints: SalesPointsCache = createAssistantSalesPoints(options),
): InteractiveSession {
  const runtime = loadArcaRuntime(options);
  const arca = new ArcaClientFactory().create(runtime);

  return {
    arca,
    billingGateway: new ArcaBillingGateway(arca),
    historyGateway: new ArcaVoucherHistoryGateway(arca),
    runtime,
    salesPoints,
    service: new BillingService({ clock: systemClock }),
  };
}

/** Lo que necesita saber quien abre un flujo que emite como parte de otro (`EmissionContext`). */
export interface EmissionFollowUp<S = unknown> {
  readonly onResult?: (result: EmissionResult, state: S) => void;
  readonly nothingEmitted?: string;
  readonly withoutSchedule?: boolean;
}

/** La vista previa y la emision como `confirm` de `runWizard`, y si ARCA lo autorizo. */
export interface EmissionStep<S> {
  /** Si ARCA autorizo lo emitido: aprobado u observado con CAE (`isAuthorized`). Antes de emitir o sin emitir, false. */
  readonly authorized: () => boolean;
  /** Lo emitido con CAE y su receptor, despues del PDF (CLIENTES-1 PR 5). Sin CAE, nada. */
  readonly emitted: () => EmittedVoucher | undefined;
  /** El `confirm` de `runWizard`. Con `{ edit }` ("No, editar datos"), `runWizard` pregunta esos datos (TUI-29). */
  readonly confirm: (state: S, context: WizardConfirmContext) => Promise<WizardConfirmResult>;
}

/**
 * El cierre de un flujo del asistente: `emit` hace la vista previa, pregunta "¿Emitimos?" y emite (`previewAndEmit` o
 * `emitExportVoucher`). Si devuelve BACK (Esc en "¿Emitimos?"), `runWizard` vuelve a la ultima pregunta con todo lo
 * respondido (TUI-15). Sin nada que emitir, `emit` devuelve `undefined`.
 *
 * `emit` recibe el contexto de `confirm` con la vista previa guardada (`EmissionContext`) y lo pasa al cierre. La
 * vista previa se guarda aca, entre llamadas, porque el cierre corre de nuevo en cada una: con `reopen`, `runWizard`
 * vuelve con el mismo objeto de estado, y entonces el cierre la reusa en vez de consultar ARCA (TUI-29). `fixed` es lo
 * que la familia no deja editar, para la linea de ayuda de la lista (por defecto, el tipo de comprobante).
 */
export function emissionStep<S, P>(
  emit: (
    state: S,
    context: EmissionContext<P>,
  ) => Promise<Back | boolean | { readonly edit: readonly string[] }> | undefined,
  options: { readonly fixed?: FixedData; readonly followUp?: EmissionFollowUp<S> } = {},
): EmissionStep<S> {
  let authorized = false;
  let emitted: EmittedVoucher | undefined;
  let kept: { readonly previewed: P; readonly state: S } | undefined;
  const issuerMemo = { declined: false };

  return {
    authorized: () => authorized,
    emitted: () => emitted,
    confirm: async (state, context) => {
      // Se reusa tantas veces como se vuelva con `reopen` al mismo estado; con otro estado, se descarta.
      const previewed = context.reopen && kept?.state === state ? kept.previewed : undefined;

      if (previewed === undefined) {
        kept = undefined;
      }

      const result = await emit(state, {
        ...context,
        ...(options.fixed ? { fixed: options.fixed } : {}),
        ...(options.followUp?.nothingEmitted ? { nothingEmitted: options.followUp.nothingEmitted } : {}),
        ...(options.followUp?.withoutSchedule ? { withoutSchedule: true } : {}),
        onResult: (outcome) => options.followUp?.onResult?.(outcome, state),
        issuerMemo,
        keepPreview: (preview) => {
          kept = { previewed: preview, state };
        },
        onEmitted: (voucher) => {
          emitted = voucher;
        },
        ...(previewed === undefined ? {} : { previewed }),
      });

      if (result === BACK || typeof result === 'object') {
        return result;
      }

      authorized = result ?? false;

      return undefined;
    },
  };
}

/** Un comprobante suelto, como el del comando sin `--cargar`. */
const SINGLE = { inputIndexes: [1], invalidItems: [], isBatch: false, total: 1 } as const;

/**
 * El cierre de los flujos de A, B, C, FCE y recibos (`closeWithEmission`), con los casos de uso de los comandos con
 * flags: valida, avisa y emite exactamente lo mismo. Lo confirmado sale con lo que mostro la vista previa, sin armarlo
 * de nuevo (ARQ-21). `associated` es el asociado de una nota que el flujo ya leyo: no se consulta otra vez. `context`
 * es el de `emissionStep`, para "No, editar datos" (TUI-29). `savedClient` es el cliente guardado que se eligió
 * (CLIENTES-1 PR 4): lo emitido queda con el vínculo y su último uso, y el comando equivalente usa `--cliente`.
 */
export async function previewAndEmit(
  session: InteractiveSession,
  rawInput: BillingCommandInput,
  associated?: ReadAssociated,
  context: EmissionContext<BillingPreviewItem> = WITHOUT_EDIT,
  savedClient?: SavedClientChoice,
): Promise<Back | boolean | { readonly edit: readonly string[] }> {
  const { runtime } = session;
  const entry: BillingCommandInput = {
    ...rawInput,
    pointOfSale: rawInput.pointOfSale ?? session.typedPointOfSale,
  };

  return closeWithEmission<BillingExecutionResult, BillingPreviewItem>(
    billingEmissionClosing(session, {
      // De la entrada y no de la preparada: sin lo que la vista previa completa (la cotizacion oficial, que pegado otro
      // dia seria vieja). Lo que se emite sale de preparar esa misma entrada (REV-72).
      equivalentCommand: () =>
        buildEquivalentCommand(entry, {
          bankAccounts: listBankAccounts(runtime.config).accounts,
          defaultBankAccount: listBankAccounts(runtime.config).predeterminada,
          defaultCurrency: runtime.config.monedaPorDefecto,
          environment: runtime.environment,
          issuerCuit: runtime.cuit,
          platform: process.platform,
          savedClient,
        }),
      pdf: entry.pdf,
      planAt: () => Promise.resolve({ ...SINGLE, inputs: [asCommandStores(entry)] }),
      preview: async () => {
        // La última defensa antes de emitir: un precio guardado en otra moneda no sale (`hasOtherCurrencyPrice`).
        assertSavedItemCurrencies(entry.items, resolveBillingCurrencyCode(entry.currencyCode));

        return previewSingle(session, { ...SINGLE, inputs: [entry] }, systemClock, associated);
      },
      unsentAfterPreview: (error) =>
        unsentAfterBillingPreview(error, {
          clock: systemClock,
          loteId: undefined,
          plan: { ...SINGLE, inputs: [entry] },
          runtime,
          wasForEmission: () => true,
        }),
    }),
    context,
  );
}

/** En pesos, como los deja el comando (`ARS` es `PES`): se guarda igual que con el equivalente. */
function asCommandStores(entry: BillingCommandInput): BillingCommandInput {
  const isLocal =
    entry.currencyCode !== undefined && resolveBillingCurrencyCode(entry.currencyCode) === ARCA_LOCAL_CURRENCY_CODE;

  return isLocal ? { ...entry, currencyCode: ARCA_LOCAL_CURRENCY_CODE } : entry;
}

/** La vista previa de un solo comprobante del asistente, con el reloj del día en que sale. */
async function previewSingle(
  session: InteractiveSession,
  plan: PreviewBillingOptions['plan'],
  clock: Clock,
  associated?: ReadAssociated,
  /** Al programar (`officialRateFor`). */
  officialRate?: PreviewBillingOptions['officialRate'],
): Promise<BillingPreviewItem> {
  const [item] = await waitForArca(
    'Consultando ARCA...',
    () =>
      previewBilling({
        associated,
        clock,
        gateways: assistantPreviewGateways(session),
        officialRate,
        savedWarnings: savedWarningsFor(session.runtime, plan.rows),
        namesOptions: false,
        plan,
        runtime: session.runtime,
      }),
    { pending: true },
  );

  // Con una sola entrada, la vista previa devuelve un solo item.
  if (!item) {
    throw new Error('La vista previa del asistente terminó sin resultado.');
  }

  return item;
}

/**
 * Lo que hace `--programar` en A, B, C, FCE y recibos (`scheduleBilling`), con la entrada del asistente leída con el
 * reloj de ese día (`planAt`).
 */
function billingSchedule(
  session: InteractiveSession,
  planAt: (clock: Clock) => Promise<PreviewBillingOptions['plan']>,
  /** `--programar` no admite un array, ni de uno. */
  isBatch: boolean,
): ClosingSchedule<BillingPreviewItem> {
  const { config } = session.runtime;

  return {
    runtime: session.runtime,
    // Como el comando: sobre lo escrito, sin lo que la vista previa completa (la cotización de ARCA).
    assert: async (repeats) => {
      if (isBatch) {
        throw batchScheduleError(false);
      }

      const { inputs } = await planAt(systemClock);

      assertSchedulableBilling(expected(inputs[0], 'la entrada a programar'), repeats, false);
    },
    recipient: async () => {
      const input = expected((await planAt(systemClock)).inputs[0], 'la entrada a programar');

      return { client: billingRecipient(input), written: input.email };
    },
    prepare: async (day, repeats, to) => {
      const clock = clockOfDay(day);
      const officialRate = officialRateFor(repeats, systemClock.now());
      const plan = await planAt(clock);
      const inputs = plan.inputs.map((input) => withEmail(input, to));
      const previewed = await previewSingle(session, { ...plan, inputs }, clock, undefined, officialRate);

      return { pending: scheduledBillingPending(previewed, { config, day, repeats }), previewed };
    },
  };
}

/** Lo que consulta la vista previa de A, B, C y FCE en el asistente, con los gateways de la sesion. */
export function assistantPreviewGateways(session: InteractiveSession): PreviewBillingOptions['gateways'] {
  return {
    ...createBillingGateways(session.arca),
    billing: session.billingGateway,
    history: session.historyGateway,
  };
}

/** Un array de un solo comprobante en "Cargar un archivo": se emite como lote de uno, como `--cargar`. */
const BATCH_OF_ONE = { isBatch: true, total: 1 } as const;

/**
 * El cierre de un comprobante de A, B, C y FCE (`closeWithEmission`) con lo que cambia de un flujo a otro: la vista
 * previa, el comando equivalente (sin comando, no se muestra) y el PDF de la entrada. Lo usan `previewAndEmit` y
 * "Cargar un archivo" con un solo comprobante; este pasa los clientes de `--cargar` (`savedClients`, abiertos si el
 * archivo nombra un cliente o pide guardarlo) y si vino en un array (`batch`: lote de uno, "1 de 1"). Lo emitido queda
 * anotado y guardado en esta computadora, como en el comando.
 */
export function billingEmissionClosing(
  session: InteractiveSession,
  options: {
    readonly batch?: boolean;
    /** La fila de cada lugar, si vino de una planilla. */
    readonly rows?: BatchRows;
    readonly equivalentCommand?: () => string;
    readonly pdf: boolean | undefined;
    /** La entrada leída con el reloj de otro día, para programarla. */
    readonly planAt: (clock: Clock) => Promise<PreviewBillingOptions['plan']>;
    readonly preview: () => Promise<BillingPreviewItem>;
    readonly savedClients?: SavedClientsAccess;
    /** Ver `EmissionClosing.leavePending`. */
    readonly unsentAfterPreview?: (error: unknown) => readonly UnsentVoucher[];
  },
): EmissionClosing<BillingExecutionResult, BillingPreviewItem> {
  const { runtime } = session;
  const { batch = false, savedClients } = options;
  // La base de clientes que abrió la emisión: sus avisos salen después del resultado (`notices`).
  let clients: ReturnType<typeof openLocalClients> | undefined;
  // La de los ítems guardados, si `--cargar` no la abrió: para anotar su último uso.
  let usedItems: ReturnType<typeof itemsUseStore>;
  const pendings = openLocalPendings(runtime);

  return {
    emit: async (item, interruption, onWaiting, config, seenSales) => {
      const usesClients = Boolean(item.input.savedClient ?? item.input.saveClient);

      clients = !savedClients && usesClients ? openLocalClients(runtime.config) : undefined;

      if (savedClients && usesClients && !savedClients.touchStore()) {
        // Lo abre, como `--guardar-cliente` antes de ARCA: así después del CAE está para guardar.
        await savedClients.list();
      }

      usedItems = savedClients?.itemStore() ? undefined : itemsUseStore(runtime.config, item.input.items);

      const outcome = await emitBilling({
        ...interruption,
        clients: savedClients ? savedClients.touchStore() : clients?.store,
        clock: systemClock,
        gateway: session.billingGateway,
        history: session.historyGateway,
        items: planBillingEmission([{ ...item, confirmed: true, input: { ...item.input, emit: true } }]),
        loteId: batchIdFor(batch),
        onEmitted: (result) => {
          recordEmission(result);
        },
        pending: pendings.store,
        records: openLocalVoucherRecords(runtime, { onWaiting }),
        runtime: { ...runtime, config },
        savedItems: savedClients?.itemStore() ?? usedItems?.store,
        scope: batch ? { ...BATCH_OF_ONE, rows: options.rows } : SINGLE,
        seenSales,
      });

      return outcome;
    },
    equivalentCommand: options.equivalentCommand,
    format: (result, { previewShown }) =>
      formatBillingOutputs([result], {
        environment: runtime.environment,
        positions: batch ? [{ index: 1, row: rowOf(1, options.rows), total: 1 }] : undefined,
        previewShown,
        raw: false,
      }),
    identify: (result) => {
      const number = result.response.arcaNumber ?? result.voucherNumber;

      return number === undefined ? undefined : { number, pointOfSale: result.payload.PtoVta };
    },
    localSave: localSaveOfBilling,
    notices: async (results) => {
      if (savedClients) {
        // Como el comando: el último uso que no se anotó, el cliente que no se guardó y las copias que faltaron.
        await writeSavedClientNotices(results, savedClients, false);
        writeLocalDataNotices((usedItems?.takeBackupWarnings() ?? []).map((text) => ({ text })));
      } else {
        writeSavedClientUseNotices(results, clients, usedItems);
      }
    },
    leavePending: { pendings, unsentAfterPreview: options.unsentAfterPreview },
    pendingNotices: pendings.writeNotices,
    generatePdf: (result, { input }, pdf, delivery, issuer) => {
      const records = () => openLocalVoucherRecords(runtime);
      const args = [issuer.config(), { ...input, pdf }, result, delivery, records] as const;

      return issuer.declined() ? offerPdf(...args, true) : offerPdf(...args);
    },
    pdf: options.pdf,
    receiver: (_result, { input }, written) => clientDataFromBillingInput(input, systemClock.now(), written),
    preview: options.preview,
    runtime,
    schedule: billingSchedule(session, options.planAt, batch),
  };
}
