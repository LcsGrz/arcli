import { isDeepStrictEqual } from 'node:util';

import { onceUntilFailure } from '../../lib/concurrency/once';
import { formatCuit } from '../../lib/identity/format-cuit';
import {
  addClient,
  type ExistingClient,
  findExistingClient,
  updateExistingClient,
} from '../../modules/clients/client-actions';
import { existingClientNotice, formatExistingClientAsText } from '../../modules/clients/client-existing.presenter';
import type { ClientCountries, ClientInput } from '../../modules/clients/client-input';
import type { StoredClient } from '../../modules/clients/client-store';
import { formatClientAsText } from '../../modules/clients/clients.presenter';
import { type BankAccount, listBankAccounts } from '../../modules/config/bank-accounts';
import { isPadronLookupEnabled } from '../../modules/config/config.schemas';
import { BACK, type Back, runWizard } from '../../modules/interactive/wizard';
import { padronFailureParts } from '../../modules/padron/padron';
import { systemClock } from '../../services/time/system-clock';
import { noticePanel, writeTerminalOutput } from '../../ui';

import { correctClientInput } from './client-correct';
import { EDIT_FIELDS } from './client-edit.flow';
import { askExistingClientUpdate, EXISTING_CLIENT_QUESTION, nothingChangedPanel } from './client-existing';
import {
  clientErrorField,
  type ClientsContext,
  type ClientsOutcome,
  countriesOf,
  isCorrectableClientError,
  LOCAL_DATA_WARNINGS,
  PADRON_WARNINGS,
  padronOptions,
  writeClientSaveError,
  writeClientWarnings,
} from './clients-shared';
import { chooseStep, confirm } from './prompts';
import {
  addInput,
  type AddState,
  addSteps,
  type ClientPreset,
  describeTaxpayer,
  type Fixes,
  taxpayerInput,
} from './steps/client-add';

/*
 * "Agregar un cliente" del menú Clientes y "Guardarlo como cliente" de Datos de un CUIT (CLIENTES-1 PR 4, P3 a): corto,
 * con el padrón y el alias propuesto, y "¿Agregás más datos?". Cada dato es un flag de `arcli clientes agregar`.
 */

/** Lo que el asistente le pasa a `findExistingClient`, `addClient` y `updateExistingClient`, salvo el padrón. */
interface AddWriteOptions {
  readonly bankAccounts: readonly BankAccount[];
  readonly countries: ClientCountries;
}

/** Una vez por Agregar: la tabla de países de ARCA se consulta una sola vez, aunque se compare y después se guarde. */
function writeOptionsOf(context: ClientsContext): AddWriteOptions {
  return {
    bankAccounts: listBankAccounts(context.runtime.config).accounts,
    countries: onceUntilFailure(countriesOf(context)),
  };
}

/** Con qué se compara lo guardado: lo cargado (uno del exterior) o lo que trajo el padrón para el CUIT. */
type ExistingSource =
  { readonly kind: 'cargado' } | { readonly kind: 'padron'; readonly lookup: ClientPreset['lookup'] };

/**
 * Uno que ya está, con algo para comparar (lo del padrón para un CUIT, o lo cargado de uno del exterior): lo distinto
 * y qué hacer, como `arcli clientes agregar` en una terminal. Sin nada distinto, lo dice. "No" (o Esc) no toca nada.
 * Lo del padrón se guarda con la fecha de la consulta, como al agregar. Después, al menú Clientes.
 */
async function resolveExistingClient(
  context: ClientsContext,
  existing: ExistingClient,
  options: AddWriteOptions,
  source: ExistingSource,
): Promise<ClientsOutcome> {
  const { bankAccounts } = options;

  if (existing.differences.length === 0) {
    writeTerminalOutput(
      noticePanel(`${existingClientNotice(existing)} Los datos coinciden con los guardados.`, 'info'),
    );

    return 'seguir';
  }

  writeTerminalOutput(
    formatExistingClientAsText(existing, bankAccounts, source.kind === 'padron' ? 'Padrón de ARCA' : undefined),
  );

  const answer = await askExistingClientUpdate(existing, chooseStep, bankAccounts);
  const result =
    answer === BACK || answer.action === 'dejar'
      ? undefined
      : await updateExistingClient(context.clients.store, existing, {
          ...options,
          campos: answer.campos,
          padron: padronOptions(context, source.kind === 'padron' ? source.lookup : undefined, false),
          ...(source.kind === 'padron' ? { padronConsultadoEl: systemClock.now().toISOString() } : {}),
        });

  if (!result?.saved) {
    writeTerminalOutput(nothingChangedPanel());

    return 'seguir';
  }

  writeTerminalOutput(formatClientAsText(result.client, { bankAccounts, saved: true }));
  writeClientWarnings(PADRON_WARNINGS, result.warnings);
  writeClientWarnings(LOCAL_DATA_WARNINGS, context.clients.takeBackupWarnings());

  return 'seguir';
}

/**
 * Por qué no se compara con el padrón un CUIT que se consultó: no respondió, o no tiene ese CUIT. Sin consulta (un DNI,
 * testing, `consultarPadron` apagado), nada: ahí el padrón no se usa al agregar.
 */
function padronNotComparedText(cuit: string, lookup: ClientPreset['lookup']): string | undefined {
  if (lookup === undefined || lookup.taxpayer) {
    return undefined;
  }

  return lookup.error === undefined
    ? `El padrón de ARCA no tiene el CUIT ${formatCuit(cuit)}: no podemos comparar.`
    : `No se pudo consultar el padrón de ARCA (${padronFailureParts(lookup.error).reason}): no podemos comparar.`;
}

/**
 * Un documento que ya está guardado, apenas se escribe (decidido el 20/12): con lo que trajo el padrón para ese CUIT,
 * se compara con lo guardado. Sin padrón (un DNI o un CUIL, testing, el padrón apagado, que no respondió o que no
 * tiene ese CUIT) no hay con qué comparar: se ofrece editar el guardado o dejarlo, y si se consultó, se dice por qué.
 */
async function savedDocumentFlow(
  context: ClientsContext,
  saved: StoredClient,
  input: ClientInput,
  lookup: ClientPreset['lookup'],
  options: AddWriteOptions,
  editSaved: (client: StoredClient) => Promise<ClientsOutcome>,
): Promise<ClientsOutcome> {
  const existing = lookup?.taxpayer
    ? await findExistingClient(context.clients.store, { ...input, ...taxpayerInput(lookup.taxpayer) }, options)
    : undefined;

  if (existing) {
    return resolveExistingClient(context, existing, options, { kind: 'padron', lookup });
  }

  const why = saved.numeroDocumento === undefined ? undefined : padronNotComparedText(saved.numeroDocumento, lookup);

  writeTerminalOutput(
    noticePanel([existingClientNotice({ saved }), ...(why === undefined ? [] : [why])].join('\n\n'), 'info'),
  );

  if (
    await confirm(EXISTING_CLIENT_QUESTION, 'Editar el cliente guardado', 'No, dejarlo como está', undefined, {
      defaultAnswer: false,
      icons: { yes: 'edit' },
    })
  ) {
    return editSaved(saved);
  }

  writeTerminalOutput(nothingChangedPanel());

  return 'seguir';
}

/**
 * Agregar corto (P3 a): el documento (o del exterior), el padrón con CUIT en producción, el nombre si el padrón no lo
 * trajo, el alias propuesto y "¿Agregás más datos?". Termina con la ficha y el pie "Guardado". Con `preset`, el CUIT
 * ya está escrito (y el padrón ya consultado). Uno ya guardado se compara con lo nuevo y se pregunta si se actualiza:
 * un documento apenas se escribe (`savedDocumentFlow`; `editSaved` abre "Editar" del guardado), uno del exterior al
 * final, con su país y su nombre o ID impositivo.
 */
export async function addClientFlow(
  context: ClientsContext,
  editSaved: (client: StoredClient) => Promise<ClientsOutcome>,
  preset?: ClientPreset,
): Promise<ClientsOutcome> {
  const { runtime } = context;
  const store = context.clients.store;
  const options = writeOptionsOf(context);
  const fixes: Fixes = new Map();
  let initial: AddState = {};

  if (preset) {
    const saved = await store.findByDocument(preset.cuit);

    initial = { kind: 'cuit', lookup: preset.lookup, number: preset.cuit, saved };

    if (!saved && preset.lookup?.taxpayer) {
      writeTerminalOutput(noticePanel(describeTaxpayer(preset.lookup.taxpayer), 'info'));
    }
  }

  const steps = addSteps(context, fixes, preset !== undefined);
  let result: Awaited<ReturnType<typeof addClient>> | undefined;
  let existing: ExistingClient | undefined;

  // El guardado es el `confirm`: con Esc en "¿Qué querés corregir?" se vuelve a la última pregunta.
  const save = async (state: AddState): Promise<Back | void> => {
    if (state.saved) {
      return;
    }

    const { kind, lookup } = state;
    let input = addInput(state, fixes);

    // Un error que se arregla cambiando un dato (un país que no existe, un alias que otro ARCLI tomó en el medio) se
    // avisa y abre "¿Qué querés corregir?" con lo cargado, en vez de perderlo.
    for (;;) {
      try {
        // Uno del exterior que ya está se sabe recién con el país y el nombre o el ID impositivo.
        existing = kind === 'exterior' ? await findExistingClient(store, input, options) : undefined;

        if (!existing) {
          result = await addClient(store, input, {
            ...options,
            // Con el padrón ya consultado, `addClient` lo reusa en producción (anota cuándo se consultó) y no avisa en
            // testing.
            padron: padronOptions(
              context,
              lookup,
              lookup?.taxpayer ? runtime.environment === 'produccion' : isPadronLookupEnabled(runtime.config),
            ),
          });
        }

        return;
      } catch (error) {
        if (!isCorrectableClientError(error)) {
          throw error;
        }

        writeClientSaveError(error);

        const corrected = await correctClientInput(input, clientErrorField(error), kind === 'exterior');

        if (corrected === BACK) {
          return BACK;
        }

        for (const { id } of EDIT_FIELDS) {
          if (!isDeepStrictEqual(input[id], corrected[id])) {
            fixes.set(id, corrected[id]);
          }
        }

        input = corrected;
      }
    }
  };

  const state = await runWizard(steps, initial, new Map(), { confirm: save });

  if (state?.saved) {
    return savedDocumentFlow(context, state.saved, addInput(state, fixes), state.lookup, options, editSaved);
  }

  if (existing) {
    return resolveExistingClient(context, existing, options, { kind: 'cargado' });
  }

  if (!state || !result) {
    return 'seguir';
  }

  writeTerminalOutput(
    formatClientAsText(result.client, { bankAccounts: listBankAccounts(runtime.config).accounts, saved: true }),
  );
  writeClientWarnings(PADRON_WARNINGS, result.warnings);
  writeClientWarnings(LOCAL_DATA_WARNINGS, context.clients.takeBackupWarnings());

  return 'seguir';
}
