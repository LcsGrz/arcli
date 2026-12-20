import { removeClient, showClient } from '../../modules/clients/client-actions';
import { clientCommandRef, clientDisplayName } from '../../modules/clients/client-rules';
import type { StoredClient } from '../../modules/clients/client-store';
import {
  CLIENT_REMOVAL_NOTE,
  formatClientAsText,
  formatClientRemovedText,
} from '../../modules/clients/clients.presenter';
import { isForeignClient } from '../../modules/clients/saved-client';
import { listBankAccounts } from '../../modules/config/bank-accounts';
import type { SalesPointsCache } from '../../modules/interactive/sales-points';
import { savedClientWithoutInvoice } from '../../modules/interactive/saved-client-choice';
import { BACK, type Back } from '../../modules/interactive/wizard';
import { attentionPanel, noticePanel, writeTerminalOutput } from '../../ui';
import { loadLocalRuntime } from '../arca-runtime';
import { CANCELLED_NOTICE } from '../emission-texts';
import { ResentSignalError } from '../interruption';
import { type LocalClients, openLocalClients } from '../local-clients';
import type { GlobalCliOptions } from '../types';

import { addClientFlow, type ClientPreset } from './client-add.flow';
import { editClientFlow } from './client-edit.flow';
import { addClientsFromVouchersFlow } from './client-from-vouchers.flow';
import { SAVED_CLIENTS_HELP, savedClientRows } from './client-rows';
import {
  type ClientsContext,
  type ClientsOutcome,
  type ClientsRuntime,
  LOCAL_DATA_WARNINGS,
  localVoucherRecords,
  PADRON_WARNINGS,
  writeClientWarnings,
} from './clients-shared';
import { runExportFlow } from './export.flow';
import { runInvoiceFlow } from './invoice.flow';
import { markIfNew } from './new-mark';
import { createAssistantSalesPoints } from './point-of-sale';
import { BACK_CHOICE, chooseFromFilterList, chooseOne, chooseStep, confirm, isPromptCancellation } from './prompts';
import { isUnreadableClients, writeUnreadableClients } from './saved-clients';
import { createInteractiveSession, type InteractiveSession } from './session';
import { showAssistantError } from './show-assistant-error';

/*
 * El menú "Clientes" del asistente (CLIENTES-1 PR 4, docs/backlog/diseno-clientes-1-4.md §1): buscar, ver, editar,
 * eliminar y agregar los clientes guardados, con los mismos casos de uso que `arcli clientes` (client-actions.ts).
 * Lo que el asistente arma se puede hacer con el comando: cada dato que pregunta es un flag de `clientes agregar` o
 * `clientes editar`.
 */

/** Lo que dice el aviso de la base que no se puede leer, después del motivo. */
const MENU_UNAVAILABLE = 'no se pueden ver ni guardar clientes';

/**
 * Una opción que emite, abierta desde un menú que no emite: cancelarla (Ctrl+C) dice que no se emitió nada y vuelve al
 * menú principal, como desde Consultas.
 */
export async function runEmissionFromMenu(run: () => Promise<Back | undefined | void>): Promise<Back | undefined> {
  try {
    return (await run()) === BACK ? BACK : undefined;
  } catch (error) {
    if (!isPromptCancellation(error)) {
      throw error;
    }

    writeTerminalOutput(noticePanel(CANCELLED_NOTICE, 'muted'));

    return undefined;
  }
}

/**
 * Corre `run` con la base; si no se puede leer, lo avisa (una vez por intento) y sigue en el menú: el asistente no se
 * corta.
 */
async function withReadableBase(run: () => Promise<ClientsOutcome>): Promise<ClientsOutcome> {
  try {
    return await run();
  } catch (error) {
    if (!isUnreadableClients(error)) {
      throw error;
    }

    writeUnreadableClients(error, MENU_UNAVAILABLE);

    return 'seguir';
  }
}

// ---------------------------------------------------------------------------------------------------------------
// La ficha
// ---------------------------------------------------------------------------------------------------------------

type SheetAction = 'editar' | 'eliminar' | 'emitir';

/** La ficha de `clientes ver`, con sus últimos comprobantes del entorno; con `saved`, el pie `GUARDADO`. */
async function writeSheet(context: ClientsContext, client: StoredClient, saved = false): Promise<StoredClient> {
  const { runtime } = context;
  const detail = await showClient(
    { clients: context.clients.store, vouchers: localVoucherRecords(runtime) },
    client.id,
  );

  writeTerminalOutput(
    formatClientAsText(detail.client, {
      bankAccounts: listBankAccounts(runtime.config).accounts,
      latest: { environment: runtime.environment, vouchers: detail.vouchers },
      saved,
    }),
  );
  writeClientWarnings(LOCAL_DATA_WARNINGS, detail.warnings);

  return detail.client;
}

/**
 * La ficha y qué hacer con el cliente: emitirle una factura (la E, si es del exterior), editarlo o eliminarlo. Esc
 * vuelve a quien la abrió. Después de emitir, al menú principal (`menu`); de eliminar, a la lista.
 */
export async function clientSheet(context: ClientsContext, chosen: StoredClient): Promise<ClientsOutcome> {
  let client = await writeSheet(context, chosen);
  let last: SheetAction | undefined;

  for (;;) {
    const name = clientDisplayName(client);
    const action = await chooseStep<SheetAction>(
      `¿Qué hacemos con ${name}?`,
      [
        {
          description: isForeignClient(client) ? 'Factura E, con sus datos cargados' : 'Con sus datos cargados',
          name: 'Emitir una factura a este cliente',
          value: 'emitir',
        },
        { description: 'Cambiar uno o varios datos', name: 'Editar', value: 'editar' },
        { description: 'Lo emitido no cambia', name: 'Eliminar', value: 'eliminar' },
      ],
      last,
    );

    if (action === BACK) {
      return 'seguir';
    }

    last = action;

    if (action === 'emitir') {
      const current = client;
      // Sin documento y con una condición que no es consumidor final, ninguna factura le sirve: se dice una vez, con qué
      // hacer, y se vuelve a esta pregunta (sin pedir el punto de venta ni ofrecer letras).
      const blocked = savedClientWithoutInvoice(current);

      if (blocked) {
        writeTerminalOutput(
          noticePanel(
            `${blocked.error} Agregale el documento con "Editar" o, para facturarle como consumidor final, usá \`--cliente ${clientCommandRef(current)} --ir-cf\` en el comando.`,
            'warning',
          ),
        );
        continue;
      }

      const emitted = await runEmissionFromMenu(() =>
        isForeignClient(current)
          ? runExportFlow(context.session(), current)
          : runInvoiceFlow(context.session(), false, undefined, current),
      );

      // Volver desde el primer paso de la factura vuelve a esta pregunta.
      if (emitted !== BACK) {
        return 'menu';
      }

      continue;
    }

    if (action === 'editar') {
      const edited = await editClientFlow(context, client);

      // Lo guardado se confirma con la ficha y su pie `GUARDADO`, y los avisos debajo, como al agregar.
      client = await writeSheet(context, client, edited?.saved === true);

      if (edited) {
        writeClientWarnings(PADRON_WARNINGS, edited.warnings);
        writeClientWarnings(LOCAL_DATA_WARNINGS, context.clients.takeBackupWarnings());
      }

      continue;
    }

    writeTerminalOutput(
      attentionPanel('Eliminar cliente', `Se elimina ${name} de esta computadora. ${CLIENT_REMOVAL_NOTE}`),
    );

    if (
      await confirm('¿Lo eliminamos?', 'Sí, eliminar', 'No, dejarlo', undefined, {
        compactTop: true,
        defaultAnswer: false,
      })
    ) {
      writeTerminalOutput(formatClientRemovedText(await removeClient(context.clients.store, client)));
      writeClientWarnings(LOCAL_DATA_WARNINGS, context.clients.takeBackupWarnings());

      return 'seguir';
    }
  }
}

/**
 * "Editar el cliente guardado" de Agregar con un documento que ya está: "Editar" de la ficha y, después, la ficha (con
 * el pie `GUARDADO` si se guardó) y vuelve al menú Clientes.
 */
async function editSavedClient(context: ClientsContext, client: StoredClient): Promise<ClientsOutcome> {
  const edited = await editClientFlow(context, client);

  await writeSheet(context, client, edited?.saved === true);

  if (edited) {
    writeClientWarnings(PADRON_WARNINGS, edited.warnings);
    writeClientWarnings(LOCAL_DATA_WARNINGS, context.clients.takeBackupWarnings());
  }

  return 'seguir';
}

// ---------------------------------------------------------------------------------------------------------------
// El menú
// ---------------------------------------------------------------------------------------------------------------

/**
 * "Buscar un cliente": la lista con búsqueda, los más usados arriba; elegir uno abre su ficha y, al volver, la lista
 * de nuevo (con lo que haya cambiado). Sin clientes, lo dice y ofrece agregar uno.
 */
async function searchClients(context: ClientsContext): Promise<ClientsOutcome> {
  let marked: string | undefined;

  for (;;) {
    const clients = await context.clients.store.list();

    if (clients.length === 0) {
      if (marked !== undefined) {
        return 'seguir';
      }

      writeTerminalOutput(noticePanel('Todavía no guardaste clientes.', 'muted'));

      return (await confirm('¿Agregás uno ahora?', 'Sí, agregar un cliente', 'No, volver'))
        ? addClientFlow(context, (client) => editSavedClient(context, client))
        : 'seguir';
    }

    const rows = savedClientRows(clients);
    const chosen = await chooseFromFilterList('¿Qué cliente?', rows, {
      defaultValue: clients.find((client) => client.id === marked),
      help: SAVED_CLIENTS_HELP,
    });

    if (chosen === BACK) {
      return 'seguir';
    }

    marked = chosen.id;

    if ((await clientSheet(context, chosen)) === 'menu') {
      return 'menu';
    }
  }
}

/**
 * La base de clientes del CUIT de la config, abierta recién en la primera operación: sin CUIT, el error sale al
 * buscar o agregar, no al entrar al menú.
 */
function lazyLocalClients(config: ClientsRuntime['config']): LocalClients {
  let opened: LocalClients | undefined;
  const store = () => (opened ??= openLocalClients(config)).store;

  return {
    takeBackupWarnings: () => opened?.takeBackupWarnings() ?? [],
    store: {
      create: (data) => store().create(data),
      findByAlias: (alias) => store().findByAlias(alias),
      findByDocument: (numeroDocumento) => store().findByDocument(numeroDocumento),
      findById: (id) => store().findById(id),
      list: (filter) => store().list(filter),
      remove: (id) => store().remove(id),
      resolve: (ref) => store().resolve(ref),
      touch: (id) => store().touch(id),
      update: (id, changes, options) => store().update(id, changes, options),
    },
  };
}

/** Para "Datos de un CUIT", que ya tiene la sesión de ARCA. */
export function clientsContextOf(session: InteractiveSession): ClientsContext {
  return { clients: lazyLocalClients(session.runtime.config), runtime: session.runtime, session: () => session };
}

/** El cliente guardado con ese CUIT, para "Datos de un CUIT"; si la base no se puede leer, lo avisa y no hay. */
export async function savedClientByCuit(
  context: ClientsContext,
  cuit: string,
): Promise<{ readonly available: boolean; readonly client?: StoredClient }> {
  try {
    return { available: true, client: await context.clients.store.findByDocument(cuit) };
  } catch (error) {
    if (!isUnreadableClients(error)) {
      throw error;
    }

    writeUnreadableClients(error, 'no se puede guardar como cliente');

    return { available: false };
  }
}

/** "Guardarlo como cliente" de "Datos de un CUIT": lo que trajo el padrón, sin otra consulta. */
export function saveQueriedClient(context: ClientsContext, preset: ClientPreset): Promise<ClientsOutcome> {
  return withReadableBase(() => addClientFlow(context, (client) => editSavedClient(context, client), preset));
}

type ClientsOption = 'agregar' | 'buscar' | 'desde-comprobantes';

/** Lo que abre cada opción del menú. */
function runClientsOption(context: ClientsContext, option: ClientsOption): Promise<ClientsOutcome> {
  switch (option) {
    case 'buscar':
      return searchClients(context);
    case 'agregar':
      return addClientFlow(context, (client) => editSavedClient(context, client));
    case 'desde-comprobantes':
      return addClientsFromVouchersFlow(context);
  }
}

/**
 * "Clientes": buscar (y desde la ficha, ver, editar, eliminar y emitir) y agregar, como `arcli clientes`, y agregar
 * desde los receptores de tus comprobantes. Un error se muestra y vuelve a este menú; Ctrl+C vuelve al principal.
 */
export async function runClientsMenu(
  options: GlobalCliOptions,
  salesPoints: SalesPointsCache = createAssistantSalesPoints(options),
): Promise<void> {
  // Sin certificado: la agenda es local. La sesión de ARCA se arma al emitir o consultar el padrón, y si falta algo,
  // el error se muestra y sigue en este menú.
  const runtime = loadLocalRuntime(options);
  let session: InteractiveSession | undefined;
  const context: ClientsContext = {
    clients: lazyLocalClients(runtime.config),
    runtime,
    session: () => (session ??= createInteractiveSession(options, salesPoints)),
  };
  let last: ClientsOption | undefined;

  for (;;) {
    const option = await chooseOne<Back | ClientsOption>(
      '¿Qué querés hacer con tus clientes?',
      [
        {
          description: 'Por nombre, alias, documento o email; los más usados arriba',
          name: 'Buscar un cliente',
          value: 'buscar',
        },
        { description: 'Con su CUIT, DNI o CUIL, o uno del exterior', name: 'Agregar un cliente', value: 'agregar' },
        markIfNew(
          {
            description: 'A quienes ya les emitiste y todavía no guardaste',
            name: 'Agregar desde tus comprobantes',
            value: 'desde-comprobantes',
          },
          'clientes-desde-comprobantes',
        ),
      ],
      last,
      { back: { label: BACK_CHOICE.name, value: BACK }, escapeValue: BACK },
    );

    if (option === BACK) {
      return;
    }

    last = option;

    try {
      const outcome = await withReadableBase(() => runClientsOption(context, option));

      if (outcome === 'menu') {
        return;
      }
    } catch (error) {
      // Con la segunda señal emitiendo, el proceso está por terminar: no se escribe nada más.
      if (isPromptCancellation(error) || error instanceof ResentSignalError) {
        throw error;
      }

      await showAssistantError(error);
    }
  }
}
