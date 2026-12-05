import type { ReadAssociated } from '../../modules/billing/billing.associated-lookup';
import { emitBilling, planBillingEmission } from '../../modules/billing/billing.emission';
import { type BillingPreviewItem, previewBilling } from '../../modules/billing/billing.preview';
import type { BillingCommandInput } from '../../modules/billing/billing.schemas';
import { BillingService } from '../../modules/billing/billing.service';
import type { BillingExecutionResult, BillingGateway } from '../../modules/billing/billing.types.internal';
import { buildEquivalentCommand } from '../../modules/interactive/equivalent-command';
import type { SalesPointsCache, SalesPointService } from '../../modules/interactive/sales-points';
import type { SavedClientChoice } from '../../modules/interactive/saved-client-choice';
import { BACK, type Back, type WizardConfirmContext, type WizardConfirmResult } from '../../modules/interactive/wizard';
import { localSaveOfBilling } from '../../modules/local-data/local-save.presenter';
import type { VoucherHistoryGateway } from '../../modules/vouchers/voucher-history';
import { ArcaBillingGateway } from '../../services/arca/arca-billing.gateway';
import { type ArcaClient, ArcaClientFactory } from '../../services/arca/arca-client.factory';
import { ArcaVoucherHistoryGateway } from '../../services/arca/arca-voucher-history.gateway';
import { systemClock } from '../../services/time/system-clock';
import { type CliArcaRuntime, loadArcaRuntime } from '../arca-runtime';
import { createBillingGateways } from '../billing-gateways';
import { formatBillingOutputs } from '../commands/billing.command.output';
import { recordEmission } from '../emitted-vouchers';
import { openLocalClients } from '../local-clients';
import { openLocalVoucherRecords } from '../local-records';
import type { GlobalCliOptions } from '../types';

import { waitForArca } from './arca-wait';
import { closeWithEmission, type EmissionContext, type FixedData, WITHOUT_EDIT } from './emission-closing';
import { offerPdf } from './pdf.flow';
import { askFlowPointOfSale } from './point-of-sale';
import { writeSavedClientUseNotices } from './saved-clients';

export interface InteractiveSession {
  readonly arca: ArcaClient;
  readonly billingGateway: BillingGateway;
  readonly historyGateway: VoucherHistoryGateway;
  readonly runtime: CliArcaRuntime;
  /**
   * Los puntos de venta de ARCA, consultados una vez en lo que dura el asistente (TUI-38): cada opcion del menu arma
   * una sesion nueva, asi que la cache vive afuera. Sin ella (un flujo armado aparte), se consulta en cada pregunta.
   */
  readonly salesPoints?: SalesPointsCache;
  readonly service: BillingService;
  /**
   * El punto de venta se escribio en el asistente porque la config no tiene uno: la entrada y el comando equivalente
   * lo llevan explicito, porque el comando pegado no lo encontraria en la config.
   */
  readonly typedPointOfSale?: number;
}

/** Resuelve config y credenciales; si falta algo, el error explica que configurar. */
export function createInteractiveSession(
  options: GlobalCliOptions,
  salesPoints?: SalesPointsCache,
): InteractiveSession {
  const runtime = loadArcaRuntime(options);
  const arca = new ArcaClientFactory().create(runtime);

  return {
    arca,
    billingGateway: new ArcaBillingGateway(arca),
    historyGateway: new ArcaVoucherHistoryGateway(arca),
    runtime,
    ...(salesPoints ? { salesPoints } : {}),
    service: new BillingService({ clock: systemClock }),
  };
}

export interface SessionWithPointOfSale {
  readonly pointOfSale: number;
  /** La misma sesion, con el punto de venta elegido en `runtime`: emitir y consultar usan ese. */
  readonly session: InteractiveSession;
}

/** El punto de venta de la sesion: el de la config o, ya elegido en el flujo, ese. Sin uno (o 0), `undefined`. */
export function configuredPointOfSale(session: InteractiveSession): number | undefined {
  return session.runtime.pointOfSale || session.runtime.config.puntoVentaPorDefecto || undefined;
}

/**
 * La sesion con el punto de venta elegido en el flujo porque la config no tiene uno: emitir y consultar usan ese, y la
 * entrada y el comando equivalente lo llevan explicito (`typedPointOfSale`). Sin elegido, la misma sesion.
 */
export function withChosenPointOfSale(
  session: InteractiveSession,
  pointOfSale: number | undefined,
): InteractiveSession {
  return pointOfSale === undefined
    ? session
    : { ...session, runtime: { ...session.runtime, pointOfSale }, typedPointOfSale: pointOfSale };
}

/**
 * El punto de venta del flujo: el de la config, sin preguntar; si no hay, lo pide de la lista de ARCA del servicio
 * (`wsfe` para A, B, C, FCE y recibos; `wsfex` para la E), con solo los habilitados (TUI-38). Va despues de elegir el
 * comprobante. Esc devuelve `undefined`. Despues de emitir, `offerSavingPointOfSale` ofrece guardarlo.
 */
export async function requirePointOfSale(
  session: InteractiveSession,
  service: SalesPointService,
  previous?: number,
): Promise<SessionWithPointOfSale | undefined> {
  const configured = configuredPointOfSale(session);

  if (configured) {
    return { pointOfSale: configured, session };
  }

  const pointOfSale = await askFlowPointOfSale(session, service, previous);

  return pointOfSale === BACK ? undefined : { pointOfSale, session: withChosenPointOfSale(session, pointOfSale) };
}

/** La vista previa y la emision como `confirm` de `runWizard`, y si ARCA lo autorizo. */
export interface EmissionStep<S> {
  /** Si ARCA autorizo lo emitido: aprobado u observado con CAE (`isAuthorized`). Antes de emitir o sin emitir, false. */
  readonly authorized: () => boolean;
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
  options: { readonly fixed?: FixedData } = {},
): EmissionStep<S> {
  let authorized = false;
  let kept: { readonly previewed: P; readonly state: S } | undefined;

  return {
    authorized: () => authorized,
    confirm: async (state, context) => {
      // Se reusa tantas veces como se vuelva con `reopen` al mismo estado; con otro estado, se descarta.
      const previewed = context.reopen && kept?.state === state ? kept.previewed : undefined;

      if (previewed === undefined) {
        kept = undefined;
      }

      const result = await emit(state, {
        ...context,
        ...(options.fixed ? { fixed: options.fixed } : {}),
        keepPreview: (preview) => {
          kept = { previewed: preview, state };
        },
        ...(previewed === undefined ? {} : { previewed }),
      });

      if (result === BACK || typeof result === 'object') {
        return result;
      }

      authorized = result ?? false;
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
    {
      emit: async (item, interruption, onWaiting) => {
        const clients = entry.savedClient ? openLocalClients(runtime.config) : undefined;
        const outcome = await emitBilling({
          ...interruption,
          clients: clients?.store,
          clock: systemClock,
          gateway: session.billingGateway,
          items: planBillingEmission([
            { ...item, confirmed: true, input: { ...item.input, dryRun: false, emit: true } },
          ]),
          onEmitted: (result) => {
            recordEmission(result);
          },
          records: openLocalVoucherRecords(runtime, { onWaiting }),
          runtime,
          scope: SINGLE,
        });

        writeSavedClientUseNotices(outcome.results, clients);

        return outcome;
      },
      // De la entrada y no de la preparada: sin lo que la vista previa completa (la cotizacion oficial, que pegado otro dia
      // seria vieja). Lo que se emite sale de preparar esa misma entrada (REV-72).
      equivalentCommand: () =>
        buildEquivalentCommand(entry, {
          defaultCurrency: runtime.config.monedaPorDefecto,
          environment: runtime.environment,
          issuerCuit: runtime.cuit,
          platform: process.platform,
          savedClient,
        }),
      format: (result, { previewShown }) =>
        formatBillingOutputs([result], { environment: runtime.environment, previewShown, raw: false }),
      localSave: localSaveOfBilling,
      generatePdf: (result, { input }, pdf, delivery) => offerPdf(runtime.config, { ...input, pdf }, result, delivery),
      pdf: entry.pdf,
      preview: async () => {
        const [item] = await waitForArca(
          'Consultando ARCA...',
          () =>
            previewBilling({
              associated,
              clock: systemClock,
              gateways: {
                ...createBillingGateways(session.arca),
                billing: session.billingGateway,
                history: session.historyGateway,
              },
              plan: { ...SINGLE, inputs: [entry] },
              runtime,
            }),
          { pending: true },
        );

        // Con una sola entrada, la vista previa devuelve un solo item.
        if (!item) {
          throw new Error('La vista previa del asistente terminó sin resultado.');
        }

        return item;
      },
      runtime,
    },
    context,
  );
}
