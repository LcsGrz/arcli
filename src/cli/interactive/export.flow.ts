import { isForeignCurrency } from '../../modules/billing/billing.currency';
import { EXPORT_VOUCHER_KIND } from '../../modules/catalog/export-kinds';
import {
  BILLS_EXPORT_TYPE,
  DEFAULT_EXPORT_CURRENCY_CODE,
  DEFAULT_EXPORT_TYPE,
  type ExportType,
} from '../../modules/catalog/export-values';
import { formatVoucherWithArticle } from '../../modules/catalog/voucher-names';
import type { StoredClient } from '../../modules/clients/client-store';
import type { ArcliConfig } from '../../modules/config/config.schemas';
import { deliveryPanels } from '../../modules/email/email-outcome.presenter';
import { unsentEmail } from '../../modules/email/email-request';
import { emitExport, type ExportPreview, previewExport } from '../../modules/export/export.emission';
import type { ExportGateway } from '../../modules/export/export.gateway';
import { EXPORT_PAYMENT_TERMS_SUGGESTIONS } from '../../modules/export/export.payload';
import {
  assertSchedulableExport,
  scheduledFromExport,
  unsentAfterExportPreview,
} from '../../modules/export/export.pending';
import { formatExportResultAsText } from '../../modules/export/export.presenter';
import { clientDataFromExportResult } from '../../modules/export/export.save-client';
import type { CachedExportGateway } from '../../modules/export/export.table-cache';
import { isRetryableTableError, queryFailureReason } from '../../modules/export/export.tables';
import type {
  ExportActivity,
  ExportCurrency,
  ExportExecutionResult,
  ExportIssuedVoucher,
  ExportReadSoFar,
  ExportVoucherInput,
} from '../../modules/export/export.types';
import { exportTypeChoices } from '../../modules/interactive/choices';
import { buildExportEquivalentCommand } from '../../modules/interactive/export-equivalent-command';
import {
  activeSavedExportClient,
  buildExportInput,
  exportFinalize,
  type ExportFlowState,
  exportRuleScope,
  type SavedExportClientChoice,
  savedExportClientChoice,
} from '../../modules/interactive/export-input';
import { isCountryCuitMissing } from '../../modules/interactive/export-optionals';
import { activityToSave } from '../../modules/interactive/steps/config-offer';
import { fieldLens } from '../../modules/interactive/steps/lens';
import { BACK, requireStepValue, runWizard, type WizardStep } from '../../modules/interactive/wizard';
import { localSaveOfExport } from '../../modules/local-data/local-save.presenter';
import { savedRecordOf } from '../../modules/vouchers/voucher-lookup';
import { exportPdfCorrection } from '../../modules/vouchers/voucher-record-correction';
import { systemClock } from '../../services/time/system-clock';
import { noticePanel, writeTerminalOutput } from '../../ui';
import { isOutputLost } from '../closed-output';
import { interruptiblePdfSteps } from '../commands/billing.command.pdf';
import { attachExportPdf, exportEmailable } from '../commands/export.command.pdf';
import { clockOfDay, officialRateFor } from '../commands/schedule-flag';
import { recordExportEmission, recordFailedExportPdf, recordMissingExportPdf } from '../emitted-vouchers';
import { createExportVoucherGateway } from '../export-voucher-gateway';
import type { DeliveryInterruption } from '../interruption';
import { openLocalClients } from '../local-clients';
import { openLocalPendings, openLocalVoucherRecords } from '../local-records';
import { type CorrectableRecords, correctRecordAfterPdf } from '../record-correction';
import { savedWarningsFor } from '../saved-warnings';

import { waitForArca } from './arca-wait';
import { offerEmittedDelivery } from './delivery-offer';
import { editable, optionalsEdit } from './editable-data';
import { closeWithEmission, type EmissionContext, WITHOUT_EDIT } from './emission-closing';
import {
  activityEdit,
  destinationEdit,
  exportCurrencyEdit,
  exportItemsEdit,
  exportPaymentEdit,
  exportTypeEdit,
  incotermEdit,
  paymentDateEdit,
  paymentTermsEdit,
  permitsEdit,
  taxIdEdit,
  textEdit,
} from './export-editable-data';
import {
  askCountryCuit,
  askDestinationCountry,
  type ExportOptionalsGroup,
  exportOptionalsGroup,
  exportOptionalsStep,
  validateExportText,
} from './export-options';
import {
  askClientName,
  CLIENT_DEPENDENCY,
  habitualDependency,
  habitualOf,
  SAVED_COUNTRY_DEPENDENCY,
  savedDestination,
  savedFor,
  savedInCountry,
  withHabitualLanguage,
} from './export-saved-client';
import { withFinalizeNotice } from './finalize-notice';
import { exportExchangeRateLoader } from './official-exchange-rate';
import { type ChosenExportPointOfSale, withExportPointOfSale } from './point-of-sale';
import { askTextStep, chooseOrTypeStep, chooseStep, isPromptCancellation } from './prompts';
import { offerSavingClient } from './save-client.flow';
import { offerConfig } from './save-to-config';
import { type AssistantClients, assistantClients, writeSavedClientUseNotices } from './saved-clients';
import { type AssistantItems, assistantItems, itemsUseStore } from './saved-items';
import { withEmail } from './schedule.flow';
import { emissionStep, type InteractiveSession } from './session';
import {
  activitiesLoader,
  activityStep,
  currenciesLoader,
  exportCurrencyStep,
  exportExchangeRateStep,
  exportPaymentDateStep,
  exportPaymentStep,
  exportRuleEnv,
  type ExportTables,
  loadExportTables,
} from './steps/export';
import { exportItemsStep } from './steps/export-items';
import { SKIP_HINT } from './text-hints';
import { tolerantTableLoader } from './tolerant-table';

interface ExportFlowLoaders {
  readonly activities: () => Promise<readonly ExportActivity[]>;
  readonly currencies: () => Promise<readonly ExportCurrency[]>;
  /** La cotizacion de aduana con la que arranca la pregunta (`exportExchangeRateLoader`). */
  readonly exchangeRate: ReturnType<typeof exportExchangeRateLoader>;
  readonly incoterms: () => Promise<ReadonlyArray<{ readonly code: string; readonly name: string }>>;
  readonly languages: ExportGateway['getLanguages'];
  readonly units: ExportGateway['getUnits'];
}

const optional = (value: string): string | undefined => value.trim() || undefined;

/** El nombre del incoterm, debajo de la opcion marcada. Sin nombre, o si repite el codigo, no hay nada que sumar. */
function incotermDescription(entry: { readonly code: string; readonly name: string }): string | undefined {
  const name = entry.name.trim();

  return name && name.toUpperCase() !== entry.code.trim().toUpperCase() ? name : undefined;
}

/**
 * Permisos de embarque de una E de bienes, separados por coma o espacio. Vacio, ninguno. arcli no da de alta
 * permisos: los que se informan ya existen en ARCA (en la factura van con `--permiso-existente`).
 */
export async function askPermitsStep(
  _state: unknown,
  { previous }: { readonly previous?: { readonly permits?: readonly string[] } | undefined },
): Promise<typeof BACK | { readonly permits: readonly string[] | undefined }> {
  const answer = await askTextStep('Permisos de embarque ya existentes, separados por coma (Enter si no hay)', {
    previousAnswer: previous?.permits?.join(', '),
  });

  if (answer === BACK) {
    return BACK;
  }

  const permits = answer.split(/[\s,]+/).filter(Boolean);

  return { permits: permits.length > 0 ? permits : undefined };
}

/** De dónde salen las tablas de las preguntas. */
export function exportFlowLoaders(gateway: ReturnType<typeof createExportVoucherGateway>): ExportFlowLoaders {
  // Las preguntas vuelven a consultar una tabla que no contesto a tiempo (`asking`); la vista previa, no.
  return {
    activities: activitiesLoader(gateway.asking),
    currencies: currenciesLoader(gateway.asking),
    exchangeRate: exportExchangeRateLoader(gateway),
    incoterms: () => gateway.asking.getIncoterms(),
    languages: () => gateway.asking.getLanguages(),
    units: () => gateway.asking.getUnits(),
  };
}

/** Pasos de la factura E; cada uno se puede deshacer con "Volver". "Editar" un programado los usa de a uno. */
export function exportSteps(
  tables: ExportTables,
  configuredActivity: number | undefined,
  loaders: ExportFlowLoaders,
  clients: AssistantClients,
  savedItems: AssistantItems | undefined,
): Array<WizardStep<ExportFlowState>> {
  const ruleEnv = exportRuleEnv(configuredActivity);
  const exchangeRateCase = (state: ExportFlowState) => ({
    currencyCode: state.currencyCode ?? DEFAULT_EXPORT_CURRENCY_CODE,
    exportType: requireStepValue(state.exportType, 'exportType'),
    sameCurrency: state.sameCurrency,
  });
  const currencyStep = exportCurrencyStep<ExportFlowState>({
    currencies: loaders.currencies,
    currency: fieldLens('currencyCode'),
    initial: (state) => habitualOf(state).codigoMoneda,
  });
  const currencyOf = (state: ExportFlowState) => state.currencyCode ?? DEFAULT_EXPORT_CURRENCY_CODE;
  // Lo que se edita desde "¿Emitimos?" (TUI-29): todo menos el tipo de comprobante y el punto de venta, que no son
  // pasos de este asistente.
  const destination = destinationEdit<ExportFlowState>();
  const payment = exportPaymentEdit<ExportFlowState>((state) => ({
    currencyCode: currencyOf(state),
    exchangeRate: state.exchangeRate,
    sameCurrency: state.sameCurrency,
  }));
  const optionals = invoiceOptionals(tables, loaders, ruleEnv);

  return [
    {
      edit: textEdit('cliente', 'Cliente', (state) => state.clientName),
      name: 'cliente',
      run: async (state, { previous }) => {
        const answer = await askClientName(clients, tables, previous);

        if (answer === BACK) {
          return BACK;
        }

        // Lo que precarga el cliente: los pasos que lo usan dependen de esto (`habitualDependency`). El idioma va a
        // los opcionales.
        const habitual = answer.savedClient?.habitual;
        const savedClientHabitual = habitual && Object.keys(habitual).length > 0 ? habitual : undefined;

        return answer.savedClient
          ? { ...answer, options: withHabitualLanguage(state.options, answer.savedClient), savedClientHabitual }
          : { ...answer, savedClientHabitual };
      },
      // "Emitir una factura a este cliente" del menú Clientes ya lo trae.
      skip: (state) => state.savedClient?.fromMenu === true,
    },
    {
      dependsOn: [CLIENT_DEPENDENCY],
      edit: textEdit('domicilio', 'Domicilio', (state) => state.clientAddress),
      name: 'domicilio',
      run: async (state, { previous }) => {
        const saved = savedFor(state, previous)?.address;

        if (saved !== undefined) {
          return { clientAddress: saved };
        }

        const answer = await askTextStep('Domicilio del cliente', {
          previousAnswer: previous?.clientAddress,
          validate: validateExportText('clientAddress', 'El domicilio'),
        });

        return answer === BACK ? BACK : { clientAddress: answer.trim() };
      },
    },
    {
      // El pais y su CUIT son un solo dato: con otro destino, el CUIT elegido para el anterior se vuelve a preguntar.
      dependsOn: [CLIENT_DEPENDENCY],
      edit: destination,
      name: 'pais',
      run: async (state, { previous }) => {
        const country =
          savedDestination(state, previous) ??
          (await askDestinationCountry(tables.countries, previous?.destinationCountry));

        if (country === BACK) {
          return BACK;
        }

        return {
          country,
          countryCuitMissing: isCountryCuitMissing({ country, countryCuits: tables.countryCuits }),
          destinationCountry: country.name,
          savedCountry: state.savedClient ? country.code === state.savedClient.countryCode : undefined,
        };
      },
    },
    {
      // ARCA pide el CUIT del pais o el ID impositivo (error 1580): si se deja vacio, el ID impositivo es obligatorio.
      dependsOn: [CLIENT_DEPENDENCY, SAVED_COUNTRY_DEPENDENCY],
      edit: destination,
      name: 'cuit-pais',
      run: async (state, { previous }) => {
        const saved = savedInCountry(state, previous);

        // El guardado con CUIT del país, o sin él pero con ID impositivo (ARCA pide uno de los dos, error 1580). Su CUIT
        // del país va aunque ARCA publique uno, como con `--cliente`.
        if (saved && (saved.countryCuit !== undefined || saved.taxId !== undefined)) {
          return { options: { ...state.options, clientCountryCuit: saved.countryCuit } };
        }

        const country = requireStepValue(state.country, 'country');
        // Al volver arranca escrito, si es del destino (REV-74, #10).
        const cuit = await askCountryCuit(
          { country, countryCuits: tables.countryCuits },
          state.countryCuitMissing
            ? `ARCA no tiene un CUIT publicado para ${country.name}. Elegí el CUIT del país o escribilo`
            : `CUIT del país de ${country.name}`,
          {
            emptyLabel: 'Sin CUIT del país (solo ID impositivo)',
            optional: true,
            previous: previous?.options?.clientCountryCuit,
          },
        );

        return cuit === BACK ? BACK : { options: { ...state.options, clientCountryCuit: cuit } };
      },
      // Con un cliente guardado que trae su CUIT del país, también: así lo emitido es lo mismo que con `--cliente`.
      skip: (state) =>
        !state.countryCuitMissing && !(state.savedCountry === true && state.savedClient?.countryCuit !== undefined),
    },
    {
      // Sin CUIT del pais es obligatorio: depende de si falta y de si se escribio, no del pais en si.
      dependsOn: [
        CLIENT_DEPENDENCY,
        SAVED_COUNTRY_DEPENDENCY,
        { fields: ['countryCuitMissing'], step: 'pais' },
        { fields: ['options.clientCountryCuit'], step: 'cuit-pais' },
      ],
      edit: taxIdEdit(),
      name: 'id-impositivo',
      run: async (state, { previous }) => {
        // Sin CUIT del pais, ARCA pide el ID impositivo (error 1580).
        const required = state.countryCuitMissing && state.options.clientCountryCuit === undefined;
        const saved = savedInCountry(state, previous);

        if (saved && (saved.taxId !== undefined || !required)) {
          return { clientTaxId: saved.taxId };
        }

        const answer = await askTextStep(
          required
            ? 'ID impositivo del cliente en su país (sin CUIT del país, ARCA lo pide)'
            : 'ID impositivo del cliente en su país',
          {
            hint: required ? undefined : SKIP_HINT,
            previousAnswer: previous?.clientTaxId,
            validate: validateExportText('clientTaxId', required ? 'El ID impositivo' : undefined),
          },
        );

        return answer === BACK ? BACK : { clientTaxId: optional(answer) };
      },
    },
    {
      // Otro cliente guardado (u otro escrito) con otro tipo habitual vuelve a precargarlo.
      dependsOn: [habitualDependency('tipoExpo')],
      edit: exportTypeEdit(),
      name: 'tipo',
      run: async (state, { previous }) => {
        const exportType = await chooseStep<ExportType>(
          '¿Qué exportás?',
          exportTypeChoices(),
          previous?.exportType ?? habitualOf(state).tipoExpo ?? DEFAULT_EXPORT_TYPE,
        );

        // La fecha de pago solo va en servicios y otros: si se vuelve y se elige bienes, no queda la anterior. Fuera de
        // bienes no se pregunta el incoterm: el habitual lo pone la entrada (`buildExportInput`), como `--cliente`.
        return exportType === BACK ? BACK : { exportType, incoterm: undefined, paymentDate: undefined };
      },
    },
    // La moneda antes del monto: la pregunta del monto la nombra (REV-74, #12) y, si cambia, el monto se vuelve a
    // escribir.
    {
      ...currencyStep,
      dependsOn: [habitualDependency('codigoMoneda')],
      edit: exportCurrencyEdit(currencyOf),
      // Otra moneda descarta como pagan; en pesos no se pregunta.
      run: async (state, options) => {
        const answer = await currencyStep.run(state, options);

        return answer === BACK
          ? BACK
          : { ...answer, sameCurrency: isForeignCurrency({ currencyCode: answer.currencyCode }) ? undefined : false };
      },
    },
    // Como te pagan y la cotizacion, un solo dato: la cotizacion depende de como te pagan.
    editable(
      exportPaymentStep<ExportFlowState>({
        choosesCurrency: true,
        dependsOn: ['tipo', 'moneda'],
        sameCurrency: fieldLens('sameCurrency'),
        unpublished: (state, voucher) =>
          loaders.exchangeRate.unpublished({ ...voucher, voucherDate: state.options.voucherDate }),
        voucher: exchangeRateCase,
      }),
      payment,
    ),
    // Despues de la moneda, arrancando con la de aduana de ARCA, como "En pesos" en A, B y C (NAV-9).
    editable(
      exportExchangeRateStep<ExportFlowState>({
        dependsOn: ['tipo', 'moneda', 'pago'],
        exchangeRate: fieldLens('exchangeRate'),
        rules: (state) => exportRuleScope(state, ruleEnv),
        suggestion: (state) =>
          loaders.exchangeRate({ ...exchangeRateCase(state), voucherDate: state.options.voucherDate }),
        unpublished: (state) =>
          loaders.exchangeRate.unpublished({ ...exchangeRateCase(state), voucherDate: state.options.voucherDate }),
        voucher: exchangeRateCase,
      }),
      payment,
    ),
    // Sin "Monto total": el total es la suma de los items, que ARCA exige (NAV-10). Los precios van en la moneda: si
    // cambia, los items se conservan y el paso avisa que hay que revisar los importes. Otra moneda olvida la respuesta
    // pero no la lista, que guarda en el memo del cliente (un paso que nunca se olvida): al editar solo "Moneda" tambien
    // se vuelve aca (HE3), y otro cliente con otra moneda habitual, que olvida la moneda, tampoco la pierde.
    editable(
      exportItemsStep<ExportFlowState>({
        saved: savedItems,
        currency: currencyOf,
        dependsOn: [{ fields: ['currencyCode'], step: 'moneda' }],
        items: fieldLens('items'),
        memoOf: 'cliente',
        units: loaders.units,
        voucher: formatVoucherWithArticle(EXPORT_VOUCHER_KIND),
      }),
      exportItemsEdit(currencyOf),
    ),
    {
      dependsOn: [habitualDependency('incoterm')],
      edit: incotermEdit(),
      name: 'incoterm',
      run: async (state, { previous }) => {
        const marked = previous?.incoterm ?? habitualOf(state).incoterm;
        const list = await tolerantTableLoader('incoterms', 'Consultando incoterms...', loaders.incoterms)();

        // Sin la tabla (ARCA la devolvio vacia o fallo: `tolerantTableLoader`), la lista sin filas es una pregunta de
        // texto, y va sin validar contra la tabla, como la actividad (la vista previa avisa).
        if (list.length === 0) {
          const typed = await chooseOrTypeStep<string>('Incoterm (ARCA no devolvió la lista), por ejemplo FOB', [], {
            parse: (value) => value.trim().toUpperCase(),
            previous: marked,
            validate: (value) => (value.trim() ? true : 'El incoterm es obligatorio en la factura E de bienes.'),
          });

          return typed === BACK ? BACK : { incoterm: typed, incotermName: undefined };
        }

        // Sin "Sin incoterm": la factura de bienes lo exige (error 1640).
        const incoterm = await chooseStep(
          'Incoterm:',
          // El nombre tambien lo encuentra al escribir: "free on board" marca FOB.
          list.map((entry) => ({
            description: incotermDescription(entry),
            keywords: entry.name,
            name: entry.code,
            value: entry.code,
          })),
          list.find((entry) => entry.code.trim().toUpperCase() === marked?.toUpperCase())?.code,
          undefined,
          { filter: true },
        );

        return incoterm === BACK
          ? BACK
          : {
              incoterm,
              incotermName: list.find((entry) => entry.code === incoterm)?.name,
            };
      },
      skip: (state) => state.exportType !== BILLS_EXPORT_TYPE,
    },
    {
      edit: permitsEdit(),
      name: 'permisos',
      run: askPermitsStep,
      skip: (state) => state.exportType !== BILLS_EXPORT_TYPE,
    },
    {
      dependsOn: [habitualDependency('formaPago')],
      edit: paymentTermsEdit(),
      name: 'forma-pago',
      run: async (state, { previous }) => {
        // Sugerencias de una lista donde tambien se escribe (TUI-26): ARCA la toma como texto libre. Arranca en la de
        // por defecto, que el comando equivalente no lleva (`--forma-pago` solo si es otra).
        const answer = await chooseOrTypeStep<string>(
          'Forma de pago',
          EXPORT_PAYMENT_TERMS_SUGGESTIONS.map((terms) => ({ label: terms, value: terms })),
          {
            help: 'Elegí una o escribí otra, de hasta 50 caracteres.',
            parse: (text) => text,
            // Texto libre: "Transferencia" va tal cual, no como "Transferencia Internacional".
            preferTyped: true,
            previous: previous?.paymentTerms ?? habitualOf(state).formaPago,
            validate: validateExportText('paymentTerms', 'La forma de pago'),
          },
        );

        return answer === BACK ? BACK : { paymentTerms: optional(answer) };
      },
    },
    // Con la actividad en la config no se pregunta, y entonces no esta en la lista.
    editable(
      activityStep<ExportFlowState>({
        activities: loaders.activities,
        activity: fieldLens('activity'),
        skip: () => configuredActivity !== undefined,
      }),
      activityEdit((state) => state.activity),
    ),
    // Antes de los opcionales (TUI-22): la fecha del comprobante se elige despues, y `finalize` vuelve aca si la deja
    // anterior.
    editable(
      exportPaymentDateStep<ExportFlowState>((state) => state.exportType),
      paymentDateEdit(),
    ),
    editable(exportOptionalsStep(optionals), optionalsEdit(optionals)),
  ];
}

/** El grupo de opcionales de la factura E: el paso y su fila de "¿Qué datos cambiamos?". */
function invoiceOptionals(
  tables: ExportTables,
  loaders: ExportFlowLoaders,
  ruleEnv: ReturnType<typeof exportRuleEnv>,
): ExportOptionalsGroup<ExportFlowState> {
  return exportOptionalsGroup<ExportFlowState>({
    context: (state) => ({
      countryCuit: { country: requireStepValue(state.country, 'country'), countryCuits: tables.countryCuits },
      defaultLanguage: 'Español',
      exportType: requireStepValue(state.exportType, 'exportType'),
      incoterm: state.incoterm ? { code: state.incoterm, description: state.incotermName } : undefined,
      languages: loaders.languages,
      rules: exportRuleScope(state, ruleEnv),
    }),
    name: 'opcionales',
    read: (state) => state.options,
    write: (options) => ({ options }),
  });
}

/** El PDF elegido en "¿Emitimos?". Ya se emitio: un Ctrl+C no puede terminar en "No se emitio nada". */
async function offerExportPdf(
  config: ArcliConfig,
  input: ExportVoucherInput,
  result: ExportExecutionResult,
  delivery: DeliveryInterruption,
  records?: CorrectableRecords,
  /** El cliente con que quedó el comprobante del que se copia, solo para proponer su email. */
  savedClientId?: () => Promise<string | undefined>,
): Promise<void> {
  try {
    const withPdf = await attachExportPdf(
      result,
      { config, input, interactive: true },
      interruptiblePdfSteps(delivery),
    );

    recordFailedExportPdf(withPdf);

    if (withPdf.pdf) {
      writeTerminalOutput(deliveryPanels(withPdf).join('\n'));
    }

    if (withPdf.pdf && 'path' in withPdf.pdf) {
      await correctRecordAfterPdf(
        records,
        { cae: result.response.cae, environment: result.environment, localRecord: result.localRecord },
        exportPdfCorrection(config),
      );

      if (!input.email) {
        await offerEmittedDelivery({
          client: { clientId: input.savedClient?.id, savedClientId },
          config,
          delivery,
          environment: result.environment,
          emailable: (email) => exportEmailable({ ...withPdf, ...unsentEmail({ email }) }, input),
        });
      }
    }
  } catch (error) {
    if (!isPromptCancellation(error)) {
      throw error;
    }

    if (isOutputLost('stdout')) {
      recordMissingExportPdf(result);
    }

    writeTerminalOutput(noticePanel('El comprobante ya quedó emitido; no se generó el PDF.', 'muted'));
  }
}

/** El cliente con que quedó guardado en esta computadora ese comprobante; sin guardado o si no se lee, ninguno. */
async function savedClientIdOf(
  runtime: InteractiveSession['runtime'],
  { arcaType, cae, number, pointOfSale }: ExportIssuedVoucher,
): Promise<string | undefined> {
  const { record } = await savedRecordOf(openLocalVoucherRecords(runtime), { arcaType, cae, number, pointOfSale });

  return record?.clienteId;
}

/**
 * El cierre de los flujos de la E y sus notas (`closeWithEmission`), con los casos de uso de `arcli fe`, `nce` y `nde`.
 * Sin `activity` (las notas la toman del asociado), el comando equivalente no la repite. `associated` es el comprobante
 * que ajusta la nota, ya leido por el flujo: no se consulta otra vez. Con el gateway del comprobante
 * (`createExportVoucherGateway`), si una tabla no contesto a tiempo, la vista previa ofrece volver a consultarla.
 */
export async function emitExportVoucher(
  session: InteractiveSession,
  gateway: CachedExportGateway | ExportGateway,
  rawInput: ExportVoucherInput,
  context: EmissionContext<ExportPreview> = WITHOUT_EDIT,
  options: {
    readonly activity?: number;
    readonly associated?: ExportIssuedVoucher;
    /** En "Repetir", la factura que se copia. */
    readonly repeated?: ExportIssuedVoucher;
    /** El cliente del exterior elegido (CLIENTES-1 PR 4): vínculo, último uso y `--cliente` en el comando equivalente. */
    readonly savedClient?: SavedExportClientChoice;
  } = {},
): Promise<typeof BACK | boolean | { readonly edit: readonly string[] }> {
  const { runtime } = session;
  const { activity, associated, savedClient } = options;
  const source = associated ?? options.repeated;
  const timeouts = 'tableTimeouts' in gateway ? gateway.tableTimeouts : undefined;
  // Las tablas que no contestaron a tiempo en la ultima vista previa (`cacheExportTables`), sin repetir.
  let timedOut: readonly string[] = [];
  /** Lo que leyó la última vista previa, para dejarlo pendiente si falló. */
  let read: ExportReadSoFar = {};
  // ExportService toma el de la config: uno elegido en el asistente va en la entrada (y en el comando equivalente).
  const input: ExportVoucherInput = { ...rawInput, pointOfSale: rawInput.pointOfSale ?? session.typedPointOfSale };
  // La base de clientes que abrió la emisión: sus avisos salen después del resultado, con el spinner parado (`notices`).
  let clients: ReturnType<typeof openLocalClients> | undefined;
  let usedItems: ReturnType<typeof itemsUseStore>;
  const pendings = openLocalPendings(runtime);

  return closeWithEmission<ExportExecutionResult, ExportPreview>(
    {
      emit: async ({ resolved, warnings }, interruption, onWaiting, config, seenSales) => {
        clients = input.savedClient ? openLocalClients(runtime.config) : undefined;
        usedItems = itemsUseStore(runtime.config, input.items);

        return emitExport({
          ...interruption,
          clients: clients?.store,
          clock: systemClock,
          gateway,
          history: gateway,
          input: { ...input, emit: true },
          onEmitted: (result) => {
            recordExportEmission(result);
          },
          pending: pendings.store,
          records: openLocalVoucherRecords(runtime, { onWaiting }),
          resolved,
          runtime: { ...runtime, config },
          savedItems: usedItems?.store,
          seenSales,
          warnings,
        });
      },
      equivalentCommand: () =>
        buildExportEquivalentCommand(input, {
          activity,
          environment: runtime.environment,
          platform: process.platform,
          savedClient,
        }),
      format: (result, { previewShown }) =>
        formatExportResultAsText(result, { environment: runtime.environment, previewShown, raw: false }),
      identify: (result) => ({
        number: result.response.arcaNumber ?? result.payload.Cbte_nro,
        pointOfSale: result.payload.Punto_vta,
      }),
      localSave: localSaveOfExport,
      notices: (results) => writeSavedClientUseNotices(results, clients, usedItems),
      leavePending: {
        pendings,
        unsentAfterPreview: (error) =>
          unsentAfterExportPreview({ config: runtime.config, error, input, now: systemClock.now(), read }).unsent,
      },
      pendingNotices: pendings.writeNotices,
      generatePdf: (result, _previewed, pdf, delivery, issuer) =>
        offerExportPdf(
          issuer.config(),
          { ...input, pdf },
          result,
          delivery,
          () => openLocalVoucherRecords(runtime),
          source && (() => savedClientIdOf(runtime, source)),
        ),
      pdf: input.pdf,
      // Lo que hace `--programar` en `fe`, `nce` y `nde`, con el reloj de ese día.
      schedule: {
        runtime,
        // Una nota sin escribir su tipo ni su moneda lleva los de su asociado.
        assert: (repeats) =>
          assertSchedulableExport(
            {
              ...input,
              currencyCode: input.currencyCode ?? associated?.currencyCode,
              exportType: input.exportType ?? associated?.exportType,
            },
            repeats,
            false,
          ),
        recipient: () =>
          Promise.resolve({
            client: {
              clientId: input.savedClient?.id,
              savedClientId: source && (() => savedClientIdOf(runtime, source)),
            },
            written: input.email,
          }),
        prepare: async (day, repeats, to) => {
          const scheduled = withEmail(input, to);
          const clock = clockOfDay(day);
          const previewed = await waitForArca('Consultando WSFEX...', () =>
            previewExport({
              associated,
              clock,
              countsTableDeadlines: false,
              gateway,
              input: scheduled,
              officialRate: officialRateFor(repeats, systemClock.now()),
              savedWarnings: savedWarningsFor(runtime),
              namesOptions: false,
              runtime,
            }),
          );

          return {
            pending: scheduledFromExport(scheduled, previewed.resolved, {
              namesOptions: false,
              now: clock.now(),
              repeats,
            }),
            previewed,
          };
        },
      },
      preview: async () => {
        const before = timeouts?.log().length ?? 0;

        read = {};

        const previewed = await waitForArca('Consultando WSFEX...', () =>
          previewExport({
            associated,
            clock: systemClock,
            countsTableDeadlines: false,
            gateway,
            input,
            savedWarnings: savedWarningsFor(runtime),
            namesOptions: false,
            onRead: (soFar) => {
              read = soFar;
            },
            runtime,
          }),
        );

        timedOut = [...new Set(timeouts?.log().slice(before))];

        return previewed;
      },
      queryErrors: true,
      receiver: (result) => clientDataFromExportResult(result),
      runtime,
      unreadTables: timeouts && {
        // Una tabla obligatoria (`required` en `resolveExportCatalogs`) que corto la vista previa.
        blocking: (error) => {
          const table = 'failedTable' in gateway ? gateway.failedTable(error) : undefined;

          return table && isRetryableTableError(error) ? { reason: queryFailureReason(error), table } : undefined;
        },
        forget: timeouts.forget,
        timedOut: () => timedOut,
      },
    },
    context,
  );
}

/**
 * Factura E paso a paso. Usa ExportService igual que `arcli fe`, asi que valida y emite exactamente lo mismo.
 * Devuelve BACK si se vuelve desde el primer paso, para volver al selector de comprobantes. Con `savedClient` (del
 * menu Clientes) arranca con ese cliente del exterior cargado. Sin punto de venta en la config, antes lo pide de la
 * lista de WSFEX, arrancando en `chosen` (TUI-38): volver desde la primera pregunta vuelve a esa lista.
 */
export function runExportFlow(
  baseSession: InteractiveSession,
  savedClient?: StoredClient,
  chosen?: ChosenExportPointOfSale,
): Promise<typeof BACK | void> {
  return withExportPointOfSale(baseSession, ({ session }) => runExportWizard(session, savedClient), chosen);
}

async function runExportWizard(session: InteractiveSession, savedClient?: StoredClient): Promise<typeof BACK | void> {
  const { config } = session.runtime;
  const gateway = createExportVoucherGateway(session.runtime);
  const tables = await loadExportTables(gateway);
  const configuredActivity = config.exportacion?.actividad;
  const clients = assistantClients(config);
  // Esc en "¿Emitimos?" vuelve a la ultima pregunta (TUI-15).
  const emission = emissionStep<ExportFlowState, ExportPreview>((state, context) => {
    const input = buildExportInput(state, { configuredActivity });

    return emitExportVoucher(session, gateway, input, context, {
      activity: input.activity,
      savedClient: activeSavedExportClient(state),
    });
  });
  const fromMenu =
    savedClient &&
    savedExportClientChoice(
      savedClient,
      tables.countries.find((country) => country.code === savedClient.pais),
    );
  const state = await runWizard<ExportFlowState>(
    withFinalizeNotice(
      exportSteps(tables, configuredActivity, exportFlowLoaders(gateway), clients, assistantItems(config)),
    ),
    fromMenu
      ? {
          clientName: fromMenu.name ?? fromMenu.ref,
          options: withHabitualLanguage({}, fromMenu),
          savedClient: { ...fromMenu, fromMenu: true },
        }
      : { options: {} },
    undefined,
    {
      confirm: emission.confirm,
      // Las reglas sobre la factura final: si una falla, vuelve a la pregunta que escribe el campo.
      finalize: exportFinalize(exportRuleEnv(configuredActivity)),
    },
  );

  if (!state) {
    return BACK;
  }

  // El cliente escrito, no el elegido de la lista: ese ya está guardado (CLIENTES-1 PR 5).
  await offerSavingClient(session.runtime, emission.emitted(), activeSavedExportClient(state) !== undefined);
  // El punto de venta elegido no se ofrece guardar: `puntoVenta` es uno solo, y uno de WSFEX haria que A, B y C salgan
  // por ese sin preguntar (TUI-38).
  // Guardar una actividad que no llego a ARCA (dejada sin emitir) no tiene sentido: no se sabe si la acepta.
  await offerConfig(activityToSave(state.activity, configuredActivity, emission.authorized()));
}
