import {
  addClientsFromVouchers,
  type ClientCandidate,
  findClientCandidates,
} from '../../modules/clients/client-from-vouchers';
import { isPadronLookupEnabled } from '../../modules/config/config.schemas';
import { BACK } from '../../modules/interactive/wizard';
import { toLocalDataAppError } from '../../modules/local-data/local-data-app-errors';
import type { VoucherRecordStore } from '../../modules/vouchers/voucher-record-store';
import { colorize, noticePanel, writeTerminalError, writeTerminalOutput } from '../../ui';
import { openLocalVoucherRecords } from '../local-records';

import {
  clientCandidateChoice,
  clientCandidateName,
  clientCandidatesEmptyText,
  clientsFromVouchersPadronWarnings,
  formatClientsFailedFromVouchers,
  formatClientsSavedFromVouchers,
} from './client-from-vouchers.presenter';
import {
  type ClientsContext,
  type ClientsOutcome,
  countriesOf,
  LOCAL_DATA_WARNINGS,
  PADRON_WARNINGS,
  padronOptions,
  writeClientWarnings,
} from './clients-shared';
import { chooseManyStep, confirm } from './prompts';
import { showAssistantError } from './show-assistant-error';

/*
 * "Agregar desde tus comprobantes" del menú Clientes: los receptores de los comprobantes guardados del entorno que
 * todavía no son clientes, del que tiene más comprobantes al que tiene menos, para elegir cuáles guardar con los datos
 * de su último comprobante (`client-from-vouchers.ts`). Nada se guarda sin elegirlo. No hay un comando equivalente:
 * cada uno se puede agregar con `arcli clientes agregar`.
 */

/** Lo que dice al elegir ninguno: se vuelve al menú sin guardar. */
const NONE_CHOSEN_NOTICE = 'No elegiste ninguno: no se guardó nada.';

/**
 * Los receptores de la base de comprobantes del entorno. Sin CUIT en la config no hay base: lo dice la de clientes, con
 * el mismo error que "Buscar un cliente…". Si la base de comprobantes no se puede leer, su error queda en `failure`
 * (con el nombre de esa base), para no confundirlo con el de la agenda.
 */
function receiversOf(context: ClientsContext): {
  readonly failure: () => unknown;
  readonly port: Pick<VoucherRecordStore, 'listReceivers'>;
} {
  const { runtime } = context;
  let failure: unknown;

  return {
    failure: () => failure,
    port: {
      async listReceivers() {
        if (runtime.cuit === undefined) {
          await context.clients.store.list();

          return [];
        }

        try {
          return await openLocalVoucherRecords({ ...runtime, cuit: runtime.cuit }).listReceivers();
        } catch (error) {
          failure = toLocalDataAppError(error, 'read', { base: 'comprobantes', environment: runtime.environment });
          throw failure;
        }
      },
    },
  };
}

/** Los elegidos, o `undefined` si volvió (Esc o "Volver") o no eligió ninguno. "No" en la confirmación vuelve a la lista. */
async function chooseCandidates(
  candidates: readonly ClientCandidate[],
): Promise<readonly ClientCandidate[] | undefined> {
  const choices = candidates.map((candidate) => ({ ...clientCandidateChoice(candidate), value: candidate }));
  let marked: readonly ClientCandidate[] = [];

  for (;;) {
    const chosen = await chooseManyStep('¿A cuáles agregamos como clientes?', choices, marked, {
      hint: 'Se guardan con los datos de su último comprobante.',
    });

    if (chosen === BACK) {
      return undefined;
    }

    if (chosen.length === 0) {
      writeTerminalOutput(colorize(NONE_CHOSEN_NOTICE, 'muted'));

      return undefined;
    }

    const single = chosen.length === 1 ? clientCandidateName(chosen[0] as ClientCandidate) : undefined;

    // Guarda: ✓ en el "Sí". El "No" vuelve a la lista con lo marcado, sin ícono (abre otra pantalla).
    if (
      await confirm(
        single === undefined
          ? `¿Guardamos a los ${chosen.length} como clientes?`
          : `¿Guardamos a ${single} como cliente?`,
        single === undefined ? 'Sí, guardarlos' : 'Sí, guardarlo',
        'No, volver a la lista',
        undefined,
        { icons: { no: null, yes: 'check' } },
      )
    ) {
      return chosen;
    }

    marked = chosen;
  }
}

/**
 * La opción del menú. Sin comprobantes con un receptor que se pueda guardar, o con todos ya como clientes, lo dice y
 * vuelve. Si no, la lista para elegir, la confirmación y qué se guardó y qué no (con su motivo). El padrón, como en
 * "Agregar un cliente": con CUIT, en producción y con `consultarPadron`; un aviso que se repite sale una vez.
 */
export async function addClientsFromVouchersFlow(context: ClientsContext): Promise<ClientsOutcome> {
  const { runtime } = context;
  const receivers = receiversOf(context);
  let found: Awaited<ReturnType<typeof findClientCandidates>>;

  try {
    found = await findClientCandidates({ clients: context.clients.store, vouchers: receivers.port });
  } catch (error) {
    // La de clientes la avisa el menú (`withReadableBase`); la de comprobantes, acá, con su nombre.
    if (error !== receivers.failure()) {
      throw error;
    }

    await showAssistantError(error);

    return 'seguir';
  }

  if (found.kind !== 'found') {
    writeTerminalOutput(noticePanel(clientCandidatesEmptyText(found.kind, runtime.environment), 'info'));

    return 'seguir';
  }

  const chosen = await chooseCandidates(found.candidates);

  if (chosen === undefined) {
    return 'seguir';
  }

  const results = await addClientsFromVouchers(context.clients.store, chosen, {
    countries: countriesOf(context),
    padron: padronOptions(context, undefined, isPadronLookupEnabled(runtime.config)),
  });
  const saved = formatClientsSavedFromVouchers(results);

  if (saved !== undefined) {
    writeTerminalOutput(saved);
  }

  if (results.some((result) => result.kind === 'failed')) {
    writeTerminalError(() => formatClientsFailedFromVouchers(results) ?? '');
  }

  writeClientWarnings(PADRON_WARNINGS, clientsFromVouchersPadronWarnings(results));
  writeClientWarnings(LOCAL_DATA_WARNINGS, context.clients.backupWarnings());

  return 'seguir';
}
