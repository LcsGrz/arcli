import { AppError, InputIssuesError, InputValidationError } from '../../lib/errors/app-error';
import { joinWithAnd } from '../../lib/text/join-with-and';
import { formatVoucherWithArticle } from '../../modules/catalog/voucher-names';
import type { ClientData } from '../../modules/clients/client-store';
import { isEquivalentCommandShown } from '../../modules/config/config.schemas';
import type { EmissionInterruption } from '../../modules/emission/emission-interruption';
import type { EmissionOutcome } from '../../modules/emission/emission-outcome';
import { isAuthorized } from '../../modules/interactive/steps/config-offer';
import { BACK, type Back, type WizardConfirmContext, type WizardEditable } from '../../modules/interactive/wizard';
import type { LocalSaveSubject } from '../../modules/local-data/local-save.presenter';
import {
  type EmissionChoice,
  type EmissionConfirmationPlan,
  resolvePdfAfterConfirmation,
} from '../../modules/pdf/pdf-decision';
import type { UnsentVoucher } from '../../modules/pending/unsent';
import { VoucherQueryError } from '../../modules/vouchers/voucher-history';
import { colorize, noticePanel, uiSymbol, writeTerminalOutput } from '../../ui';
import type { CliArcaRuntime } from '../arca-runtime';
import { formatEmissionQuestion, NOTHING_EMITTED_NOTICE } from '../emission-texts';
import type { DeliveryInterruption } from '../interruption';
import { type LeavePendingOptions, offerToLeavePending } from '../leave-pending';
import { LOCAL_RECORDS_WAITING_TEXT, type LocalPendings, writeLocalSaveNotices } from '../local-records';
import { emitUnlessRepeated } from '../repeated-sale';
import { ReportedError } from '../reported-error';

import { actionChoice } from './action-choice';
import { emitWaitingForArca } from './arca-wait';
import { askEmission, EDIT_DATA, type EditData, type EmissionPromptOptions, SCHEDULE } from './emission-prompt';
import { equivalentCommandPanel } from './equivalent-command-panel';
import { createEmissionIssuer, type EmissionIssuer, type IssuerMemo } from './issuer';
import { failOfferingPending, showErrorAndOffer } from './offer-pending';
import { assertOutputVisible } from './output-guard';
import { BACK_CHOICE, chooseManyStep, chooseOne } from './prompts';
import { type ClosingSchedule, scheduleFromAssistant } from './schedule.flow';
import { showAssistantError } from './show-assistant-error';

/**
 * "¿Emitimos?", la unica confirmacion, tambien en produccion (la pregunta lo dice). Con "No" avisa que no se emitio
 * nada. Las opciones salen de `planEmissionConfirmation`: siempre se puede elegir emitir con o sin PDF, y lo elegido
 * decide (despues de emitir no se pregunta nada mas del PDF). Esc devuelve BACK, sin aviso: el asistente vuelve a su
 * ultima pregunta (TUI-15).
 */
async function confirmEmission(
  question: string,
  plan: EmissionConfirmationPlan,
  options: EmissionPromptOptions,
  nothingEmitted: string,
): Promise<Back | EditData | EmissionChoice | typeof SCHEDULE | false> {
  const answer = await askEmission(question, plan, 'volver', options);

  if (answer === false) {
    writeTerminalOutput(noticePanel(nothingEmitted, 'muted'));
  }

  return answer;
}

/**
 * Lo que no se edita desde "¿Emitimos?", segun la familia: el tipo de comprobante (factura, recibo y FCE), el asociado
 * (notas) o el comprobante que se repite y su receptor ("Repetir"). Lo dice la linea de ayuda de la lista (TUI-29).
 */
export type FixedData = 'archivo' | 'asociado' | 'comprobante' | 'repetido';

const START_OVER = 'para otro, elegí "No, dejar sin emitir" y empezá de nuevo.';

const FIXED_DATA: Readonly<Record<FixedData, string>> = {
  // "Cargar un archivo": se edita un comprobante del archivo, y lo demás está en el archivo.
  archivo: 'Lo que no está en la lista se cambia en el archivo: después, cargalo de nuevo.',
  asociado: `El comprobante asociado no se cambia acá: ${START_OVER}`,
  comprobante: `El tipo de comprobante no se cambia acá: ${START_OVER}`,
  repetido: `El comprobante que repetís y su receptor no se cambian acá: ${START_OVER}`,
};

/** Debajo de la lista de datos: lo que no se edita desde "¿Emitimos?" y como cambiarlo. */
const editDataHint = (fixed: FixedData): string => FIXED_DATA[fixed];

/**
 * "¿Qué datos cambiamos?", cada fila con el valor actual del dato y la linea de ayuda una sola vez debajo. Lo marcado,
 * en el orden de la lista; Esc (BACK) o Enter sin marcar nada, una lista vacia. También la usa el lote de "Cargar un
 * archivo", al editar uno.
 */
export async function chooseDataToEdit(
  editable: readonly WizardEditable[],
  marked: readonly string[],
  fixed: FixedData,
): Promise<readonly string[]> {
  const answer = await chooseManyStep(
    '¿Qué datos cambiamos?',
    editable.map(({ id, label, value }) => ({
      name: `${label} ${uiSymbol('dash')} ${value}`,
      short: label,
      value: id,
    })),
    marked,
    { hint: colorize(editDataHint(fixed), 'muted') },
  );

  return answer === BACK ? [] : answer;
}

/**
 * "¿Emitimos?" hasta que se decide algo que no es "No, editar datos": con eso se abre la lista de datos, y si no se
 * marca nada (o Esc) se vuelve a preguntar. Con `reopen`, arranca por la lista con lo que estaba marcado, y si se
 * vuelve de ahi a "¿Emitimos?", antes corre `onReopenReturn`: abajo quedaron las preguntas que se descartaron.
 */
async function decideEmission(
  question: string,
  issuer: EmissionIssuer,
  context: WizardConfirmContext & Pick<EmissionContext<never>, 'fixed' | 'nothingEmitted'>,
  onReopenReturn: () => void,
  copyCommand: (() => string) | undefined,
  /** "No, programar para otro día": BACK vuelve a "¿Emitimos?". */
  schedule: (() => Promise<Back | undefined>) | undefined,
): Promise<Back | EmissionChoice | false | { readonly edit: readonly string[] }> {
  let marking = context.reopen?.marked;
  let reopened = marking !== undefined;

  for (;;) {
    if (marking) {
      const marked = await chooseDataToEdit(context.editable, marking, context.fixed ?? 'comprobante');

      if (marked.length > 0) {
        return { edit: marked };
      }

      if (reopened) {
        reopened = false;
        onReopenReturn();
      }
    }

    const choice = await issuer.confirm((plan) =>
      confirmEmission(
        question,
        plan,
        {
          ...(copyCommand ? { copyCommand } : {}),
          editable: context.editable.length > 0,
          schedulable: schedule !== undefined,
        },
        context.nothingEmitted ?? NOTHING_EMITTED_NOTICE,
      ),
    );

    if (choice === SCHEDULE) {
      // La lista de datos no se vuelve a abrir sola.
      marking = undefined;

      if ((await schedule?.()) === BACK) {
        continue;
      }

      return false;
    }

    if (choice !== EDIT_DATA) {
      return choice;
    }

    marking = [];
  }
}

/**
 * Un error de validacion de la vista previa (`InputValidationError` o `InputIssuesError`: lo que el CLI rechazaria
 * con `INPUT_VALIDATION_ERROR`), o una moneda sin cotizacion de ARCA (`ARCA_QUOTATION_ERROR`), se muestra y devuelve
 * BACK: como `confirm` de `runWizard`, el asistente vuelve a la ultima pregunta con todo lo respondido, en vez de volver
 * al menu y perderlo (TUI-15). Los demas errores de ARCA o de red siguen de largo, como antes. Con `queryErrors` (la E,
 * que en una nota consulta el asociado si ARCA lo contesto sin su tipo) tambien vuelve si no se sabe si un comprobante
 * existe (`VoucherQueryError`), como al elegirlo (ARQ-22).
 *
 * Si falló porque ARCA no contesta (`unsentAfter`), antes ofrece dejarlo pendiente: con "Sí" se vuelve al menú, y con
 * "No" sigue igual, sin repetir el error. El de una tabla obligatoria (`blocking`) lo pregunta `previewOrRetry`.
 */
async function rejectedAsBack<T>(
  preview: () => Promise<T>,
  options: {
    readonly isBlocking: (error: unknown) => boolean;
    readonly leaveOptions: (error: unknown) => LeavePendingOptions | undefined;
    readonly queryErrors: boolean;
    readonly nothingEmitted: string;
  },
): Promise<Back | T> {
  try {
    return await preview();
  } catch (error) {
    const queryError = options.queryErrors && error instanceof VoucherQueryError;
    const missingQuotation = error instanceof AppError && error.code === 'ARCA_QUOTATION_ERROR';
    const leaving = options.isBlocking(error) ? undefined : options.leaveOptions(error);
    const left = leaving && (await showErrorAndOffer(error, leaving));

    if (left) {
      throw new ReportedError(error);
    }

    if (!(
      queryError ||
      missingQuotation ||
      error instanceof InputValidationError ||
      error instanceof InputIssuesError
    )) {
      throw left === undefined ? error : new ReportedError(error);
    }

    if (left === undefined) {
      await showAssistantError(error);
    }

    writeBackToLastQuestion(
      options.nothingEmitted,
      queryError
        ? 'seguí desde ahí para volver a consultar.'
        : 'corregí el dato ahí o volvé con Esc hasta la pregunta que lo pide.',
    );

    return BACK;
  }
}

/** El aviso de una vista previa que no se armo y vuelve a la ultima pregunta, con que hacer ahi (`next`). */
function writeBackToLastQuestion(nothingEmitted: string, next: string): void {
  writeTerminalOutput(
    noticePanel(`${nothingEmitted} Volvemos a la última pregunta con lo que respondiste: ${next}`, 'muted'),
  );
}

/** Lo que el cierre usa de un resultado, en cualquier familia. */
interface ClosingResult {
  readonly dryRun: boolean;
  /** Está solo si se pidió mandarlo por email. */
  readonly email?: unknown;
  readonly response: Parameters<typeof isAuthorized>[0];
  readonly voucherKind: Parameters<typeof formatVoucherWithArticle>[0];
}

/**
 * El contexto de `confirm` de `runWizard` (`WizardConfirmContext`), con la vista previa que ya se mostro para ese mismo
 * estado. Lo arma `emissionStep`, que la guarda entre llamadas: con `reopen`, el cierre reabre la lista sin consultar
 * ARCA de nuevo (TUI-29).
 */
export interface EmissionContext<P> extends WizardConfirmContext {
  /** Lo que no se edita, para la linea de ayuda de "¿Qué datos cambiamos?". Por defecto, el tipo de comprobante. */
  readonly fixed?: FixedData;
  /** Con `reopen`, la vista previa de la llamada anterior, si fue para el mismo estado. */
  readonly previewed?: P;
  /** Ver `IssuerMemo`. */
  readonly issuerMemo?: IssuerMemo;
  /** Guarda la vista previa recien hecha, para reusarla si se vuelve con `reopen`. */
  readonly keepPreview?: (previewed: P) => void;
  /** Con CAE, despues del PDF: lo emitido y su receptor, para ofrecer guardarlo como cliente (CLIENTES-1 PR 5). */
  readonly onEmitted?: (emitted: EmittedVoucher) => void;
  /**
   * Cómo va quedando la emisión, para quien la abrió como parte de otro flujo: sin ningún aviso, no se mandó nada. Avisa
   * apenas se manda y apenas ARCA contesta, antes del PDF, así sirve también si después se corta.
   */
  readonly onResult?: (result: EmissionResult) => void;
  /** No ofrece "No, programar para otro día". */
  readonly withoutSchedule?: boolean;
  /** En lugar de "No se emitió nada.", en un flujo que viene después de otro comprobante que sí salió. */
  readonly nothingEmitted?: string;
}

/**
 * En qué quedó una emisión: salió con CAE; no se mandó o ARCA la rechazó; no se sabe (se mandó sin respuesta clara, o ya
 * hay una igual emitida); o quedó en Pendientes, para emitirla desde ahí.
 */
export type EmissionResult =
  ({ readonly kind: 'emitted' } & AuthorizedVoucher) | { readonly kind: 'in-doubt' | 'not-sent' | 'pending' };

/** El punto de venta y el número de lo que ARCA autorizó. */
interface AuthorizedVoucher {
  readonly number: number;
  readonly pointOfSale: number;
}

/** El nombre y el domicilio del receptor escritos para el PDF: pisan los de la entrada al guardarlo como cliente. */
export interface WrittenReceiver {
  readonly address?: string;
  readonly name?: string;
}

/** Lo emitido con CAE y los datos de su receptor, para ofrecer guardarlo como cliente (CLIENTES-1 PR 5). */
export interface EmittedVoucher {
  readonly cae: string;
  readonly receiver: ClientData;
}

/**
 * Sin datos editables ni vista previa guardada: el cierre de siempre, sin "No, editar datos". Sirve como
 * `EmissionContext` de cualquier vista previa, porque no trae ni guarda ninguna.
 */
export const WITHOUT_EDIT: WizardConfirmContext = { editable: [] };

/** Lo propio de cada familia en el cierre de un flujo. `P` es la vista previa, con lo que se va a emitir. */
export interface EmissionClosing<R extends ClosingResult, P extends { readonly preview: R }> {
  /**
   * El caso de uso de `modules`, con la entrada confirmada y lo que lo corta con Ctrl+C. Anota lo emitido apenas ARCA
   * responde y lo guarda en esta computadora (LIBRO-1); `onWaiting`, para la base que tarda (diseño 2.6).
   */
  readonly emit: (
    previewed: P,
    interruption: EmissionInterruption,
    onWaiting: () => void,
    /** La config con lo completado antes de emitir: los datos del emisor y la cuenta de email. */
    config: CliArcaRuntime['config'],
    /** Ver `RepeatedSalesRun`. */
    seenSales: readonly string[],
  ) => Promise<EmissionOutcome<R>>;
  /**
   * Sale de la entrada, como la escribiria quien usa el CLI. Sin comando (`undefined`: un comprobante de un archivo que
   * se edito, que el archivo ya no dice), no se muestra.
   */
  readonly equivalentCommand?: () => string;
  readonly format: (result: R, options: { readonly previewShown: boolean }) => string;
  /** Con qué número salió, para `EmissionContext.onResult`. */
  readonly identify: (result: R) => AuthorizedVoucher | undefined;
  /** Lo que pasó al guardarlo en esta computadora, para avisar si no se pudo (como en los comandos). */
  readonly localSave: (result: R) => LocalSaveSubject | undefined;
  /**
   * Los avisos de después del resultado, debajo de su recuadro y de los de esta computadora, como en el comando: los
   * del cliente guardado (el último uso que no se anotó, el cliente que no se guardó).
   */
  readonly notices?: (results: readonly R[]) => Promise<void> | void;
  /** Los avisos de la cola de pendientes (`LocalPendings.writeNotices`): también si la emisión falla, antes del error. */
  readonly pendingNotices?: () => Promise<void>;
  /** Para dejar pendiente lo que no se llegó a mandar porque ARCA no contesta. */
  readonly leavePending?: {
    readonly pendings: LocalPendings;
    /** Los que se pueden dejar si la vista previa falló con ese error; si no fue por eso, ninguno. */
    readonly unsentAfterPreview?: (error: unknown) => readonly UnsentVoucher[];
  };
  /**
   * Con lo elegido en "¿Emitimos?": despues de emitir no se pregunta nada mas del PDF. Las preguntas van en
   * `delivery.whileAsking`, y con Ctrl+C se deja de generar.
   */
  readonly generatePdf: (
    result: R,
    previewed: P,
    pdf: boolean,
    delivery: DeliveryInterruption,
    issuer: EmissionIssuer,
  ) => Promise<WrittenReceiver | undefined | void>;
  /** El PDF de la entrada, si ya viene decidido. */
  readonly pdf?: boolean;
  /** Con su spinner. Sin avisos de certificado: en el asistente van en el menu. */
  readonly preview: () => Promise<P>;
  /** Ver `rejectedAsBack`. */
  readonly queryErrors?: boolean;
  /** "No, programar para otro día" en "¿Emitimos?" (`scheduleFromAssistant`). */
  readonly schedule?: ClosingSchedule<P>;
  /**
   * Los datos del receptor de lo emitido (`clientDataFromBillingInput`, `clientDataFromExportResult`), con lo escrito
   * para el PDF. Sin esto, no se avisa a `onEmitted`.
   */
  readonly receiver?: (result: R, previewed: P, written: WrittenReceiver) => ClientData;
  readonly runtime: Pick<CliArcaRuntime, 'config' | 'environment'>;
  /** Tablas que la ultima vista previa no pudo leer porque ARCA no contesto a tiempo (la E). Ver `askUnreadTables`. */
  readonly unreadTables?: UnreadTables;
}

/** Las tablas que la vista previa no leyo por un plazo vencido y como volver a consultarlas. */
interface UnreadTables {
  /** Las que en la ultima vista previa no contestaron a tiempo, ahora o desde la memoria del comprobante: `idiomas`. */
  readonly timedOut: () => readonly string[];
  /** Olvida esos fallos: la proxima vista previa las vuelve a consultar. */
  readonly forget: () => void;
  /**
   * Si la vista previa no se pudo armar porque fallo una tabla obligatoria que se puede volver a consultar, cual y por
   * que (`incoterms`, `ARCA no contestó en 30 segundos`). Ver `askBlockingTable`.
   */
  readonly blocking?: (error: unknown) => BlockingTable | undefined;
}

/** Una tabla obligatoria que no se pudo leer: sin ella no hay vista previa. */
interface BlockingTable {
  readonly reason: string;
  readonly table: string;
}

/** "La tabla de idiomas de WSFEX no contestó a tiempo." o "Las tablas de monedas y actividades…", con la pregunta. */
function unreadTablesQuestion(names: readonly string[]): string {
  const tables = joinWithAnd(names);

  return names.length > 1
    ? `Las tablas de ${tables} de WSFEX no contestaron a tiempo. ¿Qué hacemos?`
    : `La tabla de ${tables} de WSFEX no contestó a tiempo. ¿Qué hacemos?`;
}

const CONTINUE_LABEL = 'Seguir igual';
const RETRY_LABEL = 'Volver a consultar';

/**
 * Despues de la vista previa, que ya avisa que tablas no se pudieron consultar: seguir igual (los codigos van sin
 * validar y, si estan mal, los rechaza ARCA al emitir) o volver a consultarlas y armar otra vista previa: `✓` sigue y
 * `↻` reintenta. Esc vuelve a la ultima pregunta, como en "¿Emitimos?".
 */
function askUnreadTables(names: readonly string[]): Promise<Back | 'reintentar' | 'seguir'> {
  return chooseOne<Back | 'reintentar' | 'seguir'>(
    unreadTablesQuestion(names),
    [
      actionChoice('check', CONTINUE_LABEL, 'seguir' as const),
      actionChoice('retry', RETRY_LABEL, 'reintentar' as const),
    ],
    'seguir',
    { escapeLabel: 'volver', escapeValue: BACK },
  );
}

/**
 * Despues de una vista previa que no se pudo armar porque fallo una tabla obligatoria de WSFEX (la descripcion del
 * incoterm, una unidad por nombre): sin ella no hay comprobante, asi que no se ofrece seguir igual. "Volver a consultar"
 * la pide de nuevo y arma otra vista previa; "Volver" y Esc vuelven a la ultima pregunta, como en "¿Emitimos?".
 */
function askBlockingTable({ reason, table }: BlockingTable): Promise<Back | 'reintentar'> {
  writeTerminalOutput(noticePanel(`No se pudo consultar la tabla de ${table} de WSFEX (${reason}).`, 'warning'));

  return chooseOne<Back | 'reintentar'>(
    `Sin la tabla de ${table} de WSFEX no se puede armar el comprobante. ¿Qué hacemos?`,
    [actionChoice('retry', RETRY_LABEL, 'reintentar' as const)],
    'reintentar',
    { back: { label: BACK_CHOICE.name, value: BACK }, escapeLabel: 'volver', escapeValue: BACK },
  );
}

/**
 * La vista previa (`rejectedAsBack`) y, si la corta una tabla obligatoria que se puede volver a consultar
 * (`UnreadTables.blocking`), la eleccion de `askBlockingTable` hasta que sale o se vuelve. Si no se vuelve a consultar,
 * ofrece dejarlo pendiente.
 */
async function previewOrRetry<T>(
  preview: () => Promise<T>,
  options: {
    readonly leaveOptions: (error: unknown) => LeavePendingOptions | undefined;
    readonly queryErrors: boolean;
    readonly nothingEmitted: string;
    readonly unread?: UnreadTables;
  },
): Promise<Back | T> {
  const isBlocking = (error: unknown): boolean => options.unread?.blocking?.(error) !== undefined;

  for (;;) {
    try {
      return await rejectedAsBack(preview, { ...options, isBlocking });
    } catch (error) {
      const blocking = options.unread?.blocking?.(error);

      if (!blocking) {
        throw error;
      }

      if ((await askBlockingTable(blocking)) === BACK) {
        const leaving = options.leaveOptions(error);

        if (leaving && (await offerToLeavePending(error, leaving))) {
          throw new ReportedError(error);
        }

        writeBackToLastQuestion(options.nothingEmitted, 'seguí desde ahí para volver a consultar.');

        return BACK;
      }

      options.unread?.forget();
    }
  }
}

/**
 * El cierre de todos los flujos, tambien los de la E: vista previa, comando equivalente, "¿Emitimos?", emision y PDF.
 * Ctrl+C emitiendo, como en los comandos (`emitWaitingForArca`). Devuelve si ARCA lo autorizo (`isAuthorized`): lo
 * que se ofrece guardar en la config solo se ofrece entonces. Con Esc en "¿Emitimos?", o si la vista previa rechaza
 * la entrada (`rejectedAsBack`), devuelve BACK sin emitir: el flujo lo corre como `confirm` de `runWizard`, que vuelve
 * a la ultima pregunta (TUI-15).
 *
 * Con datos editables (`context.editable`), "¿Emitimos?" ofrece "No, editar datos": lo marcado en la lista vuelve como
 * `{ edit }`, para que `runWizard` pregunte solo eso. Esc o Enter sin marcar nada vuelven a "¿Emitimos?" con la misma
 * vista previa. Con `context.reopen` (Esc en la primera pregunta editada), la lista se abre de nuevo con lo marcado y
 * la vista previa de antes (`context.previewed`), sin consultar ARCA (TUI-29).
 */
export async function closeWithEmission<R extends ClosingResult, P extends { readonly preview: R }>(
  closing: EmissionClosing<R, P>,
  context: EmissionContext<P> = WITHOUT_EDIT,
): Promise<Back | boolean | { readonly edit: readonly string[] }> {
  const { pdf, queryErrors = false, runtime } = closing;
  // Lo guarda `emissionStep` solo si el estado es el mismo objeto: es la vista previa de esta misma entrada.
  const kept = context.reopen ? context.previewed : undefined;
  const unread = closing.unreadTables;
  const { leavePending } = closing;
  const onLeft = () => context.onResult?.({ kind: 'pending' });
  const leaveOptions = (error: unknown): LeavePendingOptions | undefined => {
    const unsent = leavePending?.unsentAfterPreview?.(error) ?? [];

    return leavePending && unsent.length > 0
      ? { environment: runtime.environment, isBatch: false, onLeft, pendings: leavePending.pendings, unsent }
      : undefined;
  };
  const nothingEmitted = context.nothingEmitted ?? NOTHING_EMITTED_NOTICE;
  const previewOptions = { leaveOptions, nothingEmitted, queryErrors, unread };
  const first = kept ?? (await previewOrRetry(closing.preview, previewOptions));

  if (first === BACK) {
    return BACK;
  }

  let previewed = first;

  const showPreview = (): void => {
    writeTerminalOutput(closing.format(previewed.preview, { previewShown: false }));

    if (closing.equivalentCommand && isEquivalentCommandShown(runtime.config)) {
      writeTerminalOutput(equivalentCommandPanel(closing.equivalentCommand()));
    }
  };

  if (!kept) {
    showPreview();

    // Con tablas que no contestaron a tiempo, se elige antes de "¿Emitimos?" (ver `askUnreadTables`).
    let names = unread?.timedOut() ?? [];

    while (unread && names.length > 0) {
      const answer = await askUnreadTables(names);

      if (answer === BACK) {
        return BACK;
      }

      if (answer === 'seguir') {
        break;
      }

      unread.forget();
      const again = await previewOrRetry(closing.preview, previewOptions);

      if (again === BACK) {
        return BACK;
      }

      previewed = again;
      showPreview();
      names = unread.timedOut();
    }

    context.keepPreview?.(previewed);
  }

  const label = formatVoucherWithArticle(previewed.preview.voucherKind);
  const issuer = createEmissionIssuer(runtime.config, [{ email: previewed.preview.email, pdf }], context.issuerMemo);
  const scheduling = context.withoutSchedule ? undefined : closing.schedule;
  const schedule =
    scheduling &&
    (async (): Promise<Back | undefined> => {
      let shownAnother = false;
      const answer = await scheduleFromAssistant<P>({
        equivalentCommand: isEquivalentCommandShown(runtime.config) ? closing.equivalentCommand : undefined,
        format: (other) => closing.format(other.preview, { previewShown: false }),
        schedule: {
          ...scheduling,
          prepare: (...args) => {
            shownAnother = true;

            return scheduling.prepare(...args);
          },
        },
        voucherKind: previewed.preview.voucherKind,
      });

      // La vista previa de otro día quedó abajo: lo último en pantalla tiene que ser lo que se emite.
      if (answer === BACK && shownAnother) {
        showPreview();
      }

      return answer;
    });
  const choice = await decideEmission(
    formatEmissionQuestion(label, runtime.environment),
    issuer,
    context,
    // Con la vista previa guardada, se vuelve a mostrar (sin consultar ARCA): lo ultimo en pantalla es lo que se emite.
    kept ? showPreview : () => undefined,
    // Con el comando equivalente arriba, "¿Emitimos?" lo copia con la tecla c. Sin comando (un comprobante de un
    // archivo que se editó), no se ofrece.
    isEquivalentCommandShown(runtime.config) ? closing.equivalentCommand : undefined,
    schedule,
  );

  if (choice === BACK || typeof choice === 'object' || !choice) {
    return choice;
  }

  await assertOutputVisible();

  let authorized = false;

  await emitUnlessRepeated(
    {
      asks: true,
      cleanUp: async () => leavePending?.pendings.cleanUp(),
      environment: runtime.environment,
      isBatch: false,
      nothingEmitted,
      writeNotices: async () => closing.pendingNotices?.(),
    },
    ({ seenSales, willAsk }) =>
      emitWaitingForArca(
        `Emitiendo ${label} en ARCA...`,
        (interruption, setSpinnerText) =>
          closing.emit(
            previewed,
            {
              ...interruption,
              onSending: (voucher) => {
                interruption.onSending?.(voucher);
                context.onResult?.({ kind: 'in-doubt' });
              },
            },
            () => setSpinnerText(LOCAL_RECORDS_WAITING_TEXT),
            issuer.config(),
            seenSales,
          ),
        async (outcome, delivery) => {
          if (willAsk(outcome)) {
            // Ya hay una venta igual emitida: puede ser esta.
            context.onResult?.({ kind: 'in-doubt' });

            return;
          }

          // Lo muestra el menu, como cualquier error de un flujo.
          if ('error' in outcome) {
            await closing.pendingNotices?.();

            if (!leavePending) {
              throw outcome.error;
            }

            return failOfferingPending(outcome.error, {
              environment: runtime.environment,
              isBatch: false,
              onLeft,
              pendings: leavePending.pendings,
              unsent: outcome.unsent ?? [],
              whileAsking: delivery.whileAsking,
            });
          }

          const [result] = outcome.results;

          // Se emite un solo comprobante y, sin error, su resultado siempre esta.
          if (!result) {
            throw new Error('La emisión del asistente terminó sin resultado.');
          }

          // Error de quien llama: una vista previa nunca se muestra como emitida ni lleva PDF.
          if (result.dryRun) {
            throw new Error('El cierre del asistente recibió una entrada que no pide emitir.');
          }

          writeTerminalOutput(closing.format(result, { previewShown: true }));
          authorized = isAuthorized(result.response);

          const issued = authorized ? closing.identify(result) : undefined;

          if (issued) {
            context.onResult?.({ kind: 'emitted', ...issued });
          } else if (result.response.status === 'rechazado') {
            context.onResult?.({ kind: 'not-sent' });
          }

          writeLocalSaveNotices([closing.localSave(result)]);
          await closing.notices?.(outcome.results);
          await closing.pendingNotices?.();
          const written = await closing.generatePdf(
            result,
            previewed,
            resolvePdfAfterConfirmation(pdf, choice),
            delivery,
            issuer,
          );

          if (authorized && result.response.cae && closing.receiver && context.onEmitted) {
            context.onEmitted({
              cae: result.response.cae,
              receiver: closing.receiver(result, previewed, written ?? {}),
            });
          }
        },
      ),
  );

  return authorized;
}
