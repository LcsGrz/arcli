import type { ExportCountry } from '../../modules/catalog/export-country';
import {
  addClientsFromVouchers,
  type ClientCandidate,
  findClientCandidates,
  withCountryNames,
} from '../../modules/clients/client-from-vouchers';
import type { ClientCountries } from '../../modules/clients/client-input';
import { isPadronLookupEnabled } from '../../modules/config/config.schemas';
import { BACK } from '../../modules/interactive/wizard';
import type { VoucherReceiver } from '../../modules/vouchers/voucher-record-store';
import { noticePanel, writeTerminalError, writeTerminalOutput } from '../../ui';
import { ResentSignalError } from '../interruption';

import {
  clientCandidateChoice,
  clientCandidateName,
  clientCandidatesEmptyText,
  clientsFromVouchersPadronWarnings,
  formatClientsFailedFromVouchers,
  formatClientsSavedFromVouchers,
  TESTING_CLIENTS_NOTICE,
} from './client-from-vouchers.presenter';
import {
  type ClientsContext,
  type ClientsOutcome,
  countriesOf,
  LOCAL_DATA_WARNINGS,
  localVoucherRecords,
  PADRON_WARNINGS,
  padronOptions,
  writeClientWarnings,
} from './clients-shared';
import { chooseManyStep, confirm, isPromptCancellation } from './prompts';
import { showAssistantError } from './show-assistant-error';

/*
 * "Agregar desde tus comprobantes" del menú Clientes: los receptores de los comprobantes guardados del entorno que
 * todavía no son clientes, del que tiene más comprobantes al que tiene menos, para elegir cuáles guardar con los datos
 * de su último comprobante (`client-from-vouchers.ts`). Nada se guarda sin elegirlo. No hay un comando equivalente:
 * cada uno se puede agregar con `arcli clientes agregar`.
 */

/** Lo que dice al elegir ninguno: se vuelve al menú sin guardar. */
const NONE_CHOSEN_NOTICE = 'No elegiste ninguno: no se guardó nada.';

/** Ctrl+C (o la segunda señal) mientras se espera a ARCA: corta la serie entera. */
const isInterruption = (error: unknown) => isPromptCancellation(error) || error instanceof ResentSignalError;

/**
 * La tabla de países de ARCA, una sola vez por serie, para ver y guardar el nombre del país de los del exterior. Si no
 * se puede traer (sin certificado, ARCA que no responde), se sigue con el código; Ctrl+C corta.
 */
function onceCountries(context: ClientsContext): {
  readonly countries: ClientCountries;
  readonly load: () => Promise<readonly ExportCountry[] | undefined>;
} {
  let table: Promise<readonly ExportCountry[]> | undefined;
  const countries: ClientCountries = () => (table ??= countriesOf(context)());

  return {
    countries,
    async load() {
      try {
        return await countries();
      } catch (error) {
        if (isInterruption(error)) {
          throw error;
        }

        table = undefined;

        return undefined;
      }
    },
  };
}

/** Los elegidos, o `undefined` si volvió (Esc o "Volver") o no eligió ninguno. "No" en la confirmación vuelve a la lista. */
async function chooseCandidates(
  context: ClientsContext,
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
      writeTerminalOutput(noticePanel(NONE_CHOSEN_NOTICE, 'muted'));

      return undefined;
    }

    // En testing, la agenda igual es la de producción: se dice antes de guardar.
    if (context.runtime.environment === 'testing') {
      writeTerminalOutput(noticePanel(TESTING_CLIENTS_NOTICE, 'warning'));
    }

    const single = chosen.length === 1 ? clientCandidateName(chosen[0] as ClientCandidate) : undefined;

    // Guarda: ✓ en el "Sí". El "No" (✕) vuelve a la lista con lo marcado.
    if (
      await confirm(
        single === undefined
          ? `¿Guardamos a los ${chosen.length} como clientes?`
          : `¿Guardamos a ${single} como cliente?`,
        single === undefined ? 'Sí, guardarlos' : 'Sí, guardarlo',
        'No, volver a la lista',
        undefined,
        { compactTop: context.runtime.environment === 'testing' },
      )
    ) {
      return chosen;
    }

    marked = chosen;
  }
}

/**
 * Los receptores de la base de comprobantes, o `undefined` si no se pudo leer (lo dice, con el nombre de esa base, y
 * vuelve al menú). Sin CUIT en la config, el error es el de la agenda, como en "Buscar un cliente".
 */
async function readReceivers(context: ClientsContext): Promise<readonly VoucherReceiver[] | undefined> {
  if (context.runtime.cuit === undefined) {
    await context.clients.store.list();

    return [];
  }

  try {
    return await localVoucherRecords(context.runtime).listReceivers();
  } catch (error) {
    await showAssistantError(error);

    return undefined;
  }
}

/**
 * La opción del menú. Sin comprobantes con un receptor que se pueda guardar, o con todos ya como clientes, lo dice y
 * vuelve. Si no, la lista para elegir, la confirmación y qué se guardó y qué no (con su motivo). El padrón, como en
 * "Agregar un cliente" (con CUIT, en producción y con `consultarPadron`): un aviso que se repite sale una vez, y si
 * falla no se consulta más. Ctrl+C mientras se espera a ARCA corta la serie: muestra lo que ya se guardó y vuelve al
 * menú principal.
 */
export async function addClientsFromVouchersFlow(context: ClientsContext): Promise<ClientsOutcome> {
  const { runtime } = context;
  const receivers = await readReceivers(context);

  if (receivers === undefined) {
    return 'seguir';
  }

  const found = await findClientCandidates({
    clients: context.clients.store,
    vouchers: { listReceivers: async () => receivers },
  });

  if (found.kind !== 'found') {
    writeTerminalOutput(noticePanel(clientCandidatesEmptyText(found.kind, runtime.environment), 'muted'));

    return 'seguir';
  }

  const chosen = await chooseCandidates(context, found.candidates);

  if (chosen === undefined) {
    return 'seguir';
  }

  // La tabla de países, solo si hay alguno del exterior entre los elegidos: para guardar el nombre del país.
  const countries = onceCountries(context);
  const table = chosen.some(({ data }) => data.numeroDocumento === undefined) ? await countries.load() : undefined;
  const outcome = await addClientsFromVouchers(
    context.clients.store,
    table === undefined ? chosen : withCountryNames(chosen, table),
    {
      countries: countries.countries,
      isInterruption,
      padron: padronOptions(context, undefined, isPadronLookupEnabled(runtime.config)),
    },
  );
  const saved = formatClientsSavedFromVouchers(outcome.results);

  if (saved !== undefined) {
    writeTerminalOutput(saved);
  }

  if (formatClientsFailedFromVouchers(outcome) !== undefined) {
    writeTerminalError(() => formatClientsFailedFromVouchers(outcome) ?? '');
  }

  writeClientWarnings(PADRON_WARNINGS, clientsFromVouchersPadronWarnings(outcome));
  writeClientWarnings(LOCAL_DATA_WARNINGS, context.clients.takeBackupWarnings());

  // Ctrl+C a mitad: lo guardado hasta ahí ya se mostró; el corte sigue como siempre (al menú principal).
  if (outcome.interrupted !== undefined) {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- es el corte, como llegó
    throw outcome.interrupted;
  }

  return 'seguir';
}
