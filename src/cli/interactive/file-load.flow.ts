import { statSync } from 'node:fs';

import { AppError } from '../../lib/errors/app-error';
import { describeFileError, errorText } from '../../lib/files/file-error';
import { rowOf } from '../../lib/text/batch-place';
import type { Clock } from '../../lib/time/clock';
import { billingDefaultsFromConfig } from '../../modules/billing/billing.defaults';
import { emitBilling, planBillingEmission } from '../../modules/billing/billing.emission';
import type { BillingInputPlan } from '../../modules/billing/billing.input-plan';
import { type BillingPreviewItem, previewBilling, withSavedWarnings } from '../../modules/billing/billing.preview';
import type { BillingCommandInput } from '../../modules/billing/billing.schemas';
import { unsentAfterBillingPreview } from '../../modules/billing/billing.unsent';
import { isEnvironmentError } from '../../modules/billing/voucher-review';
import type { VoucherKindDefinition } from '../../modules/catalog/voucher-kind.types';
import { formatVoucherWithArticle } from '../../modules/catalog/voucher-names';
import { canCompleteSavedClientFromPadron } from '../../modules/clients/saved-client';
import type { ArcliConfig } from '../../modules/config/config.schemas';
import { isEquivalentCommandShown, isPadronLookupEnabled } from '../../modules/config/config.schemas';
import { fileVoucherKindGroups } from '../../modules/interactive/associated-kinds';
import { buildFileEquivalentCommand } from '../../modules/interactive/equivalent-command';
import { BACK, type Back } from '../../modules/interactive/wizard';
import type { SavedWarnings } from '../../modules/saved-warnings/saved-warnings';
import { systemClock } from '../../services/time/system-clock';
import { noticePanel, writeTerminalOutput } from '../../ui';
import { type BillingFile, readBillingFile } from '../billing-file';
import { applyEmitDecision } from '../commands/billing.command.interactive-preview';
import { loadBillingSourcePlan } from '../commands/billing.command.parser';
import { deliverBillingOutcome } from '../commands/billing.command.shared';
import { batchScheduleError } from '../commands/schedule-flag';
import { formatEmissionQuestion, NOTHING_EMITTED_NOTICE } from '../emission-texts';
import { recordEmission } from '../emitted-vouchers';
import { savedClientsAccess } from '../local-clients';
import { batchIdFor, LOCAL_RECORDS_WAITING_TEXT, openLocalPendings, openLocalVoucherRecords } from '../local-records';
import { emitUnlessRepeated } from '../repeated-sale';
import { ReportedError } from '../reported-error';
import { savedWarningsFor } from '../saved-warnings';
import { voucherEmailWarner } from '../voucher-email';

import { emitWaitingForArca, waitForArca } from './arca-wait';
import { reviewBatch } from './batch-review';
import { chooseDataToEdit, closeWithEmission } from './emission-closing';
import { askEmission, EDIT_DATA, SCHEDULE } from './emission-prompt';
import { equivalentCommandPanel } from './equivalent-command-panel';
import { askEdits, editableRows, fileEdits, toJsonKeys } from './file-load-edits';
import { createEmissionIssuer, type IssuerMemo } from './issuer';
import { chooseKindInTwoSteps } from './kind-two-steps';
import { failOfferingPending, showErrorAndOffer } from './offer-pending';
import { assertOutputVisible } from './output-guard';
import { askPathStep } from './prompts';
import { assistantItems, itemsUseStore } from './saved-items';
import { assistantPreviewGateways, billingEmissionClosing, type InteractiveSession } from './session';
import { showAssistantError } from './show-assistant-error';

/*
 * "Cargar un archivo": lo de `--cargar` (un JSON con un comprobante o un lote, o una planilla) en el asistente. Se elige el comprobante, como
 * en el comando (`arcli fc --cargar`), y después el archivo; se valida igual que `--cargar` y se ve la vista previa de
 * cada uno. Un lote se recorre con la misma vista del comando (sacar, Enter, Esc) y además se edita uno con `e`.
 */

const KIND_QUESTION = '¿Qué comprobante querés emitir?';
const FILE_QUESTION = '¿Qué archivo cargamos?';
const FILE_EXTENSIONS = ['.json', '.csv'] as const;

/** Después de un archivo que no sirve: nada se emitió y se elige otro. */
const CHOOSE_ANOTHER_NOTICE = 'No se emitió nada. Corregí el archivo y cargalo de nuevo, o elegí otro.';

/** Un comprobante editado que no pasa la validación: queda como estaba. */
const EDIT_REJECTED_NOTICE = 'El comprobante quedó como estaba: corregí el dato o volvé con Esc.';

/** Lo leído del archivo, validado como `--cargar`, con la vista previa de cada uno. */
interface LoadedFile {
  readonly kind: VoucherKindDefinition;
  readonly path: string;
  readonly plan: BillingInputPlan;
  readonly items: readonly BillingPreviewItem[];
  /** Cada comprobante como está en el archivo, por su lugar: lo editado se escribe acá, con las claves del JSON. */
  readonly sources: Map<number, Record<string, unknown>>;
  readonly savedClients: ReturnType<typeof savedClientsAccess>;
}

/** Un error del archivo (que no existe, que no es JSON, sus comprobantes): se muestra y se elige otro. */
function isFileError(error: unknown): boolean {
  return error instanceof AppError && !isEnvironmentError(error);
}

/**
 * Un error al leer que no es de `--cargar` (sin permiso, por ejemplo): el mismo texto que el de `--cargar` ("No se pudo
 * abrir ~/…/lote.json: no tenés permiso.") con qué hacer, sin cortar ARCLI.
 */
function unreadableFileMessage(error: unknown): string {
  const described = describeFileError(error);

  return described ? `${described.message} ${described.suggestion}` : `No se pudo leer el archivo: ${errorText(error)}`;
}

/**
 * Lo que se pega o se escribe en el campo: el archivo tiene que existir y poderse leer, con el mismo error que
 * `--cargar`. Lo de adentro se valida después, con ARCA. Corre dentro del manejo de teclas del campo: ningún error se
 * escapa, cualquiera que no sea de `--cargar` (un archivo o una carpeta sin permiso) es un mensaje debajo del campo.
 */
function validateFilePath(path: string, { shortcut }: VoucherKindDefinition): string | true {
  try {
    if (statSync(path, { throwIfNoEntry: false })?.isDirectory()) {
      return 'Es una carpeta: elegí un archivo .json o .csv de adentro (Tab completa).';
    }

    readBillingFile(path, shortcut, systemClock.now());

    return true;
  } catch (error) {
    return error instanceof AppError ? error.message : unreadableFileMessage(error);
  }
}

/** Como `--cargar`: los clientes guardados de la clave `cliente`, los valores por defecto de la config y las reglas. */
function loadPlan(
  session: InteractiveSession,
  file: Pick<LoadedFile, 'kind' | 'savedClients'>,
  read: BillingFile,
  clock: Clock = systemClock,
) {
  const { config, environment } = session.runtime;

  return loadBillingSourcePlan(
    { flags: {}, ...read },
    file.kind.shortcut,
    billingDefaultsFromConfig(config),
    {
      find: file.savedClients.find,
      items: file.savedClients.items,
      list: file.savedClients.list,
      padron: canCompleteSavedClientFromPadron(environment, isPadronLookupEnabled(config)),
    },
    clock,
  );
}

/** Sin `savedWarnings` para uno editado de un lote: esos avisos miran todos juntos (`withSavedWarnings`). */
function previewPlan(
  session: InteractiveSession,
  plan: BillingInputPlan,
  savedWarnings?: SavedWarnings,
): Promise<BillingPreviewItem[]> {
  const emailWarnings = voucherEmailWarner(session.runtime.config);

  return waitForArca(
    'Consultando ARCA...',
    () =>
      previewBilling({
        clock: systemClock,
        gateways: assistantPreviewGateways(session),
        inputWarnings: (input) => emailWarnings(input, true),
        savedWarnings,
        namesOptions: false,
        plan,
        runtime: session.runtime,
      }),
    { pending: true },
  );
}

/**
 * La vista previa de un plan, con todos sus comprobantes para emitir. Si falla porque ARCA no contesta, ofrece dejarlos
 * pendientes: con "Sí" se vuelve al menú; con "No", el error sale ya mostrado, con su causa.
 */
async function previewOrLeave(session: InteractiveSession, plan: BillingInputPlan): Promise<BillingPreviewItem[]> {
  const { runtime } = session;

  try {
    return await previewPlan(session, plan, savedWarningsFor(runtime, plan.rows));
  } catch (error) {
    const left = await showErrorAndOffer(error, {
      environment: runtime.environment,
      isBatch: plan.total > 1,
      pendings: openLocalPendings(runtime),
      rows: plan.rows,
      unsent: unsentAfterBillingPreview(error, {
        clock: systemClock,
        loteId: batchIdFor(plan.isBatch),
        plan,
        runtime,
        wasForEmission: () => true,
      }),
    });

    if (left === undefined) {
      throw error;
    }

    throw left ? new ReportedError(error) : new DeclinedPending(error);
  }
}

/** Se dijo que no: sigue como si no se hubiera preguntado, sin repetir el error. */
class DeclinedPending extends ReportedError {}

/** Un error que el flujo muestra y con el que sigue (`isFileError`). Los demás vuelven al menú. */
async function showFileError(error: unknown, notice: string): Promise<void> {
  if (!isFileError(error instanceof DeclinedPending ? error.cause : error)) {
    throw error;
  }

  await showAssistantError(error);
  writeTerminalOutput(noticePanel(notice, 'muted'));
}

/** El archivo leído y validado, o `undefined` si no sirve (el error ya se mostró). */
async function loadFile(
  session: InteractiveSession,
  kind: VoucherKindDefinition,
  path: string,
): Promise<LoadedFile | undefined> {
  // Se abre solo si el archivo nombra un cliente o un ítem guardado, o pide guardar uno.
  const savedClients = savedClientsAccess(session.runtime.config);

  try {
    const read = readBillingFile(path, kind.shortcut, systemClock.now());
    const { notice, source } = read;

    if (notice !== undefined) {
      writeTerminalOutput(noticePanel(notice, 'warning'));
    }

    const plan = await loadPlan(session, { kind, savedClients }, read);
    const items = await previewOrLeave(session, plan);
    const raw = Array.isArray(source) ? source : [source];
    const sources = new Map(raw.map((item, position) => [position + 1, item as Record<string, unknown>]));

    return { items, kind, path, plan, savedClients, sources };
  } catch (error) {
    await showFileError(error, CHOOSE_ANOTHER_NOTICE);

    return undefined;
  }
}

/**
 * El JSON no lleva de qué ítem guardado salió cada renglón: se vuelve a poner, para anotar su último uso. `links` son
 * los renglones editados o, sin tocar los ítems, los del comprobante de antes; con el monto escrito, ninguno.
 */
function withSavedLinks(item: BillingPreviewItem, links: BillingCommandInput['items']) {
  const items = item.input.items?.map((line, position) => ({
    ...line,
    savedItem: links?.[position]?.savedItem ?? line.savedItem,
  }));

  return items ? { ...item, input: { ...item.input, items } } : item;
}

/**
 * Vuelve a validar solo el comprobante `index` con lo editado, como `--cargar` validaría el archivo con ese cambio, y
 * arma su vista previa. Si no pasa, muestra el error (con su lugar en el lote) y devuelve `undefined`: queda como
 * estaba.
 */
async function revalidate(
  session: InteractiveSession,
  file: LoadedFile,
  previous: BillingPreviewItem,
  patch: Partial<BillingCommandInput>,
): Promise<BillingPreviewItem | undefined> {
  const { index } = previous;
  const { rows } = file.plan;
  const source = { ...file.sources.get(index), ...toJsonKeys(patch) };

  try {
    // En un lote, como un lote de uno: las mismas reglas de un comprobante del lote, con su lugar en el archivo.
    const plan = await loadPlan(session, file, {
      rows: rows && [rowOf(index, rows) ?? index],
      source: file.plan.isBatch ? [source] : source,
    });
    // En un lote, los demás siguen en la vista: acá no se deja nada pendiente.
    const [item] = await (file.items.length > 1 ? previewPlan : previewOrLeave)(
      session,
      file.plan.isBatch
        ? {
            ...plan,
            inputIndexes: plan.inputIndexes.map(() => index),
            invalidItems: plan.invalidItems.map((error) => ({ ...error, index })),
            rows,
            total: file.plan.total,
          }
        : plan,
    );

    if (!item) {
      throw new Error('La vista previa del comprobante editado terminó sin resultado.');
    }

    file.sources.set(index, source);

    return withSavedLinks(item, 'items' in patch ? patch.items : previous.input.items);
  } catch (error) {
    await showFileError(error, EDIT_REJECTED_NOTICE);

    return undefined;
  }
}

/**
 * Editar un comprobante del lote: "¿Qué datos cambiamos?", sus preguntas y la validación de ese solo. Devuelve el
 * comprobante con su vista previa nueva, o `undefined` si se volvió sin cambiar nada.
 */
async function editBatchItem(
  session: InteractiveSession,
  file: LoadedFile,
  item: BillingPreviewItem,
): Promise<BillingPreviewItem | undefined> {
  const edits = fileEdits(file.kind, assistantItems(session.runtime.config));
  let marked: readonly string[] = [];

  for (;;) {
    const ids = await chooseDataToEdit(editableRows(edits, item.input), marked, 'archivo');

    if (ids.length === 0) {
      return undefined;
    }

    marked = ids;

    const patch = await askEdits(edits, item.input, ids);
    const edited = patch === BACK ? undefined : await revalidate(session, file, item, patch);

    if (edited) {
      return edited;
    }
  }
}

function fileCommand(session: InteractiveSession, file: LoadedFile): string {
  return buildFileEquivalentCommand(file.kind.shortcut, file.path, {
    environment: session.runtime.environment,
    platform: process.platform,
  });
}

/**
 * Un lote: la vista del comando, que además edita (`e`). Después de elegir, el comando equivalente (si van todos, sin
 * sacar ni editar ninguno) y "¿Emitimos?"; Esc ahí vuelve a la vista con lo marcado. Emite los marcados como `--cargar`
 * y muestra el resultado del lote con la misma vista. El banner de testing va una sola vez, al abrir la vista.
 */
async function reviewAndEmitBatch(
  session: InteractiveSession,
  file: LoadedFile,
  issuerMemo: IssuerMemo,
): Promise<void> {
  const { runtime } = session;
  let items = file.items;
  let kept: readonly number[] | undefined;
  let current: number | undefined;
  let edited = false;

  for (let first = true; ; first = false) {
    const answer = await reviewBatch({
      banner: first,
      current,
      editable: true,
      environment: runtime.environment,
      items,
      kept,
      raw: false,
      rows: file.plan.rows,
    });

    if (answer === false) {
      writeTerminalOutput(noticePanel(NOTHING_EMITTED_NOTICE, 'muted'));

      return;
    }

    if ('edit' in answer) {
      const item = items.find(({ index }) => index === answer.edit);
      const replaced = item ? await editBatchItem(session, file, item) : undefined;

      if (replaced) {
        items = await withSavedWarnings(
          items.map((other) => (other.index === replaced.index ? replaced : other)),
          savedWarningsFor(runtime, file.plan.rows),
        );
        edited = true;
      }

      kept = answer.kept;
      current = answer.edit;
      continue;
    }

    const chosenIndexes = answer;
    const chosen = items.filter(({ index }) => chosenIndexes.includes(index));

    kept = chosenIndexes;

    // `--emitir` emite todo el archivo: con uno sacado o editado, el comando no haría lo mismo.
    const command =
      !edited && chosen.length === items.length && isEquivalentCommandShown(runtime.config)
        ? fileCommand(session, file)
        : undefined;

    if (command !== undefined) {
      writeTerminalOutput(equivalentCommandPanel(command));
    }

    const count = chosen.length;
    const issuer = createEmissionIssuer(
      runtime.config,
      chosen.map(({ input }) => input),
      issuerMemo,
    );
    const choice = await issuer.confirm((plan) =>
      askEmission(
        formatEmissionQuestion(
          count > 1 ? `los ${count} comprobantes` : formatVoucherWithArticle(file.kind),
          runtime.environment,
        ),
        plan,
        'volver',
        // Con el comando arriba, la tecla c lo copia, como en un comprobante suelto.
        { ...(command === undefined ? {} : { copyCommand: () => command }), editable: false, schedulable: true },
      ),
    );

    // Un lote no se programa: se dice por qué, con el texto del comando, y se sigue en la vista.
    if (choice === SCHEDULE) {
      await showAssistantError(batchScheduleError(false));
      continue;
    }

    // Sin `editable` no se ofrece "No, editar datos": en el lote se edita desde la vista.
    if (choice === BACK || choice === EDIT_DATA) {
      continue;
    }

    if (!choice) {
      writeTerminalOutput(noticePanel(NOTHING_EMITTED_NOTICE, 'muted'));

      return;
    }

    await emitBatch(session, file, {
      config: issuer.config(),
      decided: applyEmitDecision(chosen, choice, issuer),
      excluded: items.filter((item) => !chosen.includes(item)).map(({ index }) => index),
    });

    return;
  }
}

/** Emite lo elegido como `--cargar`: el mismo caso de uso, el mismo resultado del lote y la misma vista. */
async function emitBatch(
  session: InteractiveSession,
  file: LoadedFile,
  chosen: {
    /** Con los datos del emisor completados antes de emitir. */
    readonly config: ArcliConfig;
    readonly decided: ReturnType<typeof applyEmitDecision>;
    readonly excluded: readonly number[];
  },
): Promise<void> {
  const { runtime } = session;
  const { config, decided, excluded } = chosen;
  const { isBatch, rows, total } = file.plan;
  const pendings = openLocalPendings(runtime);

  // Los ítems elegidos o guardados al editar: su base, para anotar el último uso.
  const usedItems = file.savedClients.itemStore()
    ? undefined
    : itemsUseStore(
        runtime.config,
        decided.flatMap(({ input }) => input.items ?? []),
      );

  await assertOutputVisible();
  await emitUnlessRepeated(
    {
      asks: true,
      cleanUp: pendings.cleanUp,
      environment: runtime.environment,
      isBatch,
      rows,
      writeNotices: pendings.writeNotices,
    },
    ({ seenSales, willAsk }) =>
      emitWaitingForArca(
        `Emitiendo ${decided.length > 1 ? `${decided.length} comprobantes` : formatVoucherWithArticle(file.kind)} en ARCA...`,
        (interruption, setSpinnerText) =>
          emitBilling({
            ...interruption,
            clients: file.savedClients.touchStore(),
            clock: systemClock,
            gateway: session.billingGateway,
            history: session.historyGateway,
            items: planBillingEmission(decided),
            loteId: batchIdFor(isBatch),
            onEmitted: (result) => {
              recordEmission(result);
            },
            pending: pendings.store,
            records: openLocalVoucherRecords(runtime, { onWaiting: () => setSpinnerText(LOCAL_RECORDS_WAITING_TEXT) }),
            runtime: { ...runtime, config },
            savedItems: file.savedClients.itemStore() ?? usedItems?.store,
            scope: { excluded, isBatch, rows, total },
            seenSales,
          }),
        async (outcome, interruption) => {
          if (willAsk(outcome)) {
            return;
          }

          const delivery = deliverBillingOutcome(
            outcome,
            {
              batchViewShown: true,
              config,
              excluded,
              inputs: decided.map(({ input }) => input),
              interactive: true,
              interruption,
              rows,
              output: {
                batch: isBatch,
                environment: runtime.environment,
                outputJson: false,
                positions: isBatch
                  ? decided.map(({ index }) => ({ index, row: rowOf(index, rows), total }))
                  : undefined,
                previewShown: false,
                raw: false,
              },
            },
            file.savedClients,
          ).finally(pendings.writeNotices);

          await delivery.catch((error: unknown) =>
            failOfferingPending(error, {
              environment: runtime.environment,
              isBatch: total > 1,
              pendings,
              rows,
              unsent: 'error' in outcome && error === outcome.error ? (outcome.unsent ?? []) : [],
              whileAsking: interruption.whileAsking,
            }),
          );
        },
      ),
  );
}

/**
 * Un comprobante solo (un objeto, o un lote de uno): su vista previa y "¿Emitimos?", como en "Emitir factura", con
 * "No, editar datos". Un array de uno se emite como lote de uno ("1 de 1"), como `--cargar`. Esc en "¿Emitimos?"
 * devuelve BACK: se elige el archivo de nuevo.
 */
async function emitSingle(
  session: InteractiveSession,
  file: LoadedFile,
  issuerMemo: IssuerMemo,
): Promise<Back | undefined> {
  const edits = fileEdits(file.kind, assistantItems(session.runtime.config));
  let [item] = file.items;
  let edited = false;

  while (item) {
    const shown = item;
    const result = await closeWithEmission(
      billingEmissionClosing(session, {
        batch: file.plan.isBatch,
        rows: file.plan.rows,
        equivalentCommand: edited ? undefined : () => fileCommand(session, file),
        pdf: shown.input.pdf,
        // Lo del archivo, leído de nuevo como ese día.
        planAt: (clock) => {
          const source = file.sources.get(shown.index);

          return loadPlan(session, file, { rows: file.plan.rows, source }, clock).then((plan) => ({
            ...plan,
            inputs: plan.inputs.map((input) => withSavedLinks({ ...shown, input }, shown.input.items).input),
          }));
        },
        preview: () => Promise.resolve(shown),
        savedClients: file.savedClients,
      }),
      { editable: editableRows(edits, shown.input), fixed: 'archivo', issuerMemo },
    );

    if (result === BACK) {
      return BACK;
    }

    if (typeof result !== 'object') {
      return undefined;
    }

    const patch = await askEdits(edits, shown.input, result.edit);
    const replaced = patch === BACK ? undefined : await revalidate(session, file, shown, patch);

    if (replaced) {
      item = replaced;
      edited = true;
    }
  }

  return undefined;
}

/**
 * "Cargar un archivo" del menú: el comprobante en dos pasos (la familia y adentro el comprobante, como en las notas), el
 * archivo y, con lo que tiene, la vista previa de cada uno. Un archivo que no sirve muestra el error de `--cargar` y se
 * elige otro. Esc vuelve a la pregunta anterior, con lo elegido marcado, y desde las familias, al menú.
 */
export async function runFileLoadFlow(session: InteractiveSession): Promise<void> {
  await chooseKindInTwoSteps<VoucherKindDefinition, true>({
    familyQuestion: KIND_QUESTION,
    groups: fileVoucherKindGroups(),
    onPicked: (picked) => askFileAndEmit(session, picked),
  });
}

/** El archivo del comprobante elegido y su emision; `BACK` vuelve a elegir el comprobante. */
async function askFileAndEmit(session: InteractiveSession, picked: VoucherKindDefinition): Promise<Back | true> {
  for (;;) {
    const answer = await askPathStep(FILE_QUESTION, {
      extensions: FILE_EXTENSIONS,
      validate: (path) => validateFilePath(path, picked),
    });

    if (answer === BACK) {
      return BACK;
    }

    // `pathInput` ya devuelve la ruta absoluta, sin comillas ni escapes.
    const file = await loadFile(session, picked, answer);

    if (!file) {
      continue;
    }

    // Lo que se respondió de los datos del emisor vale para este archivo.
    const issuerMemo: IssuerMemo = { declined: false };

    if (file.items.length > 1) {
      await reviewAndEmitBatch(session, file, issuerMemo);

      return true;
    }

    if ((await emitSingle(session, file, issuerMemo)) !== BACK) {
      return true;
    }
  }
}
