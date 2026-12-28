import { formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { formatCuit } from '../../lib/identity/format-cuit';
import { toIsoCurrencyCode } from '../../modules/catalog/currency-codes';
import { resolveRowsPerList } from '../../modules/config/config.schemas';
import { formatFceObligationAsText } from '../../modules/fce/fce-obligation.presenter';
import { type FceStatusRole, listFceStatus, resolveFceStatusQuery } from '../../modules/fce/fce-status';
import { normalizeDocumentNumber, validateCuit } from '../../modules/interactive/validators';
import { BACK } from '../../modules/interactive/wizard';
import { taxpayerNotFoundError } from '../../modules/padron/padron';
import { formatPadronAsText } from '../../modules/padron/padron.presenter';
import { readExportParameterTable } from '../../modules/parameters/export-parameters';
import {
  isExportParameterTable,
  PARAMETER_TABLE_NAMES,
  PARAMETER_TABLES,
  type ParameterEntry,
  type ParameterTable,
  quotableCurrencies,
  type Quotation,
  readWsfeParameterTable,
} from '../../modules/parameters/parameters';
import {
  formatParameterEntriesAsText,
  formatParameterRows,
  formatQuotationAsText,
  PARAMETER_TABLE_HELP,
} from '../../modules/parameters/parameters.presenter';
import { ArcaClientFactory } from '../../services/arca/arca-client.factory';
import { ArcaFceObligationGateway } from '../../services/arca/arca-fce-obligation.gateway';
import { ArcaFceStatusGateway } from '../../services/arca/arca-fce-status.gateway';
import { ArcaPadronGateway } from '../../services/arca/arca-padron.gateway';
import { ArcaParametersGateway } from '../../services/arca/arca-parameters.gateway';
import { writeTerminalOutput } from '../../ui';
import { formatFceStatusAsText } from '../fce-status-output';

import { actionChoice } from './action-choice';
import { waitForArca } from './arca-wait';
import {
  clientsContextOf,
  clientSheet,
  runEmissionFromMenu,
  savedClientByCuit,
  saveQueriedClient,
} from './clients.flow';
import { runHistoryFlow } from './history.flow';
import { runInvoiceFlow } from './invoice.flow';
import { runMonotributoQuery } from './monotributo.flow';
import { markIfNew } from './new-mark';
import { runPeriodVouchersQuery } from './period-vouchers.flow';
import {
  askTextStep,
  browseFilterList,
  chooseFromFilterList,
  chooseOne,
  chooseStep,
  FILTER_LIST_EXTRA_LINES,
  fitPageSize,
} from './prompts';
import { runOptionMenu } from './saved-list-menu';
import type { InteractiveSession } from './session';
import { showingErrors } from './show-assistant-error';
import { runStatusFlow } from './status.flow';
import { runSummaryQuery } from './summary.flow';
import { runVatBookQuery } from './vat-book.flow';
import { runVoucherCheckQuery } from './voucher-check.flow';
import { waitBeforeLeaving } from './wait-before-leaving';

type QueryOption =
  | 'comprobantes'
  | 'constatar'
  | 'cotizacion'
  | 'cuit'
  | 'estado'
  | 'fce'
  | 'fce-estado'
  | 'libro-iva'
  | 'monotributo'
  | 'periodo'
  | 'resumen'
  | 'tablas';

/**
 * Lo que pasa despues de una consulta: seguir en el submenu, esperar antes porque lo que mostro quedaria tapado por el
 * submenu, o volver al menu principal (se emitio una factura).
 */
type QueryOutcome = 'esperar' | 'menu' | 'seguir';

/** Filas por pagina de las tablas de ARCA: las mismas que en las listas de comprobantes (`filasPorLista`). */
function rowsPerPage(session: InteractiveSession): number {
  return resolveRowsPerList(session.runtime.config);
}

type AfterPadron = 'emitir' | 'guardar' | 'no' | 'ver';

/**
 * "Datos de un CUIT", como `arcli padron`. Despues ofrece emitirle una factura, con el CUIT y la condicion IVA ya
 * cargados, y guardarlo como cliente con lo que trajo el padron (sin otra consulta) o, si ya esta guardado, ver su
 * ficha (CLIENTES-1 PR 4).
 */
async function runPadronQuery(session: InteractiveSession): Promise<QueryOutcome> {
  const answer = await askTextStep('CUIT a consultar:', { validate: validateCuit });

  if (answer === BACK) {
    return 'seguir';
  }

  const cuit = normalizeDocumentNumber(answer);
  const { environment } = session.runtime;
  const taxpayer = await waitForArca(
    'Consultando el padrón...',
    () => new ArcaPadronGateway(session.arca).getTaxpayer(cuit),
    { query: true },
  );

  if (!taxpayer) {
    throw taxpayerNotFoundError(cuit, environment);
  }

  writeTerminalOutput(formatPadronAsText({ environment, taxpayer }));

  const receiver = {
    address: taxpayer.address ?? undefined,
    cuit,
    ivaCondition: taxpayer.ivaCondition ?? undefined,
    name: taxpayer.name ?? undefined,
  };

  // Sin CUIT en la config no hay base de clientes; si no se puede leer, se avisa una vez y no se ofrece.
  let clients = session.runtime.config.cuit ? clientsContextOf(session) : undefined;

  for (;;) {
    const saved = clients ? await savedClientByCuit(clients, String(cuit)) : { available: false };

    if (!saved.available) {
      clients = undefined;
    }

    const next = await chooseOne<AfterPadron>(
      `¿Le emitimos una factura a ${taxpayer.name ?? formatCuit(cuit)}?`,
      [
        actionChoice('check', 'Emitir una factura a este CUIT', 'emitir' as const),
        // La hoja del cliente, donde se modifica: el ✎.
        ...(saved.client
          ? [actionChoice('edit', 'Ver el cliente', 'ver' as const)]
          : saved.available
            ? [actionChoice('check', 'Guardarlo como cliente', 'guardar' as const)]
            : []),
        actionChoice('cross', 'No, volver', 'no' as const),
      ],
      undefined,
      { escapeValue: 'no', filter: false },
    );

    if (next === 'no') {
      return 'seguir';
    }

    if (next === 'guardar' && clients) {
      if ((await saveQueriedClient(clients, { cuit: String(cuit), lookup: { taxpayer } })) === 'menu') {
        return 'menu';
      }

      continue;
    }

    if (next === 'ver' && clients && saved.client) {
      if ((await clientSheet(clients, saved.client)) === 'menu') {
        return 'menu';
      }

      continue;
    }

    // Volver desde el primer paso de la factura vuelve a esta pregunta. Cancelarla dice que no se emitio nada.
    if ((await runEmissionFromMenu(() => runInvoiceFlow(session, undefined, receiver))) !== BACK) {
      return 'menu';
    }
  }
}

/** "Si un cliente recibe FCE", como `arcli fce obligado` con la fecha de hoy. Devuelve si mostró la respuesta. */
async function runFceObligationQuery(session: InteractiveSession): Promise<boolean> {
  const answer = await askTextStep('CUIT del cliente:', { validate: validateCuit });

  if (answer === BACK) {
    return false;
  }

  const cuit = normalizeDocumentNumber(answer);
  const issueDate = formatDateAsArcaDate(new Date());
  const obligation = await waitForArca(
    'Consultando ARCA...',
    () => new ArcaFceObligationGateway(session.arca).getObligation(cuit, issueDate),
    { query: true },
  );

  writeTerminalOutput(
    formatFceObligationAsText({ cuit, environment: session.runtime.environment, issueDate, obligation }),
  );

  return true;
}

/** "Estado de las FCE", como `arcli fce estado` sin filtros. Devuelve si mostró la respuesta. */
async function runFceStatusQuery(session: InteractiveSession): Promise<boolean> {
  const rol = await chooseStep<FceStatusRole>('¿Cuáles querés ver?', [
    { description: 'Si el comprador las aceptó o las rechazó', name: 'Las que emitiste', value: 'emisor' },
    { description: 'Primero las que vencen antes', name: 'Las que te hicieron', value: 'receptor' },
  ]);

  if (rol === BACK) {
    return false;
  }

  const now = new Date();
  const listing = await waitForArca(
    'Consultando ARCA...',
    () =>
      listFceStatus(
        new ArcaFceStatusGateway(session.arca),
        resolveFceStatusQuery({ recibidas: rol === 'receptor' }, now),
        now,
      ),
    { query: true },
  );

  writeTerminalOutput(formatFceStatusAsText(listing, session.runtime));

  return true;
}

async function loadTable(session: InteractiveSession, table: ParameterTable): Promise<ParameterEntry[]> {
  const today = formatDateAsArcaDate(new Date());

  return waitForArca(
    'Consultando ARCA...',
    async () =>
      isExportParameterTable(table)
        ? readExportParameterTable(table, new ArcaClientFactory().createExportGateway(session.runtime), today)
        : readWsfeParameterTable(table, new ArcaParametersGateway(session.arca), today),
    { query: true },
  );
}

/**
 * "Monedas y cotizaciones": la tabla de monedas de ARCA (sin el peso), que se filtra por nombre o codigo ("eur" o
 * "060"); Enter muestra la cotizacion oficial, como `arcli parametros cotizacion`, y vuelve a la lista. ARCA da la
 * cotizacion de a una moneda: cada una se pide la primera vez que se elige y despues sale de lo ya consultado.
 */
async function runQuotationQuery(session: InteractiveSession): Promise<void> {
  const currencies = quotableCurrencies(await loadTable(session, 'monedas'));
  const { header, rows } = formatParameterRows('monedas', currencies);
  const choices = currencies.map((entry, index) => ({
    // El ISO tambien sirve para buscar: "usd" encuentra el dolar aunque ARCA lo llame DOL.
    keywords: toIsoCurrencyCode(entry.id),
    label: rows[index] ?? entry.id,
    short: entry.description,
    value: entry.id,
  }));
  const quotations = new Map<string, Quotation>();
  let last: string | undefined;

  for (;;) {
    const currency = await chooseFromFilterList('¿De qué moneda?', choices, {
      defaultValue: last,
      header,
      help: 'Escribí el nombre o el código, por ejemplo "eur" o "060", y Enter muestra la cotización oficial.',
      pageSize: Math.min(rowsPerPage(session), fitPageSize(choices.length, { extraLines: FILTER_LIST_EXTRA_LINES })),
    });

    if (currency === BACK) {
      return;
    }

    last = currency;

    const quotation =
      quotations.get(currency) ??
      (await waitForArca(
        'Consultando la cotización...',
        () => new ArcaParametersGateway(session.arca).getQuotation(currency),
        { query: true },
      ));

    quotations.set(currency, quotation);

    writeTerminalOutput(
      formatQuotationAsText(quotation, session.runtime.environment, {
        currencyName: currencies.find((entry) => entry.id === currency)?.description,
      }),
    );
  }
}

/** Las tablas de "Tablas de ARCA": las de `arcli parametros` menos monedas, que esta en "Monedas y cotizaciones". */
const BROWSABLE_TABLES = PARAMETER_TABLE_NAMES.filter((name) => name !== 'monedas');

/**
 * "Tablas de ARCA": las mismas de `arcli parametros`, menos monedas. Una tabla que entra en una pagina se muestra en su panel; una
 * mas larga, en una lista que se filtra escribiendo y se desplaza con las flechas.
 */
async function runTablesQuery(session: InteractiveSession): Promise<void> {
  let last: ParameterTable | undefined;

  for (;;) {
    const table = await chooseStep<ParameterTable>(
      '¿Qué tabla querés ver?',
      BROWSABLE_TABLES.map((name) => ({
        description: PARAMETER_TABLE_HELP[name],
        name: PARAMETER_TABLES[name],
        value: name,
      })),
      last,
      undefined,
      { filter: true },
    );

    if (table === BACK) {
      return;
    }

    last = table;

    const entries = await loadTable(session, table);
    const pageSize = rowsPerPage(session);

    if (entries.length <= pageSize) {
      writeTerminalOutput(formatParameterEntriesAsText(table, entries, session.runtime.environment));
      continue;
    }

    const { header, rows } = formatParameterRows(table, entries);

    await browseFilterList(PARAMETER_TABLES[table], rows, {
      header,
      help: PARAMETER_TABLE_HELP[table],
      pageSize: Math.min(pageSize, fitPageSize(rows.length, { extraLines: FILTER_LIST_EXTRA_LINES })),
    });
  }
}

async function runQuery(session: InteractiveSession, option: QueryOption): Promise<QueryOutcome> {
  switch (option) {
    case 'comprobantes':
      await runHistoryFlow(session);
      return 'seguir';
    case 'periodo':
      await runPeriodVouchersQuery(session);
      return 'seguir';
    case 'cuit':
      return runPadronQuery(session);
    case 'constatar':
      return (await runVoucherCheckQuery(session)) ? 'esperar' : 'seguir';
    case 'fce':
      return (await runFceObligationQuery(session)) ? 'esperar' : 'seguir';
    case 'fce-estado':
      return (await runFceStatusQuery(session)) ? 'esperar' : 'seguir';
    case 'libro-iva':
      return (await runVatBookQuery(session)) ? 'esperar' : 'seguir';
    case 'cotizacion':
      await runQuotationQuery(session);
      return 'seguir';
    case 'monotributo':
      await runMonotributoQuery(session);
      return 'seguir';
    case 'resumen':
      await runSummaryQuery(session);
      return 'seguir';
    case 'tablas':
      await runTablesQuery(session);
      return 'seguir';
    case 'estado':
      await runStatusFlow(session);
      return 'esperar';
  }
}

/**
 * Submenu "Consultas": los comprobantes emitidos, el Libro IVA y lo que el CLI consulta con `padron`, `constatar`,
 * `fce obligado`, `fce estado`, `monotributo`, `resumen`, `parametros` y `estado`. Un error de ARCA se muestra y vuelve a este submenu; Ctrl+C vuelve al menu principal.
 */
export async function runQueriesMenu(
  session: InteractiveSession,
  /** Despues de "Estado de ARCA": la barra del menu ya no tiene que avisar como esta ARCA. */
  onStatusShown: () => void = () => undefined,
): Promise<void> {
  await runOptionMenu<QueryOption>(
    '¿Qué querés consultar?',
    [
      {
        description: 'Los últimos de cada tipo, o buscar uno por número',
        name: 'Mis comprobantes',
        value: 'comprobantes',
      },
      markIfNew(
        {
          description: 'Por día, semana, mes, año o fechas, con su total y para exportar',
          name: 'Comprobantes de un período',
          value: 'periodo',
        },
        'comprobantes-periodo',
      ),
      markIfNew(
        {
          description: 'Lo facturado en los 12 meses que mira ARCA (experimental)',
          name: 'Cuánto te queda del tope del monotributo',
          value: 'resumen',
        },
        'resumen',
      ),
      markIfNew(
        {
          description: 'Los archivos de ventas de un mes, para importar en el Portal IVA',
          name: 'Libro IVA',
          value: 'libro-iva',
        },
        'libro-iva',
      ),
      markIfNew(
        { description: 'Nombre, domicilio y condición frente al IVA', name: 'Datos de un CUIT', value: 'cuit' },
        'consultas',
      ),
      markIfNew(
        {
          description: 'Si un comprobante que te dieron existe en ARCA y sus datos coinciden',
          name: 'Constatar un comprobante recibido',
          value: 'constatar',
        },
        'constatar',
      ),
      markIfNew(
        {
          description: 'Si está obligado a recibir Factura de Crédito Electrónica, y desde qué importe',
          name: 'Si un cliente recibe FCE',
          value: 'fce',
        },
        'consultas',
      ),
      markIfNew(
        {
          description: 'Si aceptaron o rechazaron las que emitiste, o las que tenés para contestar',
          name: 'Estado de las FCE',
          value: 'fce-estado',
        },
        'fce-estado',
      ),
      markIfNew(
        {
          description: 'Las monedas de ARCA y la cotización oficial de cada una',
          name: 'Monedas y cotizaciones',
          value: 'cotizacion',
        },
        'consultas',
      ),
      markIfNew(
        {
          description: 'Topes de ingresos y cuota mensual de cada categoría',
          name: 'Categorías del monotributo',
          value: 'monotributo',
        },
        'monotributo',
      ),
      markIfNew(
        {
          description: 'Puntos de venta, comprobantes, documentos, alícuotas y más',
          name: 'Tablas de ARCA',
          value: 'tablas',
        },
        'consultas',
      ),
      // Antes en el menú principal: acá deja lugar para que el menú entre en 80x24 (decisión del 11/12).
      { description: 'Servidores, punto de venta y cotización del dólar', name: 'Estado de ARCA', value: 'estado' },
    ],
    async (option) => {
      let outcome = 'seguir' as QueryOutcome;
      const failed = await showingErrors(async () => {
        outcome = await runQuery(session, option);
      });

      if (!failed && option === 'estado') {
        onStatusShown();
      }

      // El submenu ocupa casi toda la pantalla: un error o un resultado quedarian arriba.
      if (failed || outcome === 'esperar') {
        await waitBeforeLeaving('Volver a Consultas');
      }

      return outcome === 'menu';
    },
  );
}
