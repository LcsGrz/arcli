import { normalizeClientAlias, proposeClientAlias } from '../../modules/clients/client-rules';
import type { ClientData, ClientStore } from '../../modules/clients/client-store';
import { completeRecognizedClient, lookupClientToOffer, saveEmittedClient } from '../../modules/clients/client-to-save';
import { describeEmittedClientSave } from '../../modules/clients/client-warnings.presenter';
import { type ArcliConfig, isSaveClientOffered } from '../../modules/config/config.schemas';
import { type ClientOffer, clientOfferOffNotice, clientToSave } from '../../modules/interactive/steps/client-offer';
import { BACK } from '../../modules/interactive/wizard';
import type { LocalSaveNotice } from '../../modules/local-data/local-save.presenter';
import type { VoucherRecordStore } from '../../modules/vouchers/voucher-record-store';
import { noticePanel, uiSymbol, writeTerminalOutput } from '../../ui';
import type { CliArcaRuntime } from '../arca-runtime';
import { withConfigService } from '../config-service';
import { openLocalClients } from '../local-clients';
import { openLocalVoucherRecords, writeLocalDataNotices } from '../local-records';

import { actionChoice } from './action-choice';
import type { EmittedVoucher } from './emission-closing';
import { askTextStep, type Choice, chooseOne, isPromptCancellation } from './prompts';
import { isUnreadableClients } from './saved-clients';
import { askAlias } from './steps/client-add';

/*
 * "¿Guardamos a … como cliente para la próxima?" después de emitir (CLIENTES-1 PR 5, docs/backlog/diseno-clientes-1-5.md
 * §1): con CAE, después del PDF y antes de ofrecer el CBU o la actividad. Qué se ofrece lo decide `clientToSave`; acá
 * van las preguntas, el guardado (`saveEmittedClient`, lo mismo que `--guardar-cliente`) y lo que se avisa. Nunca cambia
 * lo emitido: Ctrl+C o Esc cuentan como "No", y un error de la base se avisa y el flujo sigue.
 */

type SaveAnswer = 'guardar' | 'no' | 'nunca';

/** Las opciones de la pregunta, con su ícono (se arman al preguntar, para respetar `ARCLI_ASCII`). */
const saveClientChoices = (): Array<Choice<SaveAnswer>> => [
  actionChoice('check', 'Sí, guardarlo', 'guardar'),
  actionChoice('cross', 'No', 'no'),
  actionChoice('cross', 'No volver a preguntar', 'nunca'),
];

/** El nombre de un receptor sin nombre (un DNI sin PDF): antes del alias. */
const CLIENT_NAME_QUESTION = 'Nombre del cliente (Enter para omitir):';

/** Lo que usa la oferta: la config y, para vincular lo emitido, el CUIT y el entorno de la base de comprobantes. */
type SaveClientRuntime = Pick<CliArcaRuntime, 'config' | 'cuit' | 'environment'>;

/**
 * Ofrece guardar el receptor de lo emitido como cliente, si `clientToSave` dice que corresponde. `emitted`, lo que dejó
 * `emissionStep` (sin CAE, nada; en Repetir y en una nota sobre una factura no se pasa). `fromSavedClient`: el receptor
 * salió de un cliente guardado.
 */
export async function offerSavingClient(
  runtime: SaveClientRuntime,
  emitted: EmittedVoucher | undefined,
  fromSavedClient: boolean,
): Promise<void> {
  const { config } = runtime;
  const decide = (lookup: Parameters<typeof clientToSave>[0]['lookup']) =>
    clientToSave({
      authorized: emitted !== undefined,
      data: emitted?.receiver,
      fromSavedClient,
      lookup,
      offered: isSaveClientOffered(config),
    });

  // Lo que no depende de la base se decide antes de abrirla. Sin CUIT en la config no hay base.
  if (!emitted || !config.cuit || decide({ kind: 'read' }) === undefined) {
    return;
  }

  const clients = openLocalClients(config);
  // Una base que no se puede leer no se ofrece ni se avisa de nuevo: ya avisó al facturar.
  const lookup = await lookupClientToOffer(clients.store, emitted.receiver);
  const offer = decide(lookup);

  if (!offer) {
    if (lookup.kind === 'read' && lookup.saved) {
      await completeAndReport(clients, lookup.saved, emitted.receiver);
    }

    return;
  }

  try {
    const data = await askClientToSave(config, offer, clients.store);

    if (data) {
      await saveAndReport(runtime, clients.store, data, emitted.cae);
    }
  } catch (error) {
    if (isPromptCancellation(error)) {
      return;
    }

    if (!isUnreadableClients(error)) {
      throw error;
    }

    // La base se tomó o se dañó al buscar el alias: lo emitido no cambia y el flujo sigue.
    writeNotices(describeEmittedClientSave({ result: { error, kind: 'failed' } }).warnings);
  } finally {
    writeNotices(clients.takeBackupWarnings());
  }
}

/**
 * La pregunta y, con "Sí, guardarlo", el nombre (si no hay) y el alias: los datos que se guardan, o nada. "No volver a
 * preguntar" apaga `asistente.ofrecerGuardarCliente` y dice cómo activarla.
 */
async function askClientToSave(
  config: Pick<ArcliConfig, 'asistente'>,
  offer: ClientOffer,
  store: Pick<ClientStore, 'findByAlias'>,
): Promise<ClientData | undefined> {
  const answer = await chooseOne<SaveAnswer>(offer.message, saveClientChoices(), undefined, {
    escapeLabel: 'no',
    escapeValue: 'no',
    filter: false,
  });

  if (answer === 'nunca') {
    withConfigService((service) => {
      service.changeValues({ remove: [], set: [['asistente.ofrecerGuardarCliente', 'no']] });
    });
    writeTerminalOutput(noticePanel(clientOfferOffNotice(uiSymbol('arrow')), 'muted'));

    return undefined;
  }

  if (answer !== 'guardar') {
    return undefined;
  }

  let name = offer.data.nombre;
  let proposal = offer.proposedAlias;

  if (offer.needsName) {
    const typed = await askTextStep(CLIENT_NAME_QUESTION);

    if (typed === BACK) {
      return undefined;
    }

    name = typed.trim() || undefined;
    // Sin nombre en la oferta no hay propuesto: sale del escrito, con la misma regla.
    proposal = proposeClientAlias(name);
  }

  const typedAlias = await askAlias(store, proposal);

  if (typedAlias === BACK) {
    return undefined;
  }

  // `askAlias` ya lo validó: vacío es sin alias.
  const alias = typedAlias === undefined ? undefined : normalizeClientAlias(typedAlias);

  return {
    ...offer.data,
    ...(name === undefined ? {} : { nombre: name }),
    ...(alias?.ok ? { alias: alias.value } : {}),
  };
}

/** Guarda, vincula lo emitido por su CAE y anota el último uso; "Guardado: …" en una línea y los avisos aparte. */
async function saveAndReport(runtime: SaveClientRuntime, clients: ClientStore, data: ClientData, cae: string) {
  const save = await saveEmittedClient({ clients, vouchers: linkableVouchers(runtime) }, data, cae);
  const { saved, warnings } = describeEmittedClientSave(save);

  if (saved) {
    writeTerminalOutput(noticePanel(saved, 'success'));
  }

  writeNotices(warnings);
}

/** El receptor ya guardado, con el CUIT del país que le faltaba (como `--guardar-cliente`) y su aviso. */
async function completeAndReport(
  clients: ReturnType<typeof openLocalClients>,
  saved: Parameters<typeof completeRecognizedClient>[1],
  data: ClientData,
): Promise<void> {
  const completed = await completeRecognizedClient(clients.store, saved, data);

  if (completed) {
    writeNotices(describeEmittedClientSave(completed).warnings);
  }

  writeNotices(clients.takeBackupWarnings());
}

/** La base de comprobantes, abierta recién al vincular: lo emitido ya se guardó antes del PDF. */
function linkableVouchers(runtime: SaveClientRuntime): Pick<VoucherRecordStore, 'linkClient'> {
  return { linkClient: (cae, clienteId) => openLocalVoucherRecords(runtime).linkClient(cae, clienteId) };
}

/** En el panel de datos locales, en amarillo, como los demás avisos de la base. */
function writeNotices(texts: readonly string[]): void {
  writeLocalDataNotices(texts.map((text): LocalSaveNotice => ({ text })));
}
