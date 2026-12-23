import { Separator } from '@inquirer/core';

import { asQuery } from '../../lib/errors/query-error';
import {
  classifyAssociatedPointOfSale,
  describeFailedVoucherQuery,
} from '../../modules/billing/billing.associated-lookup';
import type { VoucherKindDefinition } from '../../modules/billing/billing.types';
import {
  formatSavedVoucher,
  formatVoucherSubject,
  formatVoucherWithArticle,
  type NamedVoucher,
} from '../../modules/billing/voucher-names';
import { type ArcliEnvironment, resolveRowsPerList } from '../../modules/config/config.schemas';
import type { ExportGateway } from '../../modules/export/export.gateway';
import { formatExportVoucherPickerRows } from '../../modules/export/export.history.presenter';
import type { ExportVoucherKind } from '../../modules/export/export.kinds';
import type { ExportIssuedVoucher } from '../../modules/export/export.types';
import type { OtherSystemInvoice } from '../../modules/interactive/note-input';
import {
  validateAssociatedVoucher,
  validateSearchedVoucher,
  type VoucherNumberValidators,
} from '../../modules/interactive/validators';
import { BACK, type Back } from '../../modules/interactive/wizard';
import { describeLocalLookup } from '../../modules/local-data/local-save.presenter';
import {
  type IssuedVoucher,
  type ListedVoucher,
  type UnreadableVoucher,
  VoucherQueryError,
} from '../../modules/vouchers/voucher-history';
import {
  formatEmptyVoucherList,
  formatSkippedVouchers,
  formatVoucherPickerRows,
} from '../../modules/vouchers/voucher-history.presenter';
import { originsLegend } from '../../modules/vouchers/voucher-list.presenter';
import {
  isArcaOnly,
  type LocalLookupReport,
  lookupVoucherIfExists,
  lookupVoucherList,
  lookupVoucherPage,
  type VoucherLookupOptions,
  type VoucherOrigin,
} from '../../modules/vouchers/voucher-lookup';
import { formatVoucherNumber } from '../../modules/vouchers/voucher-number';
import type {
  VoucherDetail,
  VoucherList,
  VoucherSource as VoucherLookupSource,
} from '../../modules/vouchers/voucher-query';
import type { VoucherRecordStore } from '../../modules/vouchers/voucher-record-store';
import { withCancellableQueries } from '../../services/arca/query-cancellation';
import { colorize, legendLines, noticePanel, statusBarWidth, uiSymbol, writeTerminalOutput } from '../../ui';
import { LOCAL_RECORDS_BUSY_TEXT, openLocalVoucherRecords, writeLocalDataNotices } from '../local-records';

import { type ArcaWaitOptions, waitForArca } from './arca-wait';
import { PinnedSeparator } from './list-select';
import { pageSaves } from './page-saves';
import { askPointOfSale, type PointOfSaleList, pointOfSaleList, sessionSalesPointsGateway } from './point-of-sale';
import {
  askTextStep,
  type Choice,
  chooseStep,
  chooseStepWhileLoading,
  eraseLastAnswer,
  fitPageSize,
  type ListSelectState,
  type LoadingResult,
} from './prompts';
import type { InteractiveSession } from './session';
import { showAssistantError } from './show-assistant-error';

/**
 * Comprobante elegido, el punto de venta donde se emitio (a mano puede ser otro que el configurado) y de donde salio:
 * de lo guardado en esta computadora o de ARCA (LIBRO-1 PR 3b).
 */
export interface PickedVoucher<T> {
  readonly invoice: T;
  readonly origin: VoucherOrigin;
  readonly pointOfSale: number;
}

export type PickedInvoice = PickedVoucher<IssuedVoucher>;

/** Lo que pasa con un comprobante ingresado a mano que no existe: el aviso y, si igual sirve, lo que se devuelve. */
interface MissingVoucher<M> {
  readonly accepted?: M;
  readonly notice: string;
}

/**
 * De donde salen los comprobantes de la lista: wsfe para A, B y C, wsfex para la E. Cada uno sabe pedir el ultimo
 * numero, sacar los suyos de lo que trae `voucher-lookup` (lo guardado primero y lo que falta de ARCA) y armar las
 * filas. `M` es lo que se devuelve si un comprobante que no existe igual sirve.
 */
interface VoucherSource<T extends { readonly number: number; readonly unreadable?: undefined }, M = never> {
  /** Lo que se acepta escrito a mano. Sin esto, cualquier entero positivo (`validateSearchedVoucher`). */
  readonly validate?: VoucherNumberValidators;
  /** El tipo con su gateway, para `voucher-lookup`. */
  readonly lookup: VoucherLookupSource;
  getLastNumber(pointOfSale: number): Promise<number>;
  /** Los de la lista, con su tipo (la lista de `voucher-lookup` es de A, B y C o de la E). */
  vouchersOf(list: VoucherList): ReadonlyArray<ListedVoucher<T>>;
  /** El de un detalle, con su tipo; de otro servicio, ninguno. */
  voucherOf(detail: VoucherDetail): T | undefined;
  formatRows(pointOfSale: number, vouchers: readonly T[], separator: string, width: number): string[];
  /**
   * Si el comprobante ingresado a mano no existe y hay algo mas que decir que "No existe", o igual sirve. Con
   * `queryError`, ARCA contesto con un error o existe y no se pudo leer (`exists`): sin respuesta, se muestra ese error.
   * `saved`: está guardado en esta computadora, sin el detalle.
   */
  describeMissing?(
    pointOfSale: number,
    number: number,
    reason?: { readonly queryError?: VoucherQueryError; readonly saved?: boolean },
  ): Promise<MissingVoucher<M> | undefined>;
}

/** El nombre, la familia y el atajo (para los avisos de la base): tambien la E, que no es un VoucherKindDefinition. */
type PickerVoucherKind = Pick<VoucherKindDefinition, 'family'> & {
  readonly displayName: string;
  readonly shortcut: string;
};

interface PickVoucherOptions<T> {
  /**
   * Por que el elegido no sirve para lo que se arma (la nota, "Repetir"), o `undefined` si sirve. Si no sirve, el motivo
   * sale en un aviso y la lista vuelve a mostrarse con lo cargado, sin consultar ARCA de nuevo. No aplica a un
   * comprobante que no existe y la fuente acepta igual (`describeMissing`). Se llama una vez por cada eleccion, antes
   * de devolverla, y puede escribir en pantalla lo que se muestra del elegido (la nota E, a quien y por cuanto fue).
   */
  readonly accept?: (picked: PickedVoucher<T>) => string | undefined;
  /** El elegido con lo que hay que buscar aparte antes de usarlo, con la base de esta computadora. Va antes de `accept`. */
  readonly complete?: (invoice: T, records: VoucherRecordStore | undefined) => Promise<T>;
  /** Sin mirar lo guardado en esta computadora, tambien en produccion: el asociado de la nota E (LIBRO-1 PR 3b). */
  readonly arcaOnly?: boolean;
  readonly message: string;
  /**
   * Modo explorar: en vez de devolver el elegido, lo pasa aca y vuelve a mostrar la lista sin perder lo cargado.
   * Solo se sale con "Volver".
   */
  readonly onPick?: (picked: PickedVoucher<T>) => Promise<void> | void;
  readonly pointOfSale: number;
  /** El elegido la vez anterior, al volver a la pregunta: arranca marcado (o escrito, si se ingreso a mano). */
  readonly previous?: { readonly number: number; readonly pointOfSale: number };
  /**
   * Debajo de la lista, cuantos se trajeron de ARCA y quedaron guardados (la leyenda de `ultimos`), sumando cada
   * tanda que llego. Solo en Mis comprobantes: en Repetir y Notas importa elegir, no el origen.
   */
  readonly showOrigins?: boolean;
  readonly voucherKind: PickerVoucherKind;
}

interface PickInvoiceOptions extends PickVoucherOptions<IssuedVoucher> {
  readonly voucherKind: VoucherKindDefinition;
}

/** El spinner del selector: si contesta la base, "en ARCA" mentiria. */
const SEARCHING_TEXT = 'Buscando comprobantes...';

const LOAD_MORE = 'cargar-mas';

/** Lo que no salio de la base. */
const ARCA_ORIGIN: VoucherOrigin = { kind: 'arca' };
const BY_NUMBER = 'a-mano';

type PickerChoice<T> = T | typeof BY_NUMBER | typeof LOAD_MORE;

/** Separa las columnas de cada fila del listado. */
const COLUMN_SEPARATOR = ` ${uiSymbol('separator')} `;

/**
 * Linea punteada tenue que enmarca el listado, del mismo ancho que la barra de estado de ARCA.
 * @inquirer deja un espacio antes de cada separador; por eso se resta uno al ancho.
 */
function listRule(): Separator {
  return new Separator(colorize(uiSymbol('rule').repeat(statusBarWidth() - 1), 'muted'));
}

/**
 * La leyenda de `ultimos` debajo de la linea de cierre, con `legendLines` como la del comando: centrada en el ancho de
 * la linea y partida en lineas parejas. Un Separator vacio dibujaria su linea por defecto: una en blanco va como ' '.
 * @internal Exportada para el test de la leyenda.
 */
export function legendSeparators(legend: readonly string[]): Separator[] {
  return legendLines(legend, statusBarWidth() - 1).map((row) => new Separator(row === '' ? ' ' : row));
}

/**
 * Punto de venta y numero, a mano. El punto de venta, de la lista de ARCA del servicio con todos los puntos (la factura
 * pudo salir de uno que hoy esta de baja), o escrito (TUI-38). Volver desde el numero vuelve al punto de venta, con el
 * elegido.
 */
async function askPointOfSaleAndNumber(
  salesPoints: PointOfSaleList,
  defaultPointOfSale: number,
  previous: { readonly number: number; readonly pointOfSale: number } | undefined,
  validate: VoucherNumberValidators = validateSearchedVoucher,
): Promise<{ readonly number: number; readonly pointOfSale: number } | undefined> {
  let chosen = previous?.pointOfSale;

  for (;;) {
    const pointOfSale = await askPointOfSale(salesPoints, {
      defaultValue: defaultPointOfSale,
      include: 'all',
      message: 'Punto de venta:',
      previous: chosen,
      validate: validate.pointOfSale,
    });

    if (pointOfSale === BACK) {
      return undefined;
    }

    chosen = pointOfSale;

    const number = await askTextStep('Número:', {
      previousAnswer: previous ? String(previous.number) : undefined,
      validate: validate.number,
    });

    if (number !== BACK) {
      return { number: Number(number.trim()), pointOfSale };
    }
  }
}

/**
 * Con la lista en pantalla, si ARCA contesta con un error (`VoucherQueryError`) se muestra y se sigue en la
 * lista (o en la pregunta), sin perder lo cargado. Los demas errores salen al menu, como siempre.
 */
export async function orShowQueryError<T>(search: () => Promise<T>): Promise<T | undefined> {
  try {
    return await search();
  } catch (error) {
    if (!(error instanceof VoucherQueryError)) {
      throw error;
    }

    await showAssistantError(error);

    return undefined;
  }
}

/**
 * Lo que el selector usa para buscar (LIBRO-1 PR 3b): la base de esta computadora, si se lee (`isArcaOnly`), y la espera
 * con su spinner, al que la base tomada le cambia el texto.
 */
interface PickerLookup {
  readonly environment: ArcliEnvironment;
  readonly options: VoucherLookupOptions;
  readonly search: <R>(run: () => Promise<R>, options?: ArcaWaitOptions) => Promise<R>;
}

/** Los avisos de la base de una busqueda (dañada, sin permiso, version nueva): el panel "Datos locales". */
function warnLocalLookup(
  local: LocalLookupReport,
  scope: { readonly environment: ArcliEnvironment; readonly pointOfSale: number; readonly shortcut: string },
): void {
  writeLocalDataNotices(describeLocalLookup(local, scope));
}

/**
 * Pide punto de venta y numero, y lo busca: primero en lo guardado y, si no esta, en ARCA. Volver, un comprobante
 * inexistente o un error de ARCA vuelven a la lista, salvo que la fuente acepte el inexistente igual
 * (`describeMissing`).
 */
async function askVoucherByNumber<T extends { readonly number: number; readonly unreadable?: undefined }, M>(
  source: VoucherSource<T, M>,
  lookup: PickerLookup & { readonly salesPoints: PointOfSaleList },
  voucherKind: PickerVoucherKind,
  defaultPointOfSale: number,
  previous?: { readonly number: number; readonly pointOfSale: number },
): Promise<Back | PickedVoucher<T> | { readonly accepted: M }> {
  const typed = await askPointOfSaleAndNumber(lookup.salesPoints, defaultPointOfSale, previous, source.validate);

  if (!typed) {
    return BACK;
  }

  const { number, pointOfSale } = typed;
  const { environment } = lookup;
  const search = await orShowQueryError(() =>
    lookup.search(
      async () => {
        try {
          const looked = await asQuery(() =>
            lookupVoucherIfExists(
              source.lookup,
              { environment, number, pointOfSale },
              { ...lookup.options, queryArca: (run) => run(source.lookup) },
            ),
          );
          const found = 'missing' in looked ? undefined : looked;
          const invoice = found && source.voucherOf(found);
          const saved = 'missing' in looked && looked.saved !== undefined;

          return {
            found: found && invoice ? { invoice, local: found.local, origin: found.origin } : undefined,
            // Lo que pasó con la base se avisa también si no existe (por ejemplo, dañada: se consultó a ARCA).
            local: looked.local,
            missing: found ? undefined : await source.describeMissing?.(pointOfSale, number, { saved }),
            saved,
          };
        } catch (error) {
          const missing =
            error instanceof VoucherQueryError
              ? await source.describeMissing?.(pointOfSale, number, { queryError: error })
              : undefined;

          if (!missing) {
            throw error;
          }

          return { found: undefined, local: undefined, missing, saved: false };
        }
      },
      { pending: true },
    ),
  );

  if (!search) {
    return BACK;
  }

  const { found, local, missing, saved } = search;
  const scope = { environment, pointOfSale, shortcut: voucherKind.shortcut };

  if (!found) {
    warnLocalLookup(local ?? {}, scope);

    writeTerminalOutput(
      noticePanel(
        missing?.notice ??
          (saved
            ? `${savedWithoutDetail(voucherKind, pointOfSale, number)}. Lo guardado se ve en "Comprobantes de un período", en Consultas.`
            : `No existe ${formatVoucherWithArticle(voucherKind)} N° ${formatVoucherNumber(pointOfSale, number)}.`),
        'warning',
      ),
    );

    return missing?.accepted === undefined ? BACK : { accepted: missing.accepted };
  }

  warnLocalLookup(found.local, scope);

  return { invoice: found.invoice, origin: found.origin, pointOfSale };
}

/** Uno que ARCA dice que no existe y está guardado sin el detalle, por ejemplo importado. */
const savedWithoutDetail = (voucherKind: NamedVoucher, pointOfSale: number, number: number): string =>
  `${formatSavedVoucher(voucherKind, formatVoucherNumber(pointOfSale, number))}, pero ARCA no da su detalle`;

/**
 * Una factura que ARCA no tiene (o que no se pudo consultar: `queryReason`), en un punto de venta que no es de web service: el asistente no puede copiar sus
 * datos, asi que los pregunta (ver `noteSteps`).
 *
 * @internal Exportado para los tests.
 */
export function missingNonWebServiceInvoiceNotice(
  voucherKind: VoucherKindDefinition,
  pointOfSale: number,
  number: number,
  origin: OtherSystemInvoice['origin'],
  { queryReason, saved = false }: { readonly queryReason?: string; readonly saved?: boolean } = {},
): string {
  const where =
    origin === 'other'
      ? `el punto de venta ${pointOfSale} no es de web service`
      : `no se pudo consultar si el punto de venta ${pointOfSale} es de web service`;

  const label = `${formatVoucherWithArticle(voucherKind)} N° ${formatVoucherNumber(pointOfSale, number)}`;
  const what =
    queryReason !== undefined
      ? describeFailedVoucherQuery(label, queryReason)
      : saved
        ? savedWithoutDetail(voucherKind, pointOfSale, number)
        : `ARCA no tiene ${label}`;

  return `${what} y ${where}. Si es de Comprobantes en línea o de un controlador fiscal, seguí: como no se pueden copiar sus datos, te los pregunto. Si no, volvé y revisá el número.`;
}

/** Un comprobante A, B o C emitido, por wsfe. Ver `pickVoucher`. */
export async function pickInvoice(
  session: InteractiveSession,
  options: PickInvoiceOptions,
): Promise<Back | PickedInvoice> {
  return pickVoucher(session, options, invoiceSource(session, options.voucherKind));
}

/**
 * El asociado de una nota A, B, C o FCE: como `pickInvoice`, pero si el ingresado a mano no existe (o ARCA contesta
 * con un error) y su punto de venta no es de web service (mismo criterio que `checkAssociatedInArca`), lo devuelve igual
 * para preguntar sus datos.
 */
export async function pickNoteInvoice(
  session: InteractiveSession,
  options: PickInvoiceOptions,
): Promise<Back | OtherSystemInvoice | PickedInvoice> {
  const { voucherKind } = options;

  return pickVoucher(session, options, {
    ...invoiceSource(session, voucherKind),
    validate: validateAssociatedVoucher,
    describeMissing: async (pointOfSale, number, { queryError, saved } = {}) => {
      if (queryError?.exists) {
        return {
          notice: `${formatVoucherSubject(voucherKind)} ${formatVoucherNumber(pointOfSale, number)} existe en ARCA, pero ARCLI no pudo leer sus datos para copiarlos. Elegí otro comprobante o emití la nota con un comando.`,
        };
      }

      const queryReason = queryError?.reason;
      const origin = await classifyAssociatedPointOfSale({
        history: session.historyGateway,
        pointOfSale,
        queryFailed: queryReason !== undefined,
        // La misma lista que la pregunta del punto de venta: una sola consulta en la sesion (TUI-38).
        salesPoints: sessionSalesPointsGateway(session),
        voucherType: voucherKind.arcaType,
      });

      return origin === 'web-service' || (queryReason !== undefined && origin === 'unknown')
        ? undefined
        : {
            accepted: {
              number,
              origin,
              otherSystem: true,
              pointOfSale,
              ...(queryReason === undefined ? {} : { queryReason }),
            },
            notice: missingNonWebServiceInvoiceNotice(voucherKind, pointOfSale, number, origin, { queryReason, saved }),
          };
    },
  });
}

function invoiceSource(session: InteractiveSession, voucherKind: VoucherKindDefinition): VoucherSource<IssuedVoucher> {
  const { historyGateway } = session;
  const { arcaType } = voucherKind;

  return {
    formatRows: formatVoucherPickerRows,
    getLastNumber: (pointOfSale) => historyGateway.getLastNumber(pointOfSale, arcaType),
    lookup: { gateway: historyGateway, service: 'wsfe', voucherKind },
    voucherOf: (detail) => (detail.service === 'wsfe' ? detail.voucher : undefined),
    vouchersOf: (list) => (list.service === 'wsfe' ? list.vouchers : []),
  };
}

/** Un comprobante E (factura o nota) emitido, por wsfex, igual que `arcli ultimos fe`. Ver `pickVoucher`. */
export async function pickExportVoucher(
  session: InteractiveSession,
  gateway: Pick<ExportGateway, 'getLastVoucherNumber' | 'getVoucher'>,
  options: PickVoucherOptions<ExportIssuedVoucher> & {
    /** Lo que se acepta escrito a mano: la nota pasa los topes de su asociado. */
    readonly validate?: VoucherNumberValidators;
    readonly voucherKind: ExportVoucherKind;
  },
): Promise<Back | PickedVoucher<ExportIssuedVoucher>> {
  const { arcaType } = options.voucherKind;

  return pickVoucher(session, options, {
    formatRows: (_pointOfSale, vouchers, separator, width) => formatExportVoucherPickerRows(vouchers, separator, width),
    getLastNumber: (pointOfSale) => gateway.getLastVoucherNumber(arcaType, pointOfSale),
    lookup: { gateway, service: 'wsfex', voucherKind: options.voucherKind },
    validate: options.validate,
    voucherOf: (detail) => (detail.service === 'wsfex' ? detail.voucher : undefined),
    vouchersOf: (list) => (list.service === 'wsfex' ? list.vouchers : []),
  });
}

/**
 * Elegir un comprobante emitido: los ultimos del punto de venta configurado, con opciones para cargar mas
 * o ingresar el numero a mano (por ejemplo, uno viejo o de otro punto de venta).
 */
async function pickVoucher<T extends { readonly number: number; readonly unreadable?: undefined }, M = never>(
  session: InteractiveSession,
  options: PickVoucherOptions<T>,
  source: VoucherSource<T, M>,
): Promise<Back | M | PickedVoucher<T>> {
  const {
    accept,
    arcaOnly,
    complete,
    message,
    onPick,
    pointOfSale,
    previous,
    showOrigins = false,
    voucherKind,
  } = options;
  const { environment } = session.runtime;
  // Comprobantes por tanda: los primeros y cada "cargar mas".
  const pageSize = resolveRowsPerList(session.runtime.config);
  // Con que se le cambia el texto al spinner en curso si la base esta tomada; sin spinner (cargando mas), nada.
  const waiting: { setText: (text: string) => void } = { setText: () => undefined };
  const lookup: PickerLookup = {
    environment,
    // Lo guardado primero, salvo en testing (decision 10) o con `arcaOnly`; lo traido de ARCA se guarda igual (LIBRO-1
    // PR 3b).
    options: {
      arcaOnly: isArcaOnly({ arca: arcaOnly }, session.runtime),
      records: openLocalVoucherRecords(session.runtime, {
        onWaiting: () => waiting.setText(LOCAL_RECORDS_BUSY_TEXT),
      }),
    },
    search: (run, waitOptions) =>
      waitForArca(
        SEARCHING_TEXT,
        async (_signal, setText) => {
          waiting.setText = setText;

          try {
            return await run();
          } finally {
            waiting.setText = () => undefined;
          }
        },
        waitOptions,
      ),
  };
  // De donde salio cada uno de la lista: para la leyenda y para quien lo elige.
  const originOf = new WeakMap<T, VoucherOrigin>();
  // Por tanda, los que salteo porque existen y no se pudieron leer, y lo que paso con la base: se avisan si se muestra.
  const skippedIn = new WeakMap<T[], readonly UnreadableVoucher[]>();
  const localIn = new WeakMap<T[], LocalLookupReport>();
  // Cuantos trajo de ARCA y guardo, sumando cada tanda que llega (para la leyenda). Tambien una de "cargar mas" que se
  // descarto porque se eligio otra cosa: igual quedo guardada, y al volver a pedirla sale de la base y no sumaria.
  let savedFromArca = 0;
  let skippedAny = false;
  let lastNumber = 0;
  const scope = { environment, pointOfSale, shortcut: voucherKind.shortcut };
  // Lo de cada tanda de "cargar mas" se guarda despues de mostrarla (page-saves.ts). Su base, aparte y sin cambiarle
  // el texto a ningun spinner: con la base tomada, cada intento bloquea a lo sumo unos 50 ms (`responsive`).
  const saves = pageSaves(
    { ...scope, fetched: voucherKind },
    {
      key: `${session.runtime.cuit}-${environment}`,
      open: (singleAttempt) => openLocalVoucherRecords(session.runtime, { responsive: true, singleAttempt }),
    },
  );
  const pageOptions: VoucherLookupOptions = { ...lookup.options, records: saves.records };
  // Desde el ultimo numero (la primera tanda, tambien al reintentarla) registra el ultimo; las demas son paginas.
  const listFrom = async (fromNumber: number): Promise<T[]> => {
    const request = { environment, limit: pageSize, pointOfSale };
    const list = await asQuery(async () => {
      if (fromNumber === lastNumber) {
        return lookupVoucherList(source.lookup, { ...request, lastNumber }, lookup.options);
      }

      // Tambien si la tanda se descarta porque se eligio otra cosa: igual se guarda.
      const page = await lookupVoucherPage(source.lookup, { ...request, fromNumber }, pageOptions);

      saves.later(page);

      return page;
    });
    const listed = source.vouchersOf(list);
    const batch: T[] = [];

    listed.forEach((voucher, index) => {
      // Los que no se pudieron leer no se pueden elegir.
      if (!voucher.unreadable) {
        batch.push(voucher);
        originOf.set(voucher, list.origins[index] ?? ARCA_ORIGIN);
      }
    });

    skippedIn.set(
      batch,
      listed.filter((voucher): voucher is UnreadableVoucher => voucher.unreadable === true),
    );
    localIn.set(batch, list.local);
    savedFromArca += list.savedFromArca;

    return batch;
  };
  const warnBatch = (batch: T[]) => {
    const notice = formatSkippedVouchers(pointOfSale, skippedIn.get(batch) ?? []);

    if (notice) {
      skippedAny = true;
      writeTerminalOutput(notice);
    }

    warnLocalLookup(localIn.get(batch) ?? {}, scope);
  };
  const originsOnScreen = (): string[] => (showOrigins ? originsLegend(savedFromArca) : []);

  lastNumber = await waitForArca(SEARCHING_TEXT, () => source.getLastNumber(pointOfSale), { query: true });

  const firstBatch = await orShowQueryError(() => lookup.search(() => listFrom(lastNumber), { pending: true }));
  const invoices: T[] = firstBatch ?? [];
  // La primera tanda fallo y todavia no se pudo cargar: no se sabe si hay comprobantes.
  let firstBatchPending = !firstBatch;
  // Proximo numero a consultar al cargar mas.
  let nextNumber = firstBatchPending ? lastNumber : lastNumber - pageSize;
  // Al volver a la pregunta, el elegido antes; si no esta en la lista, "a mano".
  const findPrevious = (): T | undefined =>
    previous?.pointOfSale === pointOfSale ? invoices.find((item: T) => item.number === previous.number) : undefined;
  const previousInList = findPrevious();
  // Lo que arranca escrito al ingresar el numero a mano: el elegido antes o, si no sirvio, el ultimo ingresado.
  let typedBefore = previous;
  let defaultChoice: Back | PickerChoice<T> | undefined =
    previous && !firstBatchPending ? (previousInList ?? BY_NUMBER) : undefined;
  // Lo escrito para filtrar y la marcada mientras la lista esta en pantalla: al terminar una carga se redibuja igual.
  // Un objeto y no dos variables: `onChange` las cambia desde el prompt, y TypeScript no lo ve.
  const onScreen: { marked?: ListSelectState<Back | PickerChoice<T>>; typed: string } = { typed: '' };
  const markedValue = () => onScreen.marked?.value;
  const listOptions = () => ({
    filter: true,
    initialTerm: onScreen.typed,
    onChange: (state: ListSelectState<Back | PickerChoice<T>>) => {
      onScreen.typed = state.term;
      onScreen.marked = state;
    },
  });

  const warnIfEmpty = () => {
    if (invoices.length === 0 && !skippedAny) {
      writeTerminalOutput(formatEmptyVoucherList(voucherKind, pointOfSale));
    }
  };

  if (firstBatch) {
    warnBatch(firstBatch);
    warnIfEmpty();
  }

  // Tanda pedida a ARCA con "cargar mas" mientras la lista sigue en pantalla. Se corta al salir del selector, tambien
  // con Ctrl+C: nadie la espera.
  let loading: Promise<T[]> | undefined;
  const background = new AbortController();

  try {
    for (;;) {
      // Lo que termino de guardarse desde el ultimo redibujo: a la leyenda y, si algo paso con la base, el aviso.
      savedFromArca += saves.showFinished();

      const choices: Array<Choice<PickerChoice<T>> | Separator> = [];

      // El listado y "cargar mas" van entre lineas punteadas; buscar a mano queda afuera.
      if (invoices.length > 0 || firstBatchPending || (skippedAny && nextNumber > 0)) {
        // Las filas llegan hasta el final de la linea punteada; el cursor "❯ " ocupa dos columnas.
        const rows = source.formatRows(pointOfSale, invoices, COLUMN_SEPARATOR, statusBarWidth() - 2);

        choices.push(
          listRule(),
          ...invoices.map((item, index) => ({
            name: rows[index] ?? '',
            // Al elegirla queda solo el numero, no la fila entera.
            short: formatVoucherNumber(pointOfSale, item.number),
            value: item,
          })),
        );

        if (loading) {
          // "Cargando…" se sigue viendo mientras se filtra.
          choices.push(new Separator(' '), new PinnedSeparator(colorize(` Cargando${uiSymbol('ellipsis')}`, 'muted')));
        } else if (nextNumber > 0) {
          choices.push(new Separator(' '), {
            name: `+ ${firstBatchPending ? 'Volver a cargar' : 'Cargar más'}${uiSymbol('ellipsis')}`,
            value: LOAD_MORE,
          });
        }

        choices.push(
          listRule(),
          // La leyenda de `ultimos`, centrada debajo de la linea de cierre, con lo cargado hasta ahora.
          ...legendSeparators(originsOnScreen()),
          new Separator(' '),
        );
      }

      choices.push({
        description: 'Uno más viejo o de otro punto de venta',
        name: `# Ingresar el número a mano${uiSymbol('ellipsis')}`,
        value: BY_NUMBER,
      });

      const pageSizeOnScreen = fitPageSize(choices.length);
      let answer: Back | PickerChoice<T>;

      onScreen.marked = undefined;

      if (loading) {
        const batch: Promise<T[]> = loading;
        const result: LoadingResult<PickerChoice<T>, T[]> | undefined = await orShowQueryError(() =>
          chooseStepWhileLoading(message, choices, defaultChoice, pageSizeOnScreen, batch, listOptions()),
        );

        loading = undefined;

        if (!result) {
          // Como al terminar la carga, el cursor queda donde lo dejaste; si no, en el boton, para reintentar.
          defaultChoice = markedValue() ?? LOAD_MORE;
          continue;
        }

        if ('loaded' in result) {
          nextNumber -= pageSize;
          warnBatch(result.loaded);

          await saves.briefly();

          if (firstBatchPending) {
            // Como si la primera tanda llegara ahora.
            firstBatchPending = false;
            invoices.push(...result.loaded);
            warnIfEmpty();
            // El boton de volver a cargar ya no esta: marcarlo no es elegir.
            const marked = markedValue() === LOAD_MORE ? undefined : markedValue();

            defaultChoice = marked ?? findPrevious() ?? (previous ? BY_NUMBER : invoices[0]);
            continue;
          }

          // El cursor queda donde lo dejaste; si no lo moviste, en el primero nuevo y, si no vino ninguno, en "cargar
          // mas" o "a mano".
          defaultChoice = markedValue() ?? result.loaded[0] ?? (nextNumber > 0 ? LOAD_MORE : BY_NUMBER);
          invoices.push(...result.loaded);
          continue;
        }

        // Se eligio otra opcion antes de que terminara la carga: lo que llegue se descarta.
        answer = result.answer;
      } else {
        // Mientras se guarda una tanda, la lista queda en pantalla y se redibuja con la leyenda al terminar.
        const result = (await saves.chooseWhileSaving(
          message,
          choices,
          defaultChoice,
          pageSizeOnScreen,
          listOptions(),
        )) ?? { answer: await chooseStep(message, choices, defaultChoice, pageSizeOnScreen, listOptions()) };

        if ('loaded' in result) {
          defaultChoice = markedValue() ?? defaultChoice;
          continue;
        }

        answer = result.answer;
      }

      // Lo escrito sigue solo mientras la lista se redibuja por una carga.
      if (answer !== LOAD_MORE) {
        onScreen.typed = '';
      }

      if (answer === BACK) {
        return BACK;
      }

      if (answer === LOAD_MORE) {
        // La misma lista se vuelve a dibujar en su lugar, con "Cargando…" en vez del boton.
        eraseLastAnswer();
        loading = withCancellableQueries(background.signal, () => listFrom(nextNumber));
        defaultChoice = invoices.at(-1);
        continue;
      }

      let picked: PickedVoucher<T>;

      if (answer === BY_NUMBER) {
        const byNumber = await askVoucherByNumber(
          source,
          { ...lookup, salesPoints: pointOfSaleList(session, source.lookup.service) },
          voucherKind,
          pointOfSale,
          typedBefore,
        );

        if (byNumber === BACK) {
          defaultChoice = BY_NUMBER;
          continue;
        }

        // Un comprobante que no existe pero igual sirve sale del selector, tambien en modo explorar.
        if ('accepted' in byNumber) {
          return byNumber.accepted;
        }

        picked = byNumber;
      } else {
        picked = { invoice: answer, origin: originOf.get(answer) ?? ARCA_ORIGIN, pointOfSale };
      }

      if (complete) {
        const { invoice } = picked;

        picked = { ...picked, invoice: await lookup.search(() => complete(invoice, lookup.options.records)) };
      }

      const rejection = accept?.(picked);

      if (rejection !== undefined) {
        writeTerminalOutput(noticePanel(rejection, 'warning'));

        if (answer === BY_NUMBER) {
          typedBefore = { number: picked.invoice.number, pointOfSale: picked.pointOfSale };
        }

        defaultChoice = answer;
        continue;
      }

      if (!onPick) {
        return picked;
      }

      await onPick(picked);
      defaultChoice = answer;
    }
  } finally {
    background.abort();
    // No espera lo que sigue guardandose: lo elegido sigue enseguida y el aviso sale en la proxima pantalla.
    saves.close();
  }
}
