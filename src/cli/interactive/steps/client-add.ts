import { ivaConditionCode } from '../../../modules/billing/arca-codes';
import { formatIvaConditionLabel } from '../../../modules/billing/billing.labels';
import type { ClientInput } from '../../../modules/clients/client-input';
import { clientDisplayName, normalizeClientAlias, proposeClientAlias } from '../../../modules/clients/client-rules';
import type { ClientStore, StoredClient } from '../../../modules/clients/client-store';
import { isForeignClient } from '../../../modules/clients/saved-client';
import { listBankAccounts } from '../../../modules/config/bank-accounts';
import { isPadronLookupEnabled } from '../../../modules/config/config.schemas';
import { validateCuil, validateCuit, validateDni } from '../../../modules/interactive/validators';
import { BACK, type Back, type WizardStep } from '../../../modules/interactive/wizard';
import type { Taxpayer } from '../../../modules/padron/padron';
import { noticePanel, uiSymbol, writeTerminalOutput } from '../../../ui';
import { actionChoice } from '../action-choice';
import type { EditField } from '../client-edit.flow';
import type { ClientsContext, ClientsRuntime } from '../clients-shared';
import { waitForPadron } from '../padron-wait';
import { askTextStep, chooseManyStep, chooseOne, chooseStep, isPromptCancellation } from '../prompts';
import { SKIP_HINT } from '../text-hints';

import { askExtras, EXTRA_FIELDS, type ExtraAnswers, type ExtrasMemo } from './client-add-extras';

/*
 * Las preguntas de "Agregar un cliente", como pasos de `runWizard`: con Esc se vuelve a la anterior con lo respondido.
 * El guardado y qué hacer con uno que ya está, en `client-add.flow.ts`.
 */

/** Si el padrón completa al agregar: con CUIT, en producción y con `consultarPadron` (en testing no se consulta). */
const padronEnabled = (runtime: ClientsRuntime) =>
  runtime.environment === 'produccion' && isPadronLookupEnabled(runtime.config);

/** El padrón para un CUIT, antes de proponer el alias: un error queda para el aviso de `addClient`. */
async function lookupTaxpayer(
  context: Pick<ClientsContext, 'session'>,
  cuit: string,
): Promise<{ readonly error?: unknown; readonly taxpayer?: null | Taxpayer }> {
  try {
    return {
      taxpayer: await waitForPadron(context.session, Number(cuit)),
    };
  } catch (error) {
    if (isPromptCancellation(error)) {
      throw error;
    }

    return { error };
  }
}

/** Razón social, condición y domicilio del padrón, como los escribiría `clientes agregar`. */
export function taxpayerInput(taxpayer: Taxpayer): ClientInput {
  return {
    ...(taxpayer.name ? { nombre: taxpayer.name } : {}),
    ...(taxpayer.ivaCondition ? { condicionIva: taxpayer.ivaCondition } : {}),
    ...(taxpayer.address ? { domicilio: taxpayer.address } : {}),
  };
}

/** Lo que trajo el padrón, en una línea: así se ve qué se va a guardar. */
export function describeTaxpayer(taxpayer: Taxpayer): string {
  const separator = ` ${uiSymbol('separator')} `;
  const parts = [
    taxpayer.name ?? undefined,
    taxpayer.ivaCondition ? formatIvaConditionLabel(ivaConditionCode(taxpayer.ivaCondition)) : undefined,
    taxpayer.address ?? undefined,
  ].filter((part) => part !== undefined);

  return `Del padrón de ARCA: ${parts.join(separator)}.`;
}

type DocumentKind = 'cuil' | 'cuit' | 'dni' | 'exterior';

const DOCUMENT_PROMPTS = {
  cuil: { label: 'CUIL', validate: validateCuil },
  cuit: { label: 'CUIT', validate: validateCuit },
  dni: { label: 'DNI', validate: validateDni },
} as const;

/** Un CUIT ya escrito (y, si se consultó, lo que dijo el padrón): "Guardarlo como cliente" de Consultas. */
export interface ClientPreset {
  readonly cuit: string;
  readonly lookup?: { readonly error?: unknown; readonly taxpayer?: null | Taxpayer };
}

/**
 * El alias, con el propuesto (`proposeClientAlias`, o el de `ClientOffer.proposedAlias`) ya escrito: vacío lo omite.
 * Uno que ya tiene otro, se vuelve a pedir. Lo usan Agregar y "¿Guardamos a … como cliente?" después de emitir
 * (`save-client.flow.ts`). Con `mayBeSame`, el alias de un cliente que puede ser este mismo (uno del exterior, que se
 * sabe recién con el país) no se rechaza acá: lo decide `findExistingClient`, y si es de otro, `addClient`.
 */
export async function askAlias(
  store: Pick<ClientStore, 'findByAlias'>,
  proposal: string | undefined,
  mayBeSame: (owner: StoredClient) => boolean = () => false,
): Promise<Back | string | undefined> {
  let proposed = proposal;
  const takenByOther = async (alias: string) => {
    const owner = await store.findByAlias(alias);

    return owner !== undefined && !mayBeSame(owner) ? owner : undefined;
  };

  if (proposed !== undefined && (await takenByOther(proposed))) {
    proposed = undefined;
  }

  for (;;) {
    const answer = await askTextStep('Alias para encontrarlo:', {
      hint: '(vacío, sin alias)',
      previousAnswer: proposed,
      validate: (value) => {
        if (!value.trim()) {
          return true;
        }

        const alias = normalizeClientAlias(value);

        return alias.ok ? true : `El alias ${alias.reason}.`;
      },
    });

    if (answer === BACK || !answer.trim()) {
      return answer === BACK ? BACK : undefined;
    }

    const alias = normalizeClientAlias(answer);
    const taken = alias.ok ? await takenByOther(alias.value) : undefined;

    if (!taken) {
      return answer.trim();
    }

    writeTerminalOutput(
      noticePanel(`El alias "${answer.trim()}" ya es de ${clientDisplayName(taken)}: elegí otro.`, 'warning'),
    );
    proposed = answer.trim();
  }
}

/** Lo respondido en las preguntas de Agregar, un campo por paso. */
export interface AddState {
  readonly alias?: string;
  readonly cuitPais?: string;
  /** Los datos marcados en "¿Qué datos agregás?" que no quedaron vacíos. */
  readonly extras?: ExtraAnswers;
  readonly idImpositivo?: string;
  readonly kind?: DocumentKind;
  readonly lookup?: ClientPreset['lookup'];
  readonly more?: boolean;
  readonly nombre?: string;
  readonly number?: string;
  readonly paisDestino?: string;
  /** El documento ya está guardado: no hay más preguntas. */
  readonly saved?: StoredClient;
}

/** Los datos que se escriben en una pregunta propia, antes de "¿Agregás más datos?". */
type TextField = 'cuitPais' | 'idImpositivo' | 'nombre' | 'paisDestino';

/**
 * Lo cambiado en "¿Qué querés corregir?" (`undefined`, vaciado): pisa lo respondido, para que volver con Esc no lo
 * pierda. Responder de nuevo la pregunta de un dato lo reemplaza.
 */
export type Fixes = Map<EditField, ClientInput[EditField]>;

/** Lo cargado, como lo reciben `addClient` y `findExistingClient`. */
export function addInput(state: AddState, fixes: Fixes): ClientInput {
  const { alias, cuitPais, idImpositivo, kind, lookup, nombre, number, paisDestino } = state;
  const typed = { alias, cuitPais, idImpositivo, nombre, paisDestino };
  const input: Record<string, unknown> = {
    ...(kind && kind !== 'exterior' ? { [kind]: number } : {}),
    // Lo que trajo el padrón va en lo que se guarda, aunque `addClient` no lo consulte (testing, `consultarPadron`
    // apagado): la consulta ya se hizo, en el asistente o en Datos de un CUIT.
    ...(lookup?.taxpayer ? taxpayerInput(lookup.taxpayer) : {}),
    ...Object.fromEntries(Object.entries(typed).filter(([, value]) => value !== undefined)),
    ...(state.more ? state.extras : {}),
  };

  for (const [field, value] of fixes) {
    if (value === undefined) {
      delete input[field];
    } else {
      input[field] = value;
    }
  }

  return input as ClientInput;
}

/** Una pregunta de texto de Agregar: vuelve escrita (con lo corregido, si se corrigió) y sin nada no se carga. */
function textStep(
  field: TextField,
  fixes: Fixes,
  step: {
    readonly dependsOn: WizardStep<AddState>['dependsOn'];
    /** La pregunta y, si no puede quedar vacía, el mensaje; si puede, la aclaración de cómo omitirla. */
    readonly ask: (state: AddState) => { readonly message: string; readonly required?: string };
    readonly skip: (state: AddState) => boolean;
  },
): WizardStep<AddState> {
  return {
    dependsOn: step.dependsOn,
    name: field,
    skip: step.skip,
    run: async (state, { previous }) => {
      const { message, required } = step.ask(state);
      const answer = await askTextStep(message, {
        hint: required === undefined ? SKIP_HINT : undefined,
        previousAnswer: fixes.has(field) ? fixes.get(field)?.toString() : previous?.[field],
        validate: required === undefined ? undefined : (value) => (value.trim() ? true : required),
      });

      if (answer === BACK) {
        return BACK;
      }

      const value = answer.trim() || undefined;

      // Con otro país, el CUIT del país corregido era del anterior.
      if (field === 'paisDestino' && previous && previous.paisDestino !== value) {
        fixes.delete('cuitPais');
      }

      fixes.delete(field);

      return { [field]: value };
    },
  };
}

/**
 * Los pasos de Agregar: el documento y su número, lo que falte del nombre o, del exterior, sus datos, el alias y
 * "¿Agregás más datos?". Los que dependen del documento olvidan lo respondido si cambia: es otro cliente.
 */
export function addSteps(
  context: ClientsContext,
  fixes: Fixes,
  /** Con el CUIT ya escrito, sus dos preguntas no se hacen. */
  preset: boolean,
): ReadonlyArray<WizardStep<AddState>> {
  const { runtime } = context;
  const store = context.clients.store;
  /** El padrón ya consultado: volver al número no lo consulta de nuevo. Uno que falló, sí. */
  const lookups = new Map<string, ClientPreset['lookup']>();
  const sameDocument = ['tipo', { fields: ['number'], step: 'numero' }] as const;
  const foreign = (state: AddState) => state.kind === 'exterior';

  return [
    {
      name: 'tipo',
      run: async (_state, { previous }) => {
        const kind = await chooseStep<DocumentKind>(
          '¿Qué documento tiene?',
          [
            { name: 'CUIT', value: 'cuit' },
            { name: 'DNI', value: 'dni' },
            { name: 'CUIL', value: 'cuil' },
            { description: 'Para la factura E', name: 'Del exterior, sin documento', value: 'exterior' },
          ],
          previous?.kind,
        );

        if (kind === BACK) {
          return BACK;
        }

        if (previous && previous.kind !== kind) {
          fixes.clear();
        }

        return { kind };
      },
      skip: () => preset,
    },
    {
      dependsOn: ['tipo'],
      name: 'numero',
      skip: (state) => preset || foreign(state),
      run: async (state, { previous }) => {
        const kind = state.kind as Exclude<DocumentKind, 'exterior'>;
        const prompt = DOCUMENT_PROMPTS[kind];
        const answer = await askTextStep(`${prompt.label} del cliente:`, {
          previousAnswer: previous?.number,
          validate: prompt.validate,
        });

        if (answer === BACK) {
          return BACK;
        }

        const number = answer.replace(/\D/g, '');

        if (previous && previous.number !== number) {
          fixes.clear();
        }

        const saved = await store.findByDocument(number);
        let lookup = lookups.get(number);

        if (kind === 'cuit' && lookup === undefined && padronEnabled(runtime)) {
          lookup = await lookupTaxpayer(context, number);

          if (lookup.error === undefined) {
            lookups.set(number, lookup);
          }
        }

        if (!saved && lookup?.taxpayer) {
          writeTerminalOutput(noticePanel(describeTaxpayer(lookup.taxpayer), 'info'));
        }

        return { lookup, number, saved };
      },
    },
    textStep('nombre', fixes, {
      ask: (state) =>
        foreign(state)
          ? {
              message: 'Nombre o razón social del cliente del exterior:',
              required: 'Escribí el nombre o la razón social.',
            }
          : { message: 'Razón social o nombre:' },
      dependsOn: sameDocument,
      skip: (state) => state.saved !== undefined || Boolean(state.lookup?.taxpayer?.name),
    }),
    textStep('paisDestino', fixes, {
      ask: () => ({
        message: 'País (el código de ARCA, como 212, o su nombre):',
        required: 'Escribí el país: su código de ARCA o su nombre.',
      }),
      dependsOn: ['tipo'],
      skip: (state) => !foreign(state),
    }),
    textStep('cuitPais', fixes, {
      ask: () => ({ message: 'CUIT del país:' }),
      dependsOn: ['tipo', 'paisDestino'],
      skip: (state) => !foreign(state),
    }),
    textStep('idImpositivo', fixes, {
      ask: () => ({ message: 'ID impositivo del cliente en su país:' }),
      dependsOn: ['tipo'],
      skip: (state) => !foreign(state),
    }),
    {
      // El propuesto sale del nombre: con otro, el alias se propone de nuevo.
      dependsOn: [...sameDocument, 'nombre'],
      name: 'alias',
      skip: (state) => state.saved !== undefined,
      run: async (state, { previous }) => {
        const proposal = previous ? previous.alias : proposeClientAlias(state.lookup?.taxpayer?.name ?? state.nombre);
        const alias = await askAlias(
          store,
          fixes.has('alias') ? fixes.get('alias')?.toString() : proposal,
          foreign(state) ? isForeignClient : undefined,
        );

        if (alias === BACK) {
          return BACK;
        }

        fixes.delete('alias');

        return { alias };
      },
    },
    {
      name: 'mas',
      skip: (state) => state.saved !== undefined,
      run: async (_state, { previous }) => {
        // El que guarda es el "No" (el ✓); el "Sí" abre la lista de datos para sumarle otros (el ✎). No es `confirm`:
        // acá Esc vuelve al alias en vez de contar como "No".
        const more = await chooseOne<Back | boolean>(
          '¿Agregás más datos?',
          [actionChoice('edit', 'Sí, agregar más datos', true), actionChoice('check', 'No, guardarlo así', false)],
          previous?.more ?? false,
          { escapeValue: BACK },
        );

        return more === BACK ? BACK : { more };
      },
    },
    {
      dependsOn: sameDocument,
      name: 'datos',
      skip: (state) => !state.more,
      run: async (state, { memo }) => {
        const stored = memo.get<ExtrasMemo>() ?? { answers: {}, marked: [] };
        let { answers, marked } = stored;

        // Lo corregido de un dato de esta lista entra marcado y escrito.
        for (const { id } of EXTRA_FIELDS) {
          if (id !== 'habitual' && fixes.has(id)) {
            const value = fixes.get(id);

            answers = { ...answers, [id]: value };
            marked = [...marked.filter((field) => field !== id), ...(value === undefined ? [] : [id])];
            fixes.delete(id);
          }
        }

        const choices = EXTRA_FIELDS.filter((field) => !foreign(state) || field.id !== 'condicionIva').map((field) => ({
          ...(field.description ? { description: field.description } : {}),
          name: field.label,
          value: field.id,
        }));

        // Esc en la primera pregunta de los datos vuelve a "¿Qué datos agregás?", con lo marcado y lo respondido.
        for (;;) {
          const fields = await chooseManyStep('¿Qué datos agregás?', choices, marked);

          if (fields === BACK) {
            memo.set<ExtrasMemo>({ answers, marked });

            return BACK;
          }

          const result = await askExtras(
            fields,
            answers,
            {
              bankAccounts: listBankAccounts(runtime.config),
              condicionIva: state.lookup?.taxpayer?.ivaCondition ?? undefined,
              domicilio: state.lookup?.taxpayer?.address ?? undefined,
            },
            // Los de la E para uno del exterior, como `addClient` (`habitualFamilyOf`).
            foreign(state) ? 'e' : 'abc',
          );

          answers = result.answers;
          marked = fields;

          if (!result.back) {
            memo.set<ExtrasMemo>({ answers, marked });

            // Solo lo marcado en esta vuelta, y lo que no quedó vacío.
            return {
              extras: Object.fromEntries(
                fields.flatMap((field) => (answers[field] === undefined ? [] : [[field, answers[field]]])),
              ) as ExtraAnswers,
            };
          }
        }
      },
    },
  ];
}
