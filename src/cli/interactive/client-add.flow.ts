import { ivaConditionCode } from '../../modules/billing/arca-codes';
import { formatIvaConditionLabel } from '../../modules/billing/billing.labels';
import type { BillingIvaCondition } from '../../modules/billing/billing.schemas';
import { addClient } from '../../modules/clients/client-actions';
import type { HabitualFamily } from '../../modules/clients/client-habitual';
import type { ClientInput } from '../../modules/clients/client-input';
import { clientDisplayName, normalizeClientAlias, proposeClientAlias } from '../../modules/clients/client-rules';
import type { ClientStore, StoredClient } from '../../modules/clients/client-store';
import { formatClientAsText } from '../../modules/clients/clients.presenter';
import { type BankAccounts, listBankAccounts } from '../../modules/config/bank-accounts';
import { isPadronLookupEnabled } from '../../modules/config/config.schemas';
import { validateCuil, validateCuit, validateDni } from '../../modules/interactive/validators';
import { BACK, type Back } from '../../modules/interactive/wizard';
import type { Taxpayer } from '../../modules/padron/padron';
import { ArcaPadronGateway } from '../../services/arca/arca-padron.gateway';
import { noticePanel, uiSymbol, writeTerminalOutput } from '../../ui';

import { waitForArca } from './arca-wait';
import { correctClientInput } from './client-correct';
import { askNewHabitual } from './client-habitual';
import {
  clientErrorField,
  type ClientsContext,
  type ClientsOutcome,
  type ClientsRuntime,
  countriesOf,
  isCorrectableClientError,
  ivaConditionChoices,
  LOCAL_DATA_WARNINGS,
  PADRON_WARNINGS,
  padronOptions,
  splitEmails,
  validateEmails,
  writeClientSaveError,
  writeClientWarnings,
} from './clients-shared';
import { askTextStep, chooseManyStep, chooseStep, confirm, isPromptCancellation } from './prompts';
import { SKIP_HINT } from './text-hints';

/*
 * "Agregar un cliente" del menú Clientes y "Guardarlo como cliente" de Datos de un CUIT (CLIENTES-1 PR 4, P3 a): corto,
 * con el padrón y el alias propuesto, y "¿Agregás más datos?". Cada dato es un flag de `arcli clientes agregar`.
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
      taxpayer: await waitForArca('Consultando el padrón...', () =>
        new ArcaPadronGateway(context.session().arca).getTaxpayer(Number(cuit)),
      ),
    };
  } catch (error) {
    if (isPromptCancellation(error)) {
      throw error;
    }

    return { error };
  }
}

/** Razón social, condición y domicilio del padrón, como los escribiría `clientes agregar`. */
function taxpayerInput(taxpayer: Taxpayer): ClientInput {
  return {
    ...(taxpayer.name ? { nombre: taxpayer.name } : {}),
    ...(taxpayer.ivaCondition ? { condicionIva: taxpayer.ivaCondition } : {}),
    ...(taxpayer.address ? { domicilio: taxpayer.address } : {}),
  };
}

/** Lo que trajo el padrón, en una línea: así se ve qué se va a guardar. */
function describeTaxpayer(taxpayer: Taxpayer): string {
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
 * (`save-client.flow.ts`).
 */
export async function askAlias(
  store: Pick<ClientStore, 'findByAlias'>,
  proposal: string | undefined,
): Promise<Back | string | undefined> {
  let proposed = proposal;

  if (proposed !== undefined && (await store.findByAlias(proposed))) {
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
    const taken = alias.ok ? await store.findByAlias(alias.value) : undefined;

    if (!taken) {
      return answer.trim();
    }

    writeTerminalOutput(
      noticePanel(`El alias "${answer.trim()}" ya es de ${clientDisplayName(taken)}: elegí otro.`, 'warning'),
    );
    proposed = answer.trim();
  }
}

/** Los datos de "¿Agregás más datos?", en el orden en que se preguntan. */
type ExtraField =
  'condicionIva' | 'contacto' | 'domicilio' | 'emails' | 'habitual' | 'nombreFantasia' | 'notas' | 'telefono';

const EXTRA_FIELDS: ReadonlyArray<{ readonly description?: string; readonly id: ExtraField; readonly label: string }> =
  [
    { id: 'nombreFantasia', label: 'Nombre de fantasía' },
    { id: 'condicionIva', label: 'Condición frente al IVA' },
    { id: 'domicilio', label: 'Domicilio' },
    { id: 'emails', label: 'Emails' },
    { id: 'telefono', label: 'Teléfono' },
    { id: 'contacto', label: 'Persona de contacto' },
    { id: 'notas', label: 'Notas' },
    { description: 'Lo que casi siempre le facturás', id: 'habitual', label: 'Valores habituales' },
  ];

/** Lo respondido en "¿Agregás más datos?", por dato: vuelve escrito si se vuelve a la lista y se marca otra vez. */
type ExtraAnswers = Partial<Pick<ClientInput, ExtraField>>;

interface ExtraDefaults {
  /** Las cuentas de la config, para la cuenta bancaria habitual. */
  readonly bankAccounts: BankAccounts;
  readonly condicionIva?: BillingIvaCondition;
  readonly domicilio?: string;
}

/** La pregunta de un dato extra, con lo respondido antes (o lo del padrón) escrito. Vacío, no se carga. */
async function askExtra(
  field: ExtraField,
  answers: ExtraAnswers,
  defaults: ExtraDefaults,
  family: HabitualFamily,
): Promise<Back | ExtraAnswers> {
  if (field === 'habitual') {
    const habitual = await askNewHabitual(family, defaults.bankAccounts, answers.habitual);

    return habitual === BACK ? BACK : { habitual: Object.keys(habitual).length > 0 ? habitual : undefined };
  }

  if (field === 'condicionIva') {
    const condition = await chooseStep(
      'Condición frente al IVA:',
      ivaConditionChoices(),
      answers.condicionIva ?? defaults.condicionIva,
      undefined,
      { filter: true },
    );

    return condition === BACK ? BACK : { condicionIva: condition };
  }

  const label = EXTRA_FIELDS.find((entry) => entry.id === field)?.label ?? field;
  const answered = field === 'emails' ? answers.emails?.join(', ') : answers[field];
  const answer = await askTextStep(`${field === 'emails' ? 'Emails, separados por coma' : label}:`, {
    hint: SKIP_HINT,
    previousAnswer: answered ?? (field === 'domicilio' ? defaults.domicilio : undefined),
    validate: field === 'emails' ? validateEmails : undefined,
  });

  if (answer === BACK) {
    return BACK;
  }

  if (field === 'emails') {
    return { emails: answer.trim() ? splitEmails(answer) : undefined };
  }

  return { [field]: answer.trim() || undefined };
}

/**
 * Los datos marcados, de a uno: Esc vuelve al anterior y, desde el primero, a "¿Qué datos agregás?" (`back`). Lo
 * respondido vuelve en `answers` en los dos casos, para no escribirlo de nuevo.
 */
async function askExtras(
  fields: readonly ExtraField[],
  answers: ExtraAnswers,
  defaults: ExtraDefaults,
  family: HabitualFamily,
): Promise<{ readonly answers: ExtraAnswers; readonly back: boolean }> {
  let current = answers;
  let index = 0;

  while (index >= 0 && index < fields.length) {
    const answer = await askExtra(fields[index] as ExtraField, current, defaults, family);

    if (answer === BACK) {
      index -= 1;
      continue;
    }

    current = { ...current, ...answer };
    index += 1;
  }

  return { answers: current, back: index < 0 };
}

/** El documento y su número, o los datos de uno del exterior. BACK vuelve a la pregunta anterior. */
async function askDocument(): Promise<
  Back | { readonly kind: Exclude<DocumentKind, 'exterior'>; readonly number: string } | { readonly kind: 'exterior' }
> {
  for (;;) {
    const kind = await chooseStep<DocumentKind>('¿Qué documento tiene?', [
      { name: 'CUIT', value: 'cuit' },
      { name: 'DNI', value: 'dni' },
      { name: 'CUIL', value: 'cuil' },
      { description: 'Para la factura E', name: 'Del exterior, sin documento', value: 'exterior' },
    ]);

    if (kind === BACK || kind === 'exterior') {
      return kind === BACK ? BACK : { kind };
    }

    const prompt = DOCUMENT_PROMPTS[kind];
    const answer = await askTextStep(`${prompt.label} del cliente:`, { validate: prompt.validate });

    if (answer !== BACK) {
      return { kind, number: answer.replace(/\D/g, '') };
    }
  }
}

/** Los datos de un cliente del exterior: nombre, país, y su CUIT del país o su ID impositivo. */
async function askForeign(): Promise<Back | ClientInput> {
  const name = await askTextStep('Nombre o razón social del cliente del exterior:', {
    validate: (value) => (value.trim() ? true : 'Escribí el nombre o la razón social.'),
  });

  if (name === BACK) {
    return BACK;
  }

  const country = await askTextStep('País (el código de ARCA, como 212, o su nombre):', {
    validate: (value) => (value.trim() ? true : 'Escribí el país: su código de ARCA o su nombre.'),
  });

  if (country === BACK) {
    return BACK;
  }

  const countryCuit = await askTextStep('CUIT del país:', { hint: SKIP_HINT });

  if (countryCuit === BACK) {
    return BACK;
  }

  const taxId = await askTextStep('ID impositivo del cliente en su país:', { hint: SKIP_HINT });

  if (taxId === BACK) {
    return BACK;
  }

  return {
    nombre: name.trim(),
    paisDestino: country.trim(),
    ...(countryCuit.trim() ? { cuitPais: countryCuit.trim() } : {}),
    ...(taxId.trim() ? { idImpositivo: taxId.trim() } : {}),
  };
}

/**
 * Agregar corto (P3 a): el documento (o del exterior), el padrón con CUIT en producción, el nombre si el padrón no lo
 * trajo, el alias propuesto y "¿Agregás más datos?". Termina con la ficha y el pie "Guardado". Con `preset`, el CUIT
 * ya está escrito (y el padrón ya consultado). Uno ya guardado abre su ficha: de ahí se le puede emitir (`menu`).
 */
export async function addClientFlow(
  context: ClientsContext,
  openSheet: (client: StoredClient) => Promise<ClientsOutcome>,
  preset?: ClientPreset,
): Promise<ClientsOutcome> {
  const { runtime } = context;
  const store = context.clients.store;
  const document = preset ? { kind: 'cuit' as const, number: preset.cuit } : await askDocument();

  if (document === BACK) {
    return 'seguir';
  }

  let input: ClientInput;
  let lookup = preset?.lookup;

  if (document.kind === 'exterior') {
    const foreign = await askForeign();

    if (foreign === BACK) {
      return 'seguir';
    }

    input = foreign;
  } else {
    const saved = await store.findByDocument(document.number);

    if (saved) {
      writeTerminalOutput(noticePanel(`Ya está guardado como ${clientDisplayName(saved)}.`, 'info'));
      return openSheet(saved);
    }

    input = { [document.kind]: document.number };

    if (document.kind === 'cuit' && lookup === undefined && padronEnabled(runtime)) {
      lookup = await lookupTaxpayer(context, document.number);
    }

    if (lookup?.taxpayer) {
      writeTerminalOutput(noticePanel(describeTaxpayer(lookup.taxpayer), 'info'));
      // Lo que trajo el padrón va en lo que se guarda, aunque `addClient` no lo consulte (testing, `consultarPadron`
      // apagado): la consulta ya se hizo, en el asistente o en Datos de un CUIT.
      input = { ...input, ...taxpayerInput(lookup.taxpayer) };
    }

    if (!lookup?.taxpayer?.name) {
      const name = await askTextStep('Razón social o nombre:', { hint: SKIP_HINT });

      if (name === BACK) {
        return 'seguir';
      }

      input = name.trim() ? { ...input, nombre: name.trim() } : input;
    }
  }

  const alias = await askAlias(store, proposeClientAlias(lookup?.taxpayer?.name ?? input.nombre));

  if (alias === BACK) {
    return 'seguir';
  }

  input = alias === undefined ? input : { ...input, alias };

  // El que guarda es el "No" (el ✓); el "Sí" abre la lista de datos para sumarle otros (el ✎).
  const more = await confirm('¿Agregás más datos?', 'Sí, agregar más datos', 'No, guardarlo así', undefined, {
    defaultAnswer: false,
    icons: { no: 'check', yes: 'edit' },
  });

  if (more) {
    const choices = EXTRA_FIELDS.filter((field) => document.kind !== 'exterior' || field.id !== 'condicionIva').map(
      (field) => ({
        ...(field.description ? { description: field.description } : {}),
        name: field.label,
        value: field.id,
      }),
    );
    let marked: readonly ExtraField[] = [];
    let answers: ExtraAnswers = {};

    // Esc en la primera pregunta de los datos vuelve a "¿Qué datos agregás?", con lo marcado y lo respondido; Esc acá
    // lo guarda con lo que ya tiene.
    for (;;) {
      const fields = await chooseManyStep('¿Qué datos agregás?', choices, marked);

      if (fields === BACK) {
        break;
      }

      const result = await askExtras(
        fields,
        answers,
        {
          bankAccounts: listBankAccounts(runtime.config),
          condicionIva: lookup?.taxpayer?.ivaCondition ?? undefined,
          domicilio: lookup?.taxpayer?.address ?? undefined,
        },
        // Los de la E para uno del exterior, como `addClient` (`habitualFamilyOf`).
        document.kind === 'exterior' ? 'e' : 'abc',
      );

      answers = result.answers;

      if (!result.back) {
        // Solo lo marcado en esta vuelta, y lo que no quedó vacío.
        const chosen = Object.fromEntries(
          fields.flatMap((field) => (answers[field] === undefined ? [] : [[field, answers[field]]])),
        ) as ExtraAnswers;

        input = { ...input, ...chosen };
        break;
      }

      marked = fields;
    }
  }

  let result: Awaited<ReturnType<typeof addClient>>;

  // Un error que se arregla cambiando un dato (un país que no existe, un alias que otro ARCLI tomó en el medio) se
  // avisa y abre "¿Qué querés corregir?" con lo cargado, en vez de perderlo.
  for (;;) {
    try {
      result = await addClient(store, input, {
        bankAccounts: listBankAccounts(runtime.config).accounts,
        countries: countriesOf(context),
        // Con el padrón ya consultado, `addClient` lo reusa en producción (anota cuándo se consultó) y no avisa en
        // testing.
        padron: padronOptions(
          context,
          lookup,
          lookup?.taxpayer ? runtime.environment === 'produccion' : isPadronLookupEnabled(runtime.config),
        ),
      });
      break;
    } catch (error) {
      if (!isCorrectableClientError(error)) {
        throw error;
      }

      writeClientSaveError(error);

      const corrected = await correctClientInput(input, clientErrorField(error), document.kind === 'exterior');

      if (corrected === BACK) {
        return 'seguir';
      }

      input = corrected;
    }
  }

  writeTerminalOutput(
    formatClientAsText(result.client, { bankAccounts: listBankAccounts(runtime.config).accounts, saved: true }),
  );
  writeClientWarnings(PADRON_WARNINGS, result.warnings);
  writeClientWarnings(LOCAL_DATA_WARNINGS, context.clients.takeBackupWarnings());

  return 'seguir';
}
