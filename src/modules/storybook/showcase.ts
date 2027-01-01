import { ConfigurationError, InputValidationError } from '../../lib/errors/app-error';
import type { LocalFiles } from '../../lib/files/local-files';
import { CERTIFICATE_GUIDE_URL } from '../../lib/links';
import { THEME_NAMES } from '../../lib/themes/themes';
import {
  attentionNoticesPanel,
  attentionPanel,
  type BatchOutcome,
  batchOutcomeMark,
  certificateBanner,
  commandPanel,
  dataPanel,
  errorListPanel,
  formatSalesPointRows,
  formatSalesPointsFailed,
  moreHint,
  noticePanel,
  pager,
  pointerRow,
  productionBanner,
  renderRowActionsList,
  scrollHint,
  scrollWindow,
  sectionHeading,
  sheetPanel,
  statusBar,
  testingBanner,
  themeSwatch,
  ticketPanel,
  tipPanel,
} from '../../ui/components';
import { formatAppError } from '../../ui/presenters';
import {
  badge,
  codeSpans,
  colorize,
  highlightJsonValues,
  keysHelpSeparator,
  renderJson,
  renderKeyValueRows,
  renderLogo,
  renderObject,
  renderPanel,
  resolveKeyValueLabelWidth,
  toneText,
  uiSymbol,
  type UiTextColor,
  withIcon,
} from '../../ui/primitives';
import type { UiBorderType } from '../../ui/theme';
import { formatBillingResultAsText } from '../billing/billing.presenter';
import { serializeBillingResult } from '../billing/billing.serialize';
import type { BillingExecutionResult } from '../billing/billing.types.internal';
import type { VoucherKindDefinition } from '../catalog/voucher-kind.types';
import {
  formatCertificateReplacementAsText,
  formatCertificateStatusAsText,
  formatGeneratedRequestAsText,
  formatImportedCertificateAsText,
} from '../certificates/certificate.presenter';
import {
  formatConfigAsText,
  formatConfigChangeWarnings,
  formatConfigDoctorAsText,
  serializeConfig,
  serializeConfigDoctor,
} from '../config/config.presenter';
import { type ArcliConfig, COTIZACION_DEPRECATION_WARNING } from '../config/config.schemas';
import { buildConfigDoctorReport } from '../config/config-doctor';
import { formatFceObligationAsText } from '../fce/fce-obligation.presenter';
import { configSalesPointOptions, type SalesPointOption, salesPointOptions } from '../interactive/sales-points';
import { clientOfferOffNotice } from '../interactive/steps/client-offer';
import {
  describeAssociatedVerification,
  describeLocalSaves,
  type LocalSaveSubject,
} from '../local-data/local-save.presenter';
import { BUNDLED_MONOTRIBUTO_TABLE } from '../monotributo/monotributo.bundled';
import {
  formatMonotributoCategoryAsText,
  formatMonotributoFullAsText,
  formatMonotributoNotices,
  formatMonotributoSummaryAsText,
  type MonotributoReport,
} from '../monotributo/monotributo.presenter';
import { formatPadronAsText } from '../padron/padron.presenter';
import {
  formatParameterEntriesAsText,
  formatParameterTablesAsText,
  formatQuotationAsText,
  formatStatusAsText,
} from '../parameters/parameters.presenter';
import { formatPdfStatusAsText } from '../pdf/pdf.presenter';
import { renderUpdateDetails, renderUpdateNoticePanel } from '../update-check/update-check.presenter';
import type { UpdateCheckResult } from '../update-check/update-check.service';
import { formatVatBookReplacementAsText } from '../vat-book/vat-book.presenter';
import type { VoucherCheckAnswer, VoucherCheckReport } from '../voucher-check/voucher-check';
import { formatVoucherCheckAsText } from '../voucher-check/voucher-check.presenter';
import type { IssuedVoucher } from '../vouchers/voucher-history';
import {
  alignVoucherPickerRows,
  formatVoucherDetailAsText,
  formatVoucherListAsText,
  savedLegend,
} from '../vouchers/voucher-history.presenter';
import { originsLegend } from '../vouchers/voucher-list.presenter';

import {
  buildClientSamples,
  SAMPLE_PADRON_WARNING,
  sampleClientNotFound,
  sampleEmittedClientSaves,
  sampleUnreadableClients,
} from './client-samples';
import { buildExportSamples } from './export-samples';
import { buildIconSections } from './icons-scene';
import { buildLocalDataSamples } from './local-data-samples';
import { buildPendingSamples } from './pending-samples';
import { STORYBOOK_SHOWCASE_THEME } from './showcase-theme';

/** Cuándo se guardó lo de las escenas de lo guardado: las 12:00 del 18/11 en Argentina. */
const SAMPLE_SAVED_AT = '2026-11-18T15:00:00.000Z';

export type StorybookScene =
  | 'bordes'
  | 'certificados'
  | 'clientes'
  | 'colores'
  | 'componentes'
  | 'comprobantes'
  | 'configuracion'
  | 'consultas'
  | 'datos'
  | 'errores'
  | 'exportacion'
  | 'iconos'
  | 'json';

function createVoucherKind(partial: Partial<VoucherKindDefinition>): VoucherKindDefinition {
  return {
    arcaType: partial.arcaType ?? 11,
    displayName: partial.displayName ?? 'Factura C',
    family: partial.family ?? 'factura',
    isElectronicCredit: partial.isElectronicCredit ?? false,
    letter: partial.letter ?? 'c',
    shortcut: partial.shortcut ?? 'fc',
  };
}

function createBillingResult(partial: Partial<BillingExecutionResult> = {}): BillingExecutionResult {
  return {
    dryRun: partial.dryRun ?? false,
    environment: partial.environment ?? 'produccion',
    payload: {
      CantReg: 1,
      CbteFch: '20260320',
      CbteTipo: 11,
      Concepto: 2,
      CondicionIVAReceptorId: 5,
      DocNro: 0,
      DocTipo: 99,
      FchServDesde: '20260320',
      FchServHasta: '20260320',
      FchVtoPago: '20260320',
      ImpIVA: 0,
      ImpNeto: 1,
      ImpOpEx: 0,
      ImpTotConc: 0,
      ImpTotal: 1,
      ImpTrib: 0,
      MonCotiz: 1,
      MonId: 'PES',
      PtoVta: 3,
      ...(partial.payload ?? {}),
    },
    response: {
      cae: '86120020280000',
      caeVencimiento: '20260330',
      errors: [],
      events: [],
      observaciones: [],
      observacion: null,
      raw: {
        cae: '86120020280000',
        caeFchVto: '20260330',
        response: {
          FeDetResp: {
            FECAEDetResponse: [{ Resultado: 'A' }],
          },
        },
      },
      resultado: 'A',
      status: 'aprobado',
      suggestions: [],
      ...(partial.response ?? {}),
    },
    voucherKind: partial.voucherKind ?? createVoucherKind({}),
  };
}

function createSampleConfig(): ArcliConfig {
  return {
    cert: {
      produccion: '/Users/demo/.arcli/produccion/certificado.crt',
      testing: '/Users/demo/.arcli/testing/certificado.crt',
    },
    cuit: '20333333334',
    conceptoPorDefecto: 'servicios',
    cotizacionPorDefecto: 1,
    emisor: {},
    entornoPorDefecto: 'testing',
    ivaReceptorPorDefecto: 'consumidor-final',
    key: {
      produccion: '/Users/demo/.arcli/produccion/clave.key',
      testing: '/Users/demo/.arcli/testing/clave.key',
    },
    monedaPorDefecto: 'PES',
    output: {
      emitirPorDefecto: false,
      jsonPorDefecto: false,
      brutoPorDefecto: false,
    },
    puntoVentaPorDefecto: 3,
  };
}

function createSampleUpdateCheckResult(): UpdateCheckResult {
  return {
    currentVersion: '0.1.0',
    latestVersion: '0.2.0',
  };
}

function sceneTitle(title: string, subtitle?: string): string {
  return renderPanel({
    borderColor: STORYBOOK_SHOWCASE_THEME.borderColor,
    borderType: 'debug',
    content: [],
    subtitle,
    subtitleColor: 'debug',
    title,
    width: STORYBOOK_SHOWCASE_THEME.sceneWidth,
  });
}

function showcaseIndex(): string {
  return renderPanel({
    borderColor: STORYBOOK_SHOWCASE_THEME.borderColor,
    borderType: 'debug',
    content: [],
    subtitle: 'Galería visual del CLI',
    subtitleColor: 'debug',
    title: 'Terminal Storybook',
    width: STORYBOOK_SHOWCASE_THEME.indexPanelWidth,
  });
}

function buildColorsScene(): string {
  return [
    sceneTitle('Colores UI', 'Paleta semántica y tono debug'),
    `${badge('OK', 'success')} ${toneText('Paneles base listos', 'success')}`,
    `${badge('INFO', 'info')} ${toneText('Paneles informativos', 'info')}`,
    `${badge('DATA', 'subtle')} ${toneText('JSON, respuesta bruta y eventos', 'subtle')}`,
    `${badge('WARN', 'warning')} ${toneText('Observaciones o sugerencias', 'warning')}`,
    `${badge('ERROR', 'danger')} ${toneText('Errores o bloqueos', 'danger')}`,
    `${badge('DEBUG', 'debug')} ${toneText('Storybook y debug visual', 'debug')}`,
    `${badge('CODE', 'code')} ${codeSpans(toneText('Comandos en un texto, como `arcli config revisar`', 'neutral'))}`,
    sceneTitle('Temas', 'La muestra de cada tema incluido, como en `arcli temas`'),
    THEME_NAMES.map((name) => `${themeSwatch(name)}  ${name}`).join('\n'),
  ].join('\n\n');
}

const BORDER_SAMPLES: ReadonlyArray<
  readonly [
    borderType: UiBorderType,
    title: string,
    description: string,
    color: UiTextColor | undefined,
    footer?: string,
  ]
> = [
  ['ticket', 'Factura', 'Comprobantes: vista previa y resultado', 'success', 'RESULTADO'],
  ['error', 'Error', 'Errores del CLI o de ARCA', 'danger'],
  ['attention', 'Observaciones', 'Observaciones de ARCA y avisos del régimen FCE', 'warning'],
  ['tip', 'Sugerencias', 'Sugerencias para resolver un problema, como `arcli config revisar`', 'warning'],
  ['sheet', 'Configuración', 'Fichas de consulta: configuración y régimen FCE', 'info'],
  ['checklist', 'Revisión', 'Revisión de configuración', 'success', 'VEREDICTO'],
  ['listing', 'Últimos comprobantes', 'Listados en tabla, como los últimos comprobantes', 'info'],
  ['note', 'Aviso', 'Avisos simples, por ejemplo "No se emitió nada"', undefined],
  ['warning', 'Testing', 'Banners del entorno de testing y del certificado por vencer', 'warning'],
  ['info', 'Nueva versión', 'Aviso de nueva versión disponible', 'info'],
  ['data', 'Billing json', 'JSON y respuestas crudas', 'subtle'],
  ['common', 'Contenido', 'Base para paneles sin estilo propio', undefined],
  ['debug', 'Storybook', 'Storybook y debug visual', 'debug'],
];

function buildBordersScene(): string {
  const boxes = BORDER_SAMPLES.map(([borderType, title, description, color, footer]) =>
    renderPanel({
      borderType,
      content: [description],
      footer,
      footerColor: color,
      footerDivider: Boolean(footer),
      title,
      titleColor: color,
      width: 'compact',
    }),
  );
  const command = commandPanel('Esto equivale a:', 'arcli fc -m 1000 --cs --consumidor-final --testing --emitir');

  return [
    sceneTitle('Bordes', 'Un estilo por tipo de panel; ARCLI_ASCII=1 los cambia por ASCII'),
    ...boxes,
    `${colorize('Barra de estado (modo interactivo):', 'muted')}\n${statusBar(
      [{ text: '20-33333333-4' }, { text: 'PV 3' }],
      [
        { color: 'success', text: 'ARCA FUNCIONANDO' },
        { color: 'testing', text: 'TESTING' },
      ],
      { rightSeparator: 'rule' },
    )}`,
    `${colorize('Barra de estado, mientras se consulta ARCA:', 'muted')}\n${statusBar(
      [{ text: '20-33333333-4' }, { text: 'PV 3' }],
      [
        { color: 'muted', text: 'COMPROBANDO ARCA' },
        { color: 'testing', text: 'TESTING' },
      ],
      { rightSeparator: 'rule' },
    )}`,
    `${colorize('Barra de estado, con un aviso:', 'muted')}\n${statusBar(
      [{ text: '20-33333333-4' }, { text: 'PV 3' }],
      [
        { color: 'success', text: 'ARCA FUNCIONANDO' },
        { color: 'production', text: 'PRODUCCIÓN' },
      ],
      { note: { color: 'warning', text: 'La cuota del monotributo vence el 20/01.' }, rightSeparator: 'rule' },
    )}`,
    `${colorize('Sección (arcli ejemplos):', 'muted')}\n${sectionHeading('Factura C')}`,
    `${colorize('Comando para copiar:', 'muted')}\n${command}`,
  ].join('\n\n');
}

function buildIconsScene(): string {
  return [sceneTitle('Íconos', 'Cada símbolo del tema, para qué es y un ejemplo'), ...buildIconSections()].join('\n\n');
}

/** `fromApp`: las pantallas de comprobantes que arma la app CLI, como la revisión de `--revisar`. */
function buildBillingScene(fromApp: readonly string[] = []): string {
  const preview = formatBillingResultAsText(
    createBillingResult({
      dryRun: true,
      response: {
        ...createBillingResult().response,
        raw: null,
        status: 'observado',
        resultado: null,
      },
    }),
  );

  const approved = formatBillingResultAsText(createBillingResult());

  const observed = formatBillingResultAsText(
    createBillingResult({
      response: {
        ...createBillingResult().response,
        observaciones: ['La CUIT receptora no existe en padrón.'],
        observacion: 'La CUIT receptora no existe en padrón.',
        raw: {
          response: {
            FeDetResp: {
              FECAEDetResponse: [{ Resultado: 'A' }],
            },
          },
        },
        status: 'observado',
        suggestions: ['Revisá el CUIT del receptor o usá uno válido de testing.'],
      },
      voucherKind: createVoucherKind({ displayName: 'Factura A', shortcut: 'fa', letter: 'a', arcaType: 1 }),
      payload: {
        ...createBillingResult().payload,
        CbteTipo: 1,
        DocTipo: 80,
        DocNro: 20123456786,
        CondicionIVAReceptorId: 1,
        ImpNeto: 0.83,
        ImpIVA: 0.17,
      },
    }),
  );

  const rejected = formatBillingResultAsText(
    createBillingResult({
      response: {
        ...createBillingResult().response,
        cae: null,
        caeVencimiento: null,
        errors: [{ Code: 502, Msg: 'Error interno de base de datos - Autorizador CAE - Transacción Activa' }],
        raw: {
          response: {
            Errors: {
              Err: [{ Code: 502, Msg: 'Error interno de base de datos - Autorizador CAE - Transacción Activa' }],
            },
          },
        },
        resultado: 'R',
        status: 'rechazado',
        suggestions: [
          'ARCA devolvió un error transitorio. Verificá con `arcli ultimos` que no se haya emitido antes de reintentar.',
        ],
      },
    }),
  );

  const bruto = formatBillingResultAsText(createBillingResult(), { raw: true });

  // Un lote de `--cargar`: el lugar va en el titulo del recuadro, en la vista previa y en la emision.
  const batchItem = formatBillingResultAsText(createBillingResult(), {
    batchPosition: { index: 3, total: 7 },
    previewShown: true,
  });

  return [
    sceneTitle(
      'Comprobantes',
      'Preview, aprobado, observado, rechazado, bruto, uno de un lote y la revisión de un lote',
    ),
    preview,
    approved,
    observed,
    rejected,
    bruto,
    batchItem,
    ...fromApp,
  ].join('\n\n');
}

/** Una fecha fija, para que las escenas no cambien con los dias. */
const SAMPLE_NOW = new Date('2026-03-26T12:00:00-03:00');

function failToRead(path: string): never {
  throw new Error(`La muestra no lee archivos: ${path}`);
}

/** Los certificados de la config de muestra no existen: la escena no depende del disco de quien la mira. */
const SAMPLE_FILES: LocalFiles = {
  exists: () => false,
  readBytes: failToRead,
  readText: failToRead,
};

function buildConfigScene(): string {
  const config = createSampleConfig();
  const doctor = buildConfigDoctorReport(config, SAMPLE_NOW, SAMPLE_FILES, [{ environment: 'testing' }]);

  return [
    sceneTitle('Configuración', 'Vista actual, revisión y paso a producción'),
    formatConfigAsText(config, { pdfFolder: '~/arcli/comprobantes', ticketPath: '/Users/demo/.arcli/tickets' }),
    formatConfigDoctorAsText(doctor),
    // `config establecer cotizacion`: la clave deprecada, en la caja de avisos debajo de la config.
    formatConfigChangeWarnings(undefined, [COTIZACION_DEPRECATION_WARNING]),
    productionBanner({ certificate: 'ok', key: 'ok', sessionInTesting: false }),
    productionBanner({ certificate: 'falta', key: 'falta', sessionInTesting: false }),
    productionBanner({
      certificate: 'ok',
      expiredSummary: 'El certificado de producción venció el 20/11/2026.',
      key: 'ok',
      sessionInTesting: false,
    }),
    productionBanner({ certificate: 'ok', key: 'ok', sessionInTesting: true }),
  ].join('\n\n');
}

/** `arcli datos`, `datos copias` y `datos restaurar` (también en el asistente), y `arcli pendientes`. */
function buildLocalDataScene(): string {
  return [
    sceneTitle('Datos locales', 'Estado, copias, restaurar una copia y comprobantes pendientes'),
    ...buildLocalDataSamples(),
    ...buildPendingSamples(createBillingResult()),
  ].join('\n\n');
}

/** `arcli clientes` y sus subcomandos. */
function buildClientsScene(): string {
  return [
    sceneTitle('Clientes', 'Lista, búsqueda, fichas, agregar y eliminar'),
    ...buildClientSamples(),
    attentionNoticesPanel('Padrón', [SAMPLE_PADRON_WARNING]),
    attentionNoticesPanel('Datos locales', [sampleUnreadableClients()]),
    formatAppError(sampleClientNotFound()),
    sectionHeading('Después de emitir: guardar el receptor como cliente'),
    noticePanel(sampleEmittedClientSaves().saved, 'success'),
    attentionNoticesPanel(
      'Datos locales',
      sampleEmittedClientSaves().failed.map((text) => ({ text })),
    ),
    noticePanel(clientOfferOffNotice(uiSymbol('arrow')), 'muted'),
  ].join('\n\n');
}

function createSampleVoucher(partial: Partial<IssuedVoucher> = {}): IssuedVoucher {
  return {
    cae: '76123456789012',
    caeExpiration: '20260405',
    date: '20260326',
    documentNumber: 20333333334,
    documentTypeCode: 80,
    ivaAmount: 0,
    netAmount: 1500.5,
    number: 1234,
    result: 'A',
    total: 1500.5,
    ...partial,
  };
}

/** `arcli monotributo` con la tabla incluida, consultada en ARCA, con la E marcada y un aviso. */
function createSampleMonotributoReport(partial: Partial<MonotributoReport> = {}): MonotributoReport {
  return {
    consultedOn: '20261118',
    notices: [],
    ownCategory: 'E',
    source: 'arca',
    table: BUNDLED_MONOTRIBUTO_TABLE,
    version: '2.6.0',
    ...partial,
  };
}

function createSampleVoucherCheck(
  result: 'A' | 'R',
  observations: VoucherCheckAnswer['observations'],
  currency: string | null = null,
): VoucherCheckReport {
  return {
    answer: { errors: [], events: [], observations, processedAt: '20261117120000', result },
    environment: 'testing',
    request: {
      authorizationCode: '76463926585341',
      currency,
      date: '20261110',
      issuerCuit: '30709965812',
      mode: 'CAE',
      number: 1234,
      pointOfSale: 3,
      receiver: { documentNumber: '20333333334', documentType: 80 },
      shortcut: 'fa',
      total: 12100,
      voucherType: 1,
    },
  };
}

function buildQueriesScene(): string {
  const voucherKind = createVoucherKind({});
  const monotributo = createSampleMonotributoReport();

  return [
    sceneTitle(
      'Consultas',
      'Padrón, FCE, constatación, estado, listados, parámetros, cotización, monotributo, libro IVA, config y PDF',
    ),
    formatPadronAsText({
      environment: 'testing',
      taxpayer: {
        activities: [
          { description: 'Servicios de consultores en informática', id: 620200 },
          { description: 'Servicios de diseño', id: 741000 },
        ],
        address: 'Av. Siempreviva 742, CABA',
        cuit: 20333333334,
        ivaCondition: 'responsable-monotributo',
        keyStatus: 'ACTIVO',
        monotributoCategory: 'D LOCACIONES DE SERVICIO',
        monotributoCategoryLetter: 'D',
        monotributoCategorySince: '202602',
        name: 'Empresa de Ejemplo SRL',
        notices: ['El domicilio fiscal no está confirmado.'],
        personType: 'juridica',
        taxes: [{ active: true, description: 'Monotributo', id: 20 }],
      },
    }),
    formatStatusAsText({
      environment: 'testing',
      exportServers: { app: 'OK', auth: 'OK', db: 'OK' },
      latencyMs: 180,
      pointOfSale: { kind: 'sin-datos' },
      pointOfSaleNumber: 3,
      ready: true,
      servers: { app: 'OK', auth: 'OK', db: 'OK' },
    }),
    formatStatusAsText({
      environment: 'produccion',
      exportServers: { app: 'OK', auth: 'OK', db: 'OK' },
      latencyMs: 240,
      pointOfSale: { kind: 'bloqueado', point: { blocked: true, emissionType: 'CAE', number: 3 } },
      pointOfSaleNumber: 3,
      ready: false,
      servers: { app: 'OK', auth: 'OK', db: 'OK' },
    }),
    formatVoucherListAsText({
      environment: 'testing',
      pointOfSale: 3,
      voucherKind,
      vouchers: [
        createSampleVoucher(),
        createSampleVoucher({ documentNumber: 12345678, documentTypeCode: 96, number: 1233 }),
      ],
    }),
    // `ultimos` que trajo de ARCA lo que no estaba guardado (LIBRO-1): la leyenda con cuántos se guardaron. Con pesos,
    // dólares, consumidor final y uno que no se pudo leer, en su lugar con su CAE.
    formatVoucherListAsText(
      {
        environment: 'produccion',
        pointOfSale: 3,
        voucherKind,
        vouchers: [
          createSampleVoucher({ number: 1240, total: 242000 }),
          createSampleVoucher({ documentNumber: 0, documentTypeCode: 99, number: 1239, total: 18750.5 }),
          { cae: '76123456789010', number: 1238, unreadable: true },
          createSampleVoucher({ currency: 'DOL', number: 1237, total: 1500 }),
          createSampleVoucher({ documentNumber: 12345678, documentTypeCode: 96, number: 1236, total: 9800 }),
        ],
      },
      { legend: originsLegend(3) },
    ),
    formatVoucherListAsText({ environment: 'testing', pointOfSale: 3, voucherKind, vouchers: [] }),
    formatVoucherDetailAsText({ environment: 'testing', pointOfSale: 3, voucher: createSampleVoucher(), voucherKind }),
    // `consultar` contestado con lo guardado en esta computadora: el pie debajo del ticket.
    formatVoucherDetailAsText(
      { environment: 'produccion', pointOfSale: 3, voucher: createSampleVoucher(), voucherKind },
      { legend: savedLegend({ kind: 'local', savedAt: SAMPLE_SAVED_AT }) },
    ),
    // `consultar` de una NC FCE en dólares: asociado, período de servicio, vencimiento, misma moneda y anulación.
    formatVoucherDetailAsText({
      environment: 'testing',
      pointOfSale: 3,
      voucher: createSampleVoucher({
        associatedVouchers: [{ arcaType: 201, cuit: '20333333334', date: '20260310', number: 12, pointOfSale: 3 }],
        concept: 2,
        currency: 'DOL',
        exchangeRate: 1452.5,
        ivaAliquots: [{ amount: 210, base: 1000, id: 5 }],
        ivaAmount: 210,
        netAmount: 1000,
        observations: ['El crédito fiscal discriminado será de uso exclusivo del receptor.'],
        optionals: [{ id: '22', value: 'N' }],
        paymentDueDate: '20260405',
        receiverIvaConditionCode: 1,
        sameCurrency: true,
        serviceFrom: '20260301',
        serviceTo: '20260331',
        total: 1210,
      }),
      voucherKind: createVoucherKind({
        arcaType: 203,
        displayName: 'Nota de crédito electrónica A',
        family: 'nota-credito',
        isElectronicCredit: true,
        letter: 'a',
        shortcut: 'ncea',
      }),
    }),
    formatFceObligationAsText({
      cuit: 20333333334,
      environment: 'testing',
      issueDate: '20261116',
      obligation: { minimumAmount: 3_958_316, obligated: true },
    }),
    // `constatar`: constatado (con `--qr`, que trae la moneda), no constatado con el motivo y sin él.
    formatVoucherCheckAsText(createSampleVoucherCheck('A', [], 'PES')),
    formatVoucherCheckAsText(
      createSampleVoucherCheck('R', [
        { code: 100, message: 'El CAE informado no existe registrado y autorizado en las bases del organismo.' },
      ]),
    ),
    formatVoucherCheckAsText(createSampleVoucherCheck('R', [])),
    formatParameterTablesAsText(),
    formatParameterEntriesAsText(
      'iva-receptor',
      [
        { description: 'IVA Responsable Inscripto', detail: 'A/M/C', id: '1' },
        { description: 'IVA Sujeto Exento', detail: 'B/C', id: '4' },
        { description: 'Consumidor Final', detail: 'B/C', id: '5' },
        { description: 'Responsable Monotributo', detail: 'A/M/C', id: '6' },
      ],
      'testing',
    ),
    formatQuotationAsText({ currency: '060', date: '20261116', rate: 1520.75 }, 'testing', { currencyName: 'Euro' }),
    formatMonotributoSummaryAsText(monotributo, { hints: true }),
    formatMonotributoNotices([
      'No se pudo consultar la tabla en ARCA (sin conexión). Se muestra la incluida en ARCLI 2.6.0, vigente desde el 01/08/2026.',
    ]) ?? '',
    // Una terminal de 40 columnas: cada categoria en dos lineas.
    formatMonotributoSummaryAsText(
      createSampleMonotributoReport({ consultedOn: null, ownCategory: 'K', source: 'incluida' }),
      { hints: true, width: 34 },
    ),
    formatMonotributoCategoryAsText(monotributo, 'E'),
    formatMonotributoFullAsText(monotributo),
    formatVatBookReplacementAsText('/ruta/a/libro-iva-20333333334-202611', '2026-11'),
    formatPdfStatusAsText({ oldPlugin: { path: '/ruta/a/plugins/pdf' }, version: '0.1.0' }),
    formatPdfStatusAsText({ oldPlugin: { bytes: 380_000_000, path: '/ruta/a/plugins/pdf' }, version: '0.1.0' }),
  ].join('\n\n');
}

function buildCertificatesScene(): string {
  return [
    sceneTitle('Certificados', 'Estado por entorno, pedido nuevo, reemplazar y certificado importado'),
    formatCertificateStatusAsText(
      [
        {
          alias: 'arcli',
          certificatePath: '/ruta/a/testing.crt',
          environment: 'testing',
          expiresAt: new Date('2026-04-05T12:00:00-03:00'),
          keyPath: '/ruta/a/testing.key',
          unreadable: false,
        },
        { environment: 'produccion', pendingRequestPath: '/ruta/a/produccion.csr', unreadable: false },
      ],
      SAMPLE_NOW,
    ),
    formatGeneratedRequestAsText({
      alias: 'arcli',
      csrPem: '-----BEGIN CERTIFICATE REQUEST-----',
      cuit: '20333333334',
      environment: 'testing',
      hasActiveCertificate: true,
      keyPath: '/ruta/a/testing.key',
      requestPath: '/ruta/a/testing.csr',
    }),
    formatCertificateReplacementAsText('Ya hay un certificado de testing configurado: /ruta/a/testing.crt.'),
    formatImportedCertificateAsText({
      alias: 'arcli',
      certificatePath: '/ruta/a/testing.crt',
      cuit: '20333333334',
      environment: 'testing',
      expiresAt: new Date('2028-03-26T12:00:00-03:00'),
      keyPath: '/ruta/a/testing.key',
      replaced: true,
    }),
  ].join('\n\n');
}

function buildExportScene(): string {
  return [
    sceneTitle('Exportación', 'Factura E y sus notas: vista previa, aprobada, rechazada, lista, vacía y detalle'),
    ...buildExportSamples(savedLegend({ kind: 'local', savedAt: SAMPLE_SAVED_AT })),
  ].join('\n\n');
}

function buildErrorScene(): string {
  return [
    sceneTitle('Errores', 'Configuración, entrada y error inesperado'),
    formatAppError(
      new ConfigurationError('Falta la ruta de la clave privada para testing.', {
        path: '/Users/demo/.arcli/testing/clave.key',
      }),
    ),
    formatAppError(new InputValidationError('Falta el concepto.')),
    formatAppError(new Error('Fallo inesperado de red.')),
  ].join('\n\n');
}

function buildJsonScene(): string {
  const billingJson = highlightJsonValues(renderJson(serializeBillingResult(createBillingResult(), { raw: true })));
  const configJson = highlightJsonValues(
    renderJson(
      serializeConfig(createSampleConfig(), {
        pdfFolder: '~/arcli/comprobantes',
        ticketPath: '/Users/demo/.arcli/tickets',
      }),
    ),
  );
  const doctorJson = highlightJsonValues(
    renderJson(
      serializeConfigDoctor(
        buildConfigDoctorReport(createSampleConfig(), SAMPLE_NOW, SAMPLE_FILES, [{ environment: 'testing' }]),
      ),
    ),
  );

  return [
    sceneTitle('Json', 'Contratos estructurados para automatización y respuesta bruta'),
    dataPanel('Billing json', billingJson),
    dataPanel('Config json', configJson),
    dataPanel('Doctor json', doctorJson),
  ].join('\n\n');
}

/** Un comprobante emitido y lo que pasó al guardarlo en esta computadora (LIBRO-1). */
function localSave(number: number, report: LocalSaveSubject['report'], environment = 'testing' as const) {
  return { cae: `751234567890${number}`, environment, number, pointOfSale: 3, report, shortcut: 'fc' } as const;
}

/** El panel "Datos locales" de cada caso: una falla, un lote, la base repuesta, la copia fallida y un aviso de producción. */
function localSavePanels(): string[] {
  const cases: ReadonlyArray<readonly LocalSaveSubject[]> = [
    [localSave(42, { kind: 'failed', reason: 'locked' })],
    [
      localSave(42, { kind: 'failed', reason: 'locked' }),
      localSave(43, { kind: 'skipped', reason: 'locked' }),
      localSave(44, { kind: 'skipped', reason: 'locked' }),
    ],
    [
      localSave(42, {
        kind: 'saved',
        recovered: {
          // Con la hora como en los nombres reales: HHMMSS.
          restoredFrom: 'datos/20111111112/testing/copias/comprobantes-2026-11-17-093000.db',
          setAside: 'datos/20111111112/testing/comprobantes.rota-2026-11-18-150000.db',
        },
      }),
    ],
    [localSave(42, { backupFailed: { reason: 'disk-full' }, kind: 'saved' })],
    [{ ...localSave(42, { kind: 'replaced', previousCae: '75999999999999' }), environment: 'produccion' }],
  ];

  return cases.map((subjects) => attentionNoticesPanel('Datos locales', describeLocalSaves(subjects)));
}

/**
 * Los avisos de la vista previa de una nota sobre un asociado guardado (LIBRO-1 PR 3b, decisión 11): no coincide con
 * ARCA y ARCA no respondió al verificarlo.
 */
function associatedVerificationNotices(): string[] {
  const reference = { arcaType: 6, number: 21, pointOfSale: 3 };

  return [
    ...describeAssociatedVerification({ ...reference, fields: ['date'], kind: 'replaced' }),
    ...describeAssociatedVerification({ ...reference, kind: 'unverified', reason: 'socket hang up' }),
  ].map((text) => noticePanel(text, 'warning'));
}

function buildComponentsScene(): string {
  const notice = testingBanner();
  const certificateNotice = certificateBanner({
    expired: false,
    guideUrl: CERTIFICATE_GUIDE_URL,
    summary: 'El certificado de producción vence el 20/11/2026 (en 10 días).',
  });
  const expiredCertificateNotice = certificateBanner({
    expired: true,
    guideUrl: CERTIFICATE_GUIDE_URL,
    summary: 'El certificado de producción venció el 20/11/2026.',
  });
  const updateNotice = renderUpdateNoticePanel(createSampleUpdateCheckResult());
  const updateDetails = renderUpdateDetails(createSampleUpdateCheckResult(), [
    {
      changes: [
        { kind: 'agregado', nested: false, text: 'Acceso directo en el escritorio.', topic: 'Modo interactivo' },
        { kind: 'cambiado', nested: false, text: 'Opciones entre backticks en los mensajes.' },
        { kind: 'corregido', nested: false, text: '"Volver" es un botón común en la selección múltiple.' },
        { kind: 'deprecado', nested: false, text: 'la clave de la cotización queda deprecada.', topic: 'Config' },
      ],
      date: '2026-11-07',
      name: 'Monotributo y recibos',
      summary: 'El monotributo en la terminal, Recibo A y B y fechas relativas.',
      version: '0.2.0',
    },
  ]);
  const sheetRows: Array<readonly [string, string | number]> = [
    ['CUIT', '20-33333333-4'],
    ['Punto de venta', 3],
    ['Entorno', 'testing'],
  ];
  const ticketRows: Array<readonly [string, string | number]> = [
    ['CAE', '86120020280000'],
    ['Importe total', '$ 1'],
  ];

  // El editor de ítems de la E (NAV-10): uno para modificar, uno para borrar y el cursor en el primero.
  const rowActions = renderRowActionsList({
    active: 0,
    addLabel: withIcon('add', 'Agregar ítem'),
    backLabel: withIcon('back', 'Volver'),
    highlight: (text) => colorize(text, 'highlight'),
    pageSize: 12,
    rows: [
      { detail: '1.000 litros x 1,50 USD', mark: 'edit', title: 'Jugo de naranja concentrado', total: '1.500 USD' },
      { detail: '1 unidades x 500 USD', mark: 'remove', title: 'Flete', total: '500 USD' },
      { detail: '1 unidades x 100 USD', title: 'Seguro', total: '100 USD' },
    ],
    width: 84,
  });
  // El titulo y la ayuda de teclas los pone el prompt: con marcas, Enter aplica (sin marcas, sigue).
  const rowActionsHelp = [
    [uiSymbol('keysMove'), 'mover'],
    ['espacio', 'modificar'],
    [uiSymbol('keyBackspace'), 'borrar'],
    [uiSymbol('keyEnter'), 'aplicar'],
  ]
    .map(([key, action]) => `${key} ${colorize(action ?? '', 'muted')}`)
    .join(colorize(keysHelpSeparator(), 'muted'));
  const rowActionsDemo = [
    'Ítems de la factura de exportación E (3): modificá o eliminá ítems, o presioná Enter para continuar',
    ' ',
    ...rowActions,
    ' ',
    rowActionsHelp,
  ].join('\n');

  return [
    sceneTitle('Componentes', 'Banners, avisos, un panel de cada rol, listas, el paginador y lo que queda afuera'),
    notice,
    certificateNotice,
    expiredCertificateNotice,
    updateNotice,
    updateDetails,
    sheetPanel(
      'Demo ficha',
      renderKeyValueRows(sheetRows, { labelWidth: resolveKeyValueLabelWidth('standard', sheetRows) }),
      { footer: toneText('TODO LISTO', 'success'), tone: 'success' },
    ),
    ticketPanel(
      'Demo comprobante',
      renderKeyValueRows(ticketRows, { labelWidth: resolveKeyValueLabelWidth('ticket', ticketRows), panel: 'ticket' }),
      { footer: toneText('APROBADO', 'success'), tone: 'success' },
    ),
    attentionPanel('Demo confirmación', 'Se elimina la cuenta galicia de la configuración. Lo emitido no cambia.'),
    attentionNoticesPanel('Demo avisos', [
      'La cotización sale de ARCA.',
      { items: ['`--cbu`', '`--alias`'], text: 'Estos flags no aplican a la Factura C y se ignoran:' },
    ]),
    ...localSavePanels(),
    ...associatedVerificationNotices(),
    tipPanel('Demo sugerencias', `${uiSymbol('bullet')} Revisá \`--fecha\`.`),
    errorListPanel('Demo errores', '1. 10016: la fecha no corresponde.'),
    dataPanel(
      'Demo datos',
      renderObject({ cae: '86120020280000', payload: { CbteTipo: 11, ImpTotal: 1, PtoVta: 3 }, resultado: 'A' }),
    ),
    dataPanel('Demo lista con acciones por fila', rowActionsDemo),
    dataPanel('Demo filas de un selector de comprobantes', voucherRowsDemo()),
    dataPanel('Demo punto de venta de la lista de ARCA', salesPointListsDemo()),
    dataPanel('Demo paginador', pagerDemo()),
    dataPanel('Demo lo que queda afuera', moreHintDemo()),
  ].join('\n\n');
}

/**
 * Las filas de un selector de comprobantes (`alignVoucherPickerRows`, con `alignCells`): alineadas por el ancho visible,
 * con un nombre largo, a 84 columnas (el nombre se recorta con `…`) y a 38 (sin CAE ni fecha).
 */
function voucherRowsDemo(): string {
  const columns = [
    ['00004-00000008', 'José Núñez e Hijos', '1.500,50 USD'],
    ['00004-00000007', 'Compañía Internacional de Exportaciones del Atlántico Sur', '980 EUR'],
    ['00004-00000006', 'ACME LLC', '$ 2.178.000'],
  ].map(([number = '', receiver = '', total = ''], index) => ({
    cae: `CAE 7646392658530${index}`,
    date: '26/03/2026',
    number,
    receiver,
    total,
  }));
  const rows = (width: number) =>
    alignVoucherPickerRows(columns, ` ${uiSymbol('separator')} `, width).map((row, index) =>
      pointerRow(row, index === 0, (text) => colorize(text, 'highlight')),
    );

  return [...rows(84), '', ...rows(38)].join('\n');
}

/**
 * Lo que avisa que hay más de un lado (`moreHint`), en las cuatro direcciones, y una lista que se desplaza
 * (`scrollWindow`) con sus avisos arriba y abajo (`scrollHint`).
 */
function moreHintDemo(): string {
  const hints = [
    moreHint('above', { hidden: 3, text: 'más' }),
    moreHint('below', { hidden: 12, text: 'más' }),
    moreHint('left', { hidden: 12 }),
    moreHint('right', { hidden: 25 }),
    moreHint('right', { text: 'cuota mensual' }),
  ].map((hint) => colorize(hint, 'muted'));
  const options = Array.from({ length: 20 }, (_, index) => `Opción ${index + 1}`);
  const active = 7;
  const page = scrollWindow(options.length, active, 5);

  return [
    hints.join('   '),
    '',
    scrollHint('above', page.start),
    ...options
      .slice(page.start, page.end)
      .map((label, index) => pointerRow(label, page.start + index === active, (text) => colorize(text, 'highlight'))),
    scrollHint('below', options.length - page.end),
  ].join('\n');
}

/**
 * El paginador (`pager`), como en la vista del lote: una marca por elemento y, si hace falta, un texto arriba, centrados. Uno corto, el
 * resultado con un ícono por estado y uno largo, con cuántos quedan afuera a cada costado.
 */
function pagerDemo(): string {
  const width = 80;
  const kept = (count: number, current: number, skipped: readonly number[] = []) =>
    Array.from({ length: count }, (_, index) => {
      const isSkipped = skipped.includes(index);

      if (index === current) {
        return colorize(uiSymbol(isSkipped ? 'batchCurrentSkipped' : 'batchCurrent'), 'info');
      }

      return isSkipped ? colorize(uiSymbol('batchSkipped'), 'muted') : uiSymbol('batchKept');
    });
  const outcomes: readonly BatchOutcome[] = ['ok', 'problem', 'warning', 'ok', 'problem', 'pending'];
  const result = outcomes.map((outcome, index) => batchOutcomeMark(outcome, { current: index === 1, dot: true }));

  return [
    pager({ current: 2, marks: kept(7, 2, [5]), caption: '6 se emiten', width }),
    pager({ current: 1, marks: result, width }),
    pager({ current: 40, marks: kept(120, 40), caption: '120 se emiten', width }),
  ]
    .map((lines) => lines.join('\n'))
    .join('\n\n');
}

/** Los puntos de venta de ejemplo de la lista del asistente (TUI-38): WSFE con uno bloqueado y uno de baja, y WSFEX. */
const SAMPLE_WSFE_POINTS = [
  { blocked: false, emissionType: 'CAE - RECE', number: 2 },
  { blocked: false, emissionType: 'CAE - RECE', number: 3 },
  { blocked: true, emissionType: 'CAE - RECE', number: 5 },
  { blocked: false, closedOn: '20250301', emissionType: 'CAE - RECE', number: 6 },
];
const SAMPLE_WSFEX_POINTS = [
  // WSFEX no trae el tipo de emision.
  { blocked: false, number: 3 },
  { blocked: false, number: 4 },
];

/** Una lista de puntos de venta como la dibuja el asistente: la pregunta, las filas con el cursor en la primera y "Volver". */
function salesPointListDemo(message: string, options: readonly SalesPointOption[]): string {
  // Las mismas filas que el asistente (`salesPointRows`).
  const labels = formatSalesPointRows(options, 84);

  return [
    `${colorize('?', 'highlight')} ${message}`,
    ...labels.map((label, index) => pointerRow(label, index === 0, (text) => colorize(text, 'highlight'))),
    pointerRow(withIcon('back', 'Volver'), false),
  ].join('\n');
}

/** Punto de venta de la lista de ARCA en el asistente (TUI-38): al emitir, al buscar una factura y en la config. */
function salesPointListsDemo(): string {
  return [
    salesPointListDemo('Punto de venta:', salesPointOptions(SAMPLE_WSFE_POINTS, { include: 'enabled' })),
    salesPointListDemo('Punto de venta:', salesPointOptions(SAMPLE_WSFE_POINTS, { configured: 3, include: 'all' })),
    salesPointListDemo(
      'Punto de venta:',
      configSalesPointOptions({ wsfe: SAMPLE_WSFE_POINTS, wsfex: SAMPLE_WSFEX_POINTS }, 3),
    ),
    formatSalesPointsFailed(),
    formatSalesPointsFailed(true),
  ].join('\n\n');
}

/** Pantallas que arma la app CLI (el núcleo no la conoce): se suman a su escena. */
export interface StorybookAppScenes {
  readonly comprobantes?: readonly string[];
}

/** El orden de las escenas en la salida completa y en la vista de a una de `arcli storybook`. */
export const STORYBOOK_SCENE_ORDER: readonly StorybookScene[] = [
  'colores',
  'iconos',
  'bordes',
  'componentes',
  'configuracion',
  'datos',
  'clientes',
  'comprobantes',
  'exportacion',
  'consultas',
  'certificados',
  'json',
  'errores',
];

/** El storybook completo o una escena; `version`, la de arcli, va debajo del logo como en la ayuda. */
export function renderStorybookShowcase(
  scene?: StorybookScene,
  version?: string,
  fromApp: StorybookAppScenes = {},
): string {
  const logo = renderLogo(version);

  // Cada escena se arma solo si se pide: una sola no arma las demás.
  const scenes: Record<StorybookScene, () => string> = {
    bordes: buildBordersScene,
    certificados: buildCertificatesScene,
    clientes: buildClientsScene,
    colores: buildColorsScene,
    componentes: buildComponentsScene,
    comprobantes: () => buildBillingScene(fromApp.comprobantes),
    configuracion: buildConfigScene,
    consultas: buildQueriesScene,
    datos: buildLocalDataScene,
    errores: buildErrorScene,
    exportacion: buildExportScene,
    iconos: buildIconsScene,
    json: buildJsonScene,
  };

  if (!scene) {
    return [showcaseIndex(), logo, ...STORYBOOK_SCENE_ORDER.map((name) => scenes[name]())].join('\n\n');
  }

  return scenes[scene]();
}
