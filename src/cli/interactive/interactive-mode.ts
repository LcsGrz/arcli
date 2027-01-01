import { Separator } from '@inquirer/core';

import { shownIssuer } from '../../lib/identity/run-issuer';
import { DOCS_SITE_URL } from '../../lib/links';
import { listMissingSetupKeys, resolveActiveEnvironment } from '../../modules/interactive/config-fields';
import { CONFIG_MENU_NEW_OPTIONS } from '../../modules/interactive/new-options';
import type { SalesPointsCache } from '../../modules/interactive/sales-points';
import type { UpdateCheckResult } from '../../modules/update-check/update-check.service';
import { colorize, noticePanel, renderLogo, uiSymbol, writeTerminalOutput, writeTerminalRaw } from '../../ui';
import { switchIssuer, withConfigService } from '../config-service';
import { CANCELLED, CANCELLED_NOTICE } from '../emission-texts';
import { resetEmittedInThisRun } from '../emitted-vouchers';
import { ResentSignalError } from '../interruption';
import type { GlobalCliOptions } from '../types';
import { checkCliUpdate } from '../update-check';
import { CLI_VERSION } from '../version';

import { waitForArca } from './arca-wait';
import { type BackgroundQuery, startBackgroundQuery } from './background-query';
import { runClientsMenu } from './clients.flow';
import { runConfigMenu, runGuidedSetup } from './config.flow';
import { equivalentCommandPanel } from './equivalent-command-panel';
import { runFileLoadFlow } from './file-load.flow';
import { runInvoiceFlow } from './invoice.flow';
import { resetUnsavedIssuer } from './issuer';
import { chooseIssuerToUse, type IssuerChoice } from './issuers.flow';
import { runItemsMenu } from './items.flow';
import { topBlock } from './list-select';
import { liveListFits } from './live-list';
import { markIfNew } from './new-mark';
import { runNoteFlow } from './note.flow';
import { finishPageSaves, showUndeliveredPageSaves } from './page-saves';
import { runPendingsFlow } from './pending.flow';
import { createPendingWatch, type PendingWatch } from './pending-watch';
import { createAssistantSalesPoints } from './point-of-sale';
import {
  type Choice,
  chooseOne,
  type CompactTop,
  confirm,
  fitPageSize,
  isPromptCancellation,
  type LiveChoices,
} from './prompts';
import { runQueriesMenu } from './queries.flow';
import { runRepeatFlow } from './repeat.flow';
import { hasScheduled, runScheduledFlow } from './scheduled.flow';
import { createInteractiveSession, type InteractiveSession } from './session';
import { showAssistantError } from './show-assistant-error';
import { formatShortIssuer, openStatusHeader, type StatusHeader } from './status-header';
import { runUpdateFlow } from './update.flow';

type MenuOption =
  | 'actualizar'
  | 'cargar'
  | 'clientes'
  | 'config'
  | 'consultas'
  | 'emisor'
  | 'factura'
  | 'items'
  | 'nota-credito'
  | 'nota-debito'
  | 'pendientes'
  | 'programados'
  | 'recibo'
  | 'repetir'
  | 'salir';

/** El menú se vuelve a dibujar: cambió algo de los pendientes, o llegó la versión nueva con su botón en pantalla. */
const REDRAW = 'redibujar';

/**
 * Las opciones que pueden emitir: cancelar ahi dice que no se emitio nada. En las demas, solo "Cancelado.". Desde
 * Consultas y Clientes se emite con su propio aviso (`runEmissionFromMenu`).
 */
const EMITTING_OPTIONS: ReadonlySet<MenuOption> = new Set([
  'cargar',
  'factura',
  'nota-credito',
  'nota-debito',
  'recibo',
  'repetir',
]);

/** Lo que falta para emitir en el entorno activo: el de la config o el de `--produccion`/`--testing`. */
function listMissingSetup(options: GlobalCliOptions): string[] {
  return withConfigService((service) => {
    const config = service.getConfig();

    return listMissingSetupKeys(config, resolveActiveEnvironment(config, options));
  });
}

/**
 * Si falta algo para emitir. Con varios CUIT, la config rota de uno se avisa y se sigue: desde el menú se vuelve a otro.
 */
async function needsSetup(options: GlobalCliOptions): Promise<boolean> {
  try {
    return listMissingSetup(options).length > 0;
  } catch (error) {
    if (!shownIssuer()) {
      throw error;
    }

    await showAssistantError(error);

    return false;
  }
}

async function resolveSession(
  options: GlobalCliOptions,
  salesPoints: SalesPointsCache,
): Promise<InteractiveSession | undefined> {
  try {
    return createInteractiveSession(options, salesPoints);
  } catch (error) {
    await showAssistantError(error);
    writeTerminalOutput(noticePanel('Revisala desde "Configuración" en el menú.', 'warning'));

    return undefined;
  }
}

/** Devuelve si la opcion corrio: sin una sesion, no. */
async function runOption(
  option: Exclude<
    MenuOption,
    'actualizar' | 'clientes' | 'config' | 'emisor' | 'items' | 'pendientes' | 'programados' | 'salir'
  >,
  options: GlobalCliOptions,
  salesPoints: SalesPointsCache,
  /** "Estado de ARCA" en Consultas ya mostro como esta ARCA. */
  onStatusShown: () => void,
): Promise<boolean> {
  const session = await resolveSession(options, salesPoints);

  if (!session) {
    return false;
  }

  if (option === 'factura') await runInvoiceFlow(session);
  if (option === 'recibo') await runInvoiceFlow(session, true);
  if (option === 'repetir') await runRepeatFlow(session);
  if (option === 'nota-credito') await runNoteFlow(session, 'credito');
  if (option === 'nota-debito') await runNoteFlow(session, 'debito');
  if (option === 'cargar') await runFileLoadFlow(session);
  if (option === 'consultas') await runQueriesMenu(session, onStatusShown);

  return true;
}

function updateChoice(update: UpdateCheckResult) {
  const name = `Actualizar a la versión ${update.latestVersion}`;

  return { name: colorize(name, 'highlight'), short: name, value: 'actualizar' as const };
}

/** El botón de los comprobantes pendientes, arriba del menú junto al de actualizar. */
function pendingChoices(watch: PendingWatch): Array<Choice<MenuOption> | Separator> {
  const button = watch.button();

  if (!button) {
    return [];
  }

  const { count, verifying } = button;
  const short = `${count} ${count === 1 ? 'comprobante pendiente' : 'comprobantes pendientes'}`;
  const name = verifying
    ? `${short} ${uiSymbol('separator')} Verificando en ARCA si se emitió${uiSymbol('ellipsis')}`
    : short;

  return [{ name: colorize(name, 'highlight'), short, value: 'pendientes' }, new Separator(' ')];
}

/** Un turno, para que lo que no espera nada (`NO_UPDATE_NOTIFIER`) ya se sepa antes de dibujar. */
function nextTurn(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}

/** La opción de la versión nueva y su separador, arriba del menú. */
const UPDATE_ROWS = 2;

const SETUP_QUESTION = 'Falta completar la configuración. ¿La hacemos ahora, paso a paso?';

/** "Cambiar de CUIT", con el actual a la vista: solo con más de uno. */
function issuerChoices(): Array<Choice<MenuOption>> {
  const issuer = shownIssuer();

  if (!issuer) {
    return [];
  }

  const current = formatShortIssuer(issuer.alias ?? issuer.name, Number(issuer.cuit));

  return [
    markIfNew(
      {
        description: 'Seguir con otro de tus CUIT, sin salir',
        name: `Cambiar de CUIT ${uiSymbol('separator')} ${current}`,
        value: 'emisor',
      },
      'varios-cuit',
    ),
  ];
}

/** Las opciones del menu, sin la de actualizar. */
function menuChoices(scheduled: boolean): Array<Choice<MenuOption> | Separator> {
  const issuer = issuerChoices();

  return [
    {
      description: 'Factura A, B o C, de crédito (FCE) o de exportación (E)',
      name: 'Emitir factura',
      value: 'factura',
    },
    markIfNew({ description: 'Recibo A, B o C por un cobro', name: 'Emitir recibo', value: 'recibo' }, [
      'recibo',
      'recibos-a-b',
    ]),
    {
      description: 'Copia una de las últimas, con fechas nuevas',
      name: 'Repetir un comprobante anterior',
      value: 'repetir',
    },
    {
      description: 'Descuento, devolución o anulación de una factura',
      name: 'Emitir nota de crédito',
      value: 'nota-credito',
    },
    { description: 'Cargo adicional sobre una factura', name: 'Emitir nota de débito', value: 'nota-debito' },
    markIfNew(
      {
        description: 'Un comprobante o un lote desde un archivo JSON o una planilla CSV',
        name: 'Cargar un archivo',
        value: 'cargar',
      },
      'cargar-archivo',
    ),
    // Después de lo de emitir, que es lo más usado.
    ...(scheduled
      ? [
          markIfNew(
            {
              description: 'Los que salen otro día o todos los meses',
              name: 'Programados',
              value: 'programados' as const,
            },
            'programados',
          ),
        ]
      : []),
    markIfNew(
      {
        // En una línea de 80 columnas: así el menú entero entra en una terminal de 80x24 con la barra viva (TUI-49).
        description: 'Tus comprobantes, Libro IVA, constatar recibidos, CUITs, cotizaciones y más',
        name: 'Consultas',
        value: 'consultas',
      },
      ['consultas', 'monotributo', 'constatar', 'libro-iva', 'comprobantes-periodo', 'resumen'],
    ),
    markIfNew(
      {
        description: 'Buscar, ver, agregar, editar o eliminar tus clientes guardados',
        name: 'Clientes',
        value: 'clientes',
      },
      'clientes',
    ),
    markIfNew({ description: 'Lo que vendés siempre, con su precio', name: 'Ítems', value: 'items' }, 'items'),
    markIfNew(
      {
        description: 'Revisar, configuración guiada, cambiar un dato y PDF',
        name: 'Configuración',
        value: 'config',
      },
      CONFIG_MENU_NEW_OPTIONS,
    ),
    // Con varios CUIT va en el lugar del separador: el menú no crece y sigue entrando en 80x24.
    ...(issuer.length > 0 ? issuer : [new Separator(' ')]),
    { name: 'Salir', value: 'salir' },
  ];
}

/** Lo de arriba de la pregunta, que se completa mientras espera la respuesta. */
function liveHeader(header: StatusHeader): Omit<LiveChoices<never>, 'firstChoice'> {
  return {
    settleTop: header.settle,
    subscribe: (listener) => header.query?.subscribe(listener) ?? (() => undefined),
    top: header.text,
  };
}

/**
 * Antes de una pregunta: si lo que falta no puede aparecer con la pregunta abierta, espera a ARCA (la primera vez que
 * se ve la barra) y escribe lo que hay. Con Ctrl+C deja de esperar y la barra queda sin verificar. Devuelve si la
 * pregunta tiene que seguir actualizandose.
 */
async function prepareHeader(
  header: StatusHeader,
  choices: ReadonlyArray<Choice<MenuOption> | Separator>,
  /** El del menú. */
  compactTop: CompactTop,
) {
  const query = header.query;
  const pending = query !== undefined && query.value() === undefined;

  if (pending && liveListFits(choices, header.possibleTexts(), compactTop)) {
    return true;
  }

  if (pending && !header.settled()) {
    try {
      await waitForArca('Consultando el estado de ARCA...', () => query.settled);
    } catch (error) {
      if (!isPromptCancellation(error)) {
        throw error;
      }

      header.cancel();
    }
  }

  writeTerminalRaw(topBlock(header.settle()));

  return false;
}

/** Pasa a otro CUIT, ya sin nada cargado del anterior, y lo dice. Si no se puede, sigue el de antes. */
async function changeIssuer({ alias, cuit, label }: IssuerChoice, options: GlobalCliOptions): Promise<void> {
  try {
    const onlyThisRun = switchIssuer(cuit);

    resetUnsavedIssuer();
    resetEmittedInThisRun();
    writeTerminalOutput(
      noticePanel(
        onlyThisRun
          ? `Ahora facturás con ${label}, hasta que cierres ARCLI: como lo abriste eligiendo un CUIT (\`--emisor\` o \`ARCLI_EMISOR\`), el que está en uso no cambia.`
          : `Ahora facturás con ${label}. Queda en uso también para la próxima vez.`,
        'success',
      ),
    );
    // Solo el que abre el asistente lleva el entorno con el que se abrió: `emisores usar` no tiene nada que hacer con él.
    const environment = `${options.produccion ? ' --produccion' : ''}${options.testing ? ' --testing' : ''}`;

    writeTerminalOutput(
      equivalentCommandPanel(
        onlyThisRun ? `arcli --emisor ${cuit}${environment}` : `arcli emisores usar ${alias ?? cuit}`,
      ),
    );
  } catch (error) {
    await showAssistantError(error);
  }
}

/** Asistente paso a paso encima del CLI. Ctrl+C cancela el flujo actual; en el menu, sale. */
export async function runInteractiveMode(options: GlobalCliOptions = {}): Promise<void> {
  // En el modo interactivo se consulta npm siempre (no una vez por dia).
  const updateQuery = startBackgroundQuery<null | UpdateCheckResult>(
    (signal) => checkCliUpdate({ maxAgeMs: 0, signal }),
    null,
  );
  const headers: StatusHeader[] = [];
  let watch = createPendingWatch(options);
  const openHeader = (margin?: string): StatusHeader => {
    const header = openStatusHeader(options, margin);

    headers.push(header);

    return header;
  };

  try {
    // Dos lineas en blanco entre el logo y la barra. Debajo, una linea en blanco fija: al responder el menu, @inquirer
    // saca las lineas de su prefijo y sin esta la respuesta quedaria pegada a la barra (ver `compactTop` en el menu).
    writeTerminalRaw(`\n\n${renderLogo(CLI_VERSION)}\n\n\n`);

    let next = await runAssistant(options, updateQuery, openHeader, watch);

    // Con otro CUIT el asistente empieza de nuevo: barra, puntos de venta, pendientes y menú salen de su config.
    while (next !== undefined) {
      headers.forEach((header) => header.cancel());
      await changeIssuer(next, options);
      watch = createPendingWatch(options);
      next = await runAssistant(options, updateQuery, openHeader, watch, '\n');
    }
  } catch (error) {
    // Con la segunda señal no se escribe nada más. Con otro error, primero el error (lo escribe quien llama, apenas
    // esto rechaza) y después la espera de lo que sigue guardándose, que igual deja el proceso vivo hasta terminar.
    if (!(error instanceof ResentSignalError)) {
      // Lo que resultó emitido y no se dijo, se dice antes del error.
      await watch.close();
      await watch.flush();
      void finishPageSaves();
    }

    throw error;
  } finally {
    // Sin esto, una consulta colgada deja el proceso vivo hasta que vence su plazo.
    updateQuery.cancel();
    void watch.close();
    headers.forEach((header) => header.cancel());
  }
}

/** El menú, hasta salir o hasta elegir otro CUIT, que se devuelve. */
async function runAssistant(
  options: GlobalCliOptions,
  updateQuery: BackgroundQuery<null | UpdateCheckResult>,
  openHeader: (margin?: string) => StatusHeader,
  watch: PendingWatch,
  /** Lo que va antes de la primera barra. */
  margin?: string,
): Promise<IssuerChoice | undefined> {
  let header = openHeader(margin);
  // El menu va justo debajo de la barra solo la primera vez; despues, debajo de lo que mostro cada flujo.
  let menuUnderHeader = true;
  // El aviso de la barra ocupa una linea en blanco: el menu no crece y sigue entrando en 80x24.
  const compactTop = (): CompactTop => menuUnderHeader && (header.hasReminder ? 'sin-linea' : true);
  // Los puntos de venta de ARCA, una consulta por servicio hasta salir (TUI-38). Se arma de nuevo despues de
  // Configuracion, como la barra: con otro entorno o certificado, la lista de antes ya no vale.
  let salesPoints = createAssistantSalesPoints(options);

  // La barra y los puntos de venta de nuevo, para lo que siga.
  const reopen = (): void => {
    salesPoints = createAssistantSalesPoints(options);
    header = openHeader('\n');
    menuUnderHeader = true;
  };

  // Con lo que se haga ahi puede cambiar el entorno: la consulta de antes ya no vale y la barra se arma de nuevo, para
  // no seguir diciendo TESTING cuando la proxima factura ya sale en produccion. Tambien con Ctrl+C o un error adentro:
  // lo guardado antes de cortar ya vale. Con la segunda señal no, porque el proceso esta por terminar. Con otro CUIT
  // elegido tampoco: el asistente empieza de nuevo.
  const runAndReopenHeader = async (run: () => Promise<IssuerChoice | void>): Promise<IssuerChoice | void> => {
    header.cancel();

    let next: IssuerChoice | void;

    try {
      next = await run();
    } catch (error) {
      if (error instanceof ResentSignalError) {
        throw error;
      }

      reopen();
      throw error;
    }

    if (next) {
      return next;
    }

    reopen();
    await nextTurn();
  };

  await nextTurn();

  // Cuenta los pendientes y empieza a verificar los que están sin confirmar, sin esperarlo.
  let scheduled = false;
  const menu = async () => {
    await watch.refresh();
    scheduled = await hasScheduled(options);

    return [...pendingChoices(watch), ...menuChoices(scheduled)];
  };
  const first = await menu();
  // La primera vez, si no entra lo que falta, se espera a npm como a ARCA: despues, recien en el proximo menu. Con el
  // botón de los pendientes no hace falta: el menú se dibuja de nuevo cuando contesta.
  const waitsForUpdate =
    first.length === menuChoices(scheduled).length &&
    !liveListFits(menuChoices(scheduled), header.possibleTexts(), compactTop());
  let headerIsLive = await prepareHeader(header, first, compactTop());

  if (waitsForUpdate) {
    await updateQuery.settled;
  }

  // Primera vez: sin CUIT, certificado o punto de venta no se puede hacer nada, asi que se ofrece la guia.
  if (await needsSetup(options)) {
    menuUnderHeader = false;

    try {
      if (
        await confirm(
          SETUP_QUESTION,
          'Sí, configurar',
          'Después',
          headerIsLive ? { ...liveHeader(header), firstChoice: () => undefined } : undefined,
        )
      ) {
        await runAndReopenHeader(() => runGuidedSetup(options));
      }
    } catch (error) {
      if (!isPromptCancellation(error)) {
        throw error;
      }
    }

    headerIsLive = await prepareHeader(header, await menu(), compactTop());
  }

  // La marcada del menú, si se está volviendo a dibujar.
  let marked: MenuOption | undefined;
  /** El CUIT elegido: con él se sale del menú. */
  let next: IssuerChoice | undefined;

  for (;;) {
    // Lo de "Cargar más" que terminó de guardarse con su lista ya cerrada, si algo pasó con la base.
    showUndeliveredPageSaves();

    if (watch.hasNews()) {
      if (headerIsLive && !header.settled()) {
        writeTerminalRaw(topBlock(header.settle()));
      }

      await watch.flush();
      menuUnderHeader = false;
    }

    // La que ya se sabe es una opcion mas; la que llega despues aparece con el menu abierto, si entra.
    const update = updateQuery.value() ?? undefined;
    const pending = pendingChoices(watch);
    const choices = menuChoices(scheduled);
    const updateMayArrive = updateQuery.value() === undefined;
    // Con el botón de los pendientes abajo, la versión nueva no entra como opción viva: el menú se dibuja de nuevo.
    const updateIsLive =
      updateMayArrive && pending.length === 0 && liveListFits(choices, header.possibleTexts(), compactTop());
    const shown = [
      ...(update ? [updateChoice(update), ...(pending.length > 0 ? [] : [new Separator(' ')])] : []),
      ...pending,
      ...choices,
    ];
    const redraw = new AbortController();
    const stops = [
      watch.subscribe(() => redraw.abort()),
      updateMayArrive && pending.length > 0
        ? updateQuery.subscribe(() => {
            if (updateQuery.value()) {
              redraw.abort();
            }
          })
        : undefined,
    ];
    const live = headerIsLive || updateIsLive ? liveMenu(header, updateIsLive ? updateQuery : undefined) : undefined;
    // La marcada no se mueve al volver a dibujarlo.
    let current = marked ?? shown.find((item): item is Choice<MenuOption> => 'value' in item)?.value;
    let chosen: MenuOption | typeof REDRAW;

    try {
      chosen = await chooseOne<MenuOption | typeof REDRAW>('¿Qué querés hacer?', shown, marked, {
        compactTop: compactTop(),
        escapeLabel: 'salir',
        escapeValue: 'salir',
        interrupt: { signal: redraw.signal, value: REDRAW },
        // Un Enter apretado mientras se redibuja elige lo que estaba marcado, si sigue ahí.
        keepTyped: marked !== undefined && shown.some((item) => 'value' in item && item.value === marked),
        // Si se cierra para dibujarlo de nuevo, la barra sigue arriba de la pregunta que viene.
        live: live && { ...live, settleTop: () => (redraw.signal.aborted ? '' : live.settleTop()) },
        onChange: ({ value }) => {
          current = value as MenuOption | undefined;
        },
        // Entero, con la versión nueva arriba (llega o no con el menú abierto), si entra en la terminal.
        pageSize: fitPageSize(choices.length + pending.length + UPDATE_ROWS, { back: false }),
      });
    } catch (error) {
      if (isPromptCancellation(error)) {
        break;
      }

      throw error;
    } finally {
      stops.forEach((stop) => stop?.());
    }

    if (chosen === REDRAW) {
      marked = current;
      continue;
    }

    const option: MenuOption = chosen;

    marked = undefined;
    menuUnderHeader = false;

    if (option === 'salir') {
      break;
    }

    try {
      if (option === 'actualizar') {
        const newVersion = updateQuery.value();

        if (newVersion && (await runUpdateFlow(newVersion))) {
          await watch.close();
          await watch.flush();
          await finishPageSaves();

          return;
        }
      } else if (option === 'emisor') {
        next = await chooseIssuerToUse(options);
      } else if (option === 'config') {
        next = (await runAndReopenHeader(() => runConfigMenu(options))) ?? undefined;
      } else if (option === 'pendientes') {
        await runPendingsFlow(options, watch);
      } else if (option === 'programados') {
        await runScheduledFlow(options);
      } else if (option === 'clientes') {
        // La agenda es local: no pide el certificado hasta emitir o consultar el padrón (revisión de #367).
        await runClientsMenu(options, salesPoints);
      } else if (option === 'items') {
        await runItemsMenu(options);
      } else {
        // "Estado de ARCA" (en Consultas) ya mostro como esta ARCA: la barra no tiene que avisarlo.
        await runOption(option, options, salesPoints, () => header.dismissResult());
      }
    } catch (error) {
      // El proceso esta por terminar por la segunda señal: no se escribe nada mas.
      if (error instanceof ResentSignalError) {
        throw error;
      }

      if (isPromptCancellation(error)) {
        writeTerminalOutput(noticePanel(EMITTING_OPTIONS.has(option) ? CANCELLED_NOTICE : CANCELLED, 'muted'));
      } else {
        await showAssistantError(error);
      }
    }

    if (next) {
      break;
    }

    headerIsLive = await prepareHeader(header, await menu(), compactTop());
  }

  // Lo que resultó emitido y todavía no se dijo. No espera las consultas: se cortan.
  await watch.close();
  await watch.flush();
  // Lo de "Cargar más" que sigue guardándose: se espera y se avisa antes de la despedida.
  await finishPageSaves();

  if (!next) {
    writeTerminalOutput(colorize(`¡Hasta la próxima! Guías y ayuda: ${DOCS_SITE_URL}`, 'muted'));
  }

  return next;
}

/** El menu que se completa mientras espera: la barra (o el aviso) y la version nueva. */
function liveMenu(
  header: StatusHeader,
  updateQuery: BackgroundQuery<null | UpdateCheckResult> | undefined,
): LiveChoices<MenuOption> {
  const live = liveHeader(header);
  let choice: Choice<MenuOption> | undefined;

  return {
    ...live,
    firstChoice: () => {
      const update = updateQuery?.value();

      return (choice ??= update ? updateChoice(update) : undefined);
    },
    subscribe: (listener) => {
      const stops = [live.subscribe(listener), updateQuery?.subscribe(listener)];

      return () => stops.forEach((stop) => stop?.());
    },
  };
}
