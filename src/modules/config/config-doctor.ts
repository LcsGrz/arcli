import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { errorText } from '../../lib/files/file-error';
import type { LocalFiles } from '../../lib/files/local-files';
import { readCertificateExpiry } from '../../lib/security/certificate';
import { readPemFile } from '../../lib/security/pem';
import { ownerOnlyPermissionWarning, privateKeyPermissionWarning } from '../../lib/security/private-key-permissions';
import { listMissingIssuerKeys } from '../pdf/pdf-issuer';

import { describeBankAccounts, listBankAccounts } from './bank-accounts';
import { formatDaysUntilExpiry, isCertificateExpiryWarning } from './certificate-expiry';
import {
  type ArcliConfig,
  type ArcliEnvironment,
  arcliEnvironmentSchema,
  formatEnvironmentLabel,
  MISSING_CUIT_MESSAGE,
} from './config.schemas';

/** Como se agrupan los chequeos en el texto de `config revisar`, en este orden; el JSON no las lleva. */
export const CONFIG_DOCTOR_SECTIONS = [
  ['cuenta', 'Cuenta'],
  ['facturacion', 'Al facturar'],
  ['certificados', 'Certificados'],
  ['salida', 'Salida'],
  ['pdf', 'PDF'],
  ['validaciones', 'Validaciones'],
] as const;

type ConfigDoctorSection = (typeof CONFIG_DOCTOR_SECTIONS)[number][0];

export interface ConfigDoctorReport {
  readonly checks: ReadonlyArray<{
    readonly category: 'error' | 'ok' | 'warning';
    /** Se lee solo, sin la etiqueta: el texto lo muestra como un item de su seccion. */
    readonly detail: string;
    readonly label: string;
    /** Etiqueta del chequeo que este repite: el texto muestra uno solo, con la categoria y el detalle de este. */
    readonly repeats?: string;
    readonly section: ConfigDoctorSection;
    /** El dato del chequeo dentro de `detail` (un valor, una fecha, el entorno): el texto lo resalta. */
    readonly value?: string;
  }>;
  readonly ok: boolean;
}

/** Lo que `config revisar` necesita del plugin de PDF: lo mismo que muestra `arcli pdf estado`. */
export interface ConfigDoctorPdfPlugin {
  readonly browser?: string;
  /** Version instalada, aunque no sea la que espera arcli; sin definir, no esta instalado. */
  readonly installedVersion?: string;
  /** Funciona, pero se instalo con otra version de arcli: sin las versiones o el navegador que fija esta. */
  readonly staleInstall?: boolean;
  readonly version: string;
}

/** Lo que valida `checkArcaProfile` para un entorno: CUIT, y que existan el certificado y la clave. */
export interface ConfigDoctorRuntimeCheck {
  readonly environment: ArcliEnvironment;
  /** Sin error, el entorno esta listo. */
  readonly error?: string;
}

function buildCertificateExpiryCheck(
  label: string,
  name: string,
  certPath: string | undefined,
  files: LocalFiles,
  now: Date,
  renewal: string,
): ConfigDoctorReport['checks'][number] | null {
  if (!certPath) {
    return null;
  }

  try {
    const pemContent = readPemFile(files, certPath, 'certificado');
    const expiry = readCertificateExpiry(pemContent, now);
    const formattedDate = formatArgentineDate(expiry.expiresAt);

    if (expiry.isExpired) {
      return {
        category: 'error',
        detail: `El ${name} venció el ${formattedDate}.`,
        label,
        section: 'certificados',
        value: formattedDate,
      };
    }

    if (isCertificateExpiryWarning(expiry)) {
      return {
        category: 'warning',
        detail: `El ${name} vence ${formatDaysUntilExpiry(expiry.daysRemaining)} (${formattedDate}). ${renewal}`,
        label,
        section: 'certificados',
        value: formattedDate,
      };
    }

    return {
      category: 'ok',
      detail: `El ${name} vence el ${formattedDate}.`,
      label,
      section: 'certificados',
      value: formattedDate,
    };
  } catch (error) {
    return {
      category: 'warning',
      detail: `No se pudo verificar el vencimiento del ${name}: ${errorText(error)}`,
      label,
      section: 'certificados',
    };
  }
}

/**
 * Un aviso por cada clave privada configurada que pueden leer otros usuarios; una ruta repetida (la misma clave en
 * testing y producción) se avisa una vez. Con los permisos bien no suma chequeos: el JSON queda como estaba.
 */
function buildPrivateKeyPermissionChecks(
  config: ArcliConfig,
  files: LocalFiles,
): Array<ConfigDoctorReport['checks'][number]> {
  const keys = [
    ['Permisos clave testing', config.key.testing],
    ['Permisos clave producción', config.key.produccion],
    ['Permisos clave exportación testing', config.exportacion?.key.testing],
    ['Permisos clave exportación producción', config.exportacion?.key.produccion],
  ] as const;
  const seen = new Set<string>();
  const checks: Array<ConfigDoctorReport['checks'][number]> = [];

  for (const [label, keyPath] of keys) {
    if (!keyPath || seen.has(keyPath)) {
      continue;
    }

    seen.add(keyPath);

    const warning = privateKeyPermissionWarning(files, keyPath);

    if (warning) {
      checks.push({ category: 'warning', detail: warning, label, section: 'certificados' });
    }
  }

  return checks;
}

function buildPdfPluginCheck(plugin: ConfigDoctorPdfPlugin): ConfigDoctorReport['checks'][number] {
  const label = 'Plugin de PDF';
  const warning = (detail: string) => ({ category: 'warning' as const, detail, label, section: 'pdf' as const });

  if (!plugin.installedVersion) {
    return warning('No está instalado: los PDFs no se pueden generar. Instalalo con `arcli pdf instalar` (~160 MB).');
  }

  if (plugin.installedVersion !== plugin.version) {
    return warning(
      `Está instalada la versión ${plugin.installedVersion} y ARCLI usa la ${plugin.version}. Actualizalo con \`arcli pdf instalar\`.`,
    );
  }

  if (!plugin.browser) {
    return warning(
      'No se encontró un navegador para generar los PDFs. `arcli pdf instalar` descarga uno, o indicá el tuyo con `arcli config establecer pdfNavegador <ruta>`.',
    );
  }

  return {
    category: 'ok',
    // Es un consejo, no un aviso: el plugin anda, y un `warning` dejaria `ok` en false.
    detail: `Instalado (versión ${plugin.version}), con el navegador ${plugin.browser}.${
      plugin.staleInstall ? ' Lo instalaste con otra versión de ARCLI: te conviene correr `arcli pdf instalar`.' : ''
    }`,
    label,
    section: 'pdf',
    value: plugin.version,
  };
}

/** `files` lee los certificados configurados, para el vencimiento. */
/**
 * `configPath` es el config.json: con él, avisa si otros usuarios pueden leerlo (guarda CUIT y cuentas bancarias).
 * ARCLI lo deja en 0600 cada vez que lo guarda; el aviso es para uno viejo que todavía no se volvió a guardar.
 */
export function buildConfigDoctorReport(
  config: ArcliConfig,
  now: Date,
  files: LocalFiles,
  runtimeChecks: readonly ConfigDoctorRuntimeCheck[] = [],
  pdfPlugin?: ConfigDoctorPdfPlugin,
  configPath?: string,
): ConfigDoctorReport {
  const checks: Array<ConfigDoctorReport['checks'][number]> = [];
  const configFileWarning = configPath ? ownerOnlyPermissionWarning(files, configPath, 'la configuración') : undefined;

  if (configFileWarning) {
    checks.push({ category: 'warning', detail: configFileWarning, label: 'Permisos config', section: 'cuenta' });
  }

  const conditionalChecks: ReadonlyArray<{
    readonly label: string;
    readonly ok: unknown;
    readonly okDetail: string;
    readonly section: ConfigDoctorSection;
    readonly value?: string;
    readonly warningDetail: string;
  }> = [
    {
      label: 'CUIT',
      section: 'cuenta',
      ok: config.cuit,
      okDetail: 'CUIT listo para emitir comprobantes.',
      warningDetail: 'Configurá tu CUIT con `arcli config establecer cuit <valor>`.',
    },
    {
      label: 'Punto de venta',
      section: 'cuenta',
      ok: config.puntoVentaPorDefecto,
      okDetail: `Punto de venta por defecto: ${config.puntoVentaPorDefecto}.`,
      value: String(config.puntoVentaPorDefecto),
      warningDetail: 'Configurá un punto de venta por defecto con `arcli config establecer puntoVenta <valor>`.',
    },
    {
      label: 'Concepto',
      section: 'facturacion',
      ok: config.conceptoPorDefecto,
      okDetail: `Concepto por defecto: ${config.conceptoPorDefecto}.`,
      value: config.conceptoPorDefecto,
      warningDetail: 'Podés fijar un concepto por defecto con `arcli config establecer concepto servicios`.',
    },
    {
      label: 'IVA receptor',
      section: 'facturacion',
      ok: config.ivaReceptorPorDefecto,
      okDetail: `IVA receptor por defecto: ${config.ivaReceptorPorDefecto}.`,
      value: config.ivaReceptorPorDefecto,
      warningDetail:
        'Podés fijar un IVA receptor por defecto con `arcli config establecer ivaReceptor consumidor-final`.',
    },
    {
      label: 'Credenciales testing',
      section: 'certificados',
      ok: config.cert.testing && config.key.testing,
      okDetail: 'Certificado y clave de testing configurados.',
      value: 'testing',
      warningDetail:
        'Faltan el certificado y la clave de testing: sacalos con `arcli certificado generar --testing`, o configurá `cert.testing` y `key.testing`.',
    },
    {
      label: 'Credenciales producción',
      section: 'certificados',
      ok: config.cert.produccion && config.key.produccion,
      okDetail: 'Certificado y clave de producción configurados.',
      value: 'producción',
      warningDetail:
        'Todavía no hay certificado de producción: sacalo con `arcli certificado generar --produccion`, o configurá `cert.produccion` y `key.produccion`.',
    },
  ];

  for (const check of conditionalChecks) {
    checks.push(
      check.ok
        ? { category: 'ok', detail: check.okDetail, label: check.label, section: check.section, value: check.value }
        : { category: 'warning', detail: check.warningDetail, label: check.label, section: check.section },
    );
  }

  // Sin cuentas no se avisa: la FCE es opcional. Con cuentas y sin predeterminada (P5), una FCE sin CBU no sale.
  const bankAccounts = listBankAccounts(config);

  if (bankAccounts.accounts.length > 0 && !bankAccounts.predeterminada) {
    checks.push({
      category: 'warning',
      detail: `Hay cuentas bancarias guardadas pero ninguna es la predeterminada, y una FCE sin \`--cbu\` ni \`--cuenta\` no tiene CBU. Elegila con \`arcli config establecer cuenta <nombre>\`: ${describeBankAccounts(bankAccounts.accounts)}.`,
      label: 'Cuenta bancaria',
      section: 'facturacion',
    });
  }

  for (const [label, name, certPath, exportKey] of [
    ['Vencimiento cert. testing', 'certificado de testing', config.cert.testing],
    ['Vencimiento cert. producción', 'certificado de producción', config.cert.produccion],
    [
      'Vencimiento cert. exportación testing',
      'certificado de exportación de testing',
      config.exportacion?.cert.testing,
      'exportacion.cert.testing',
    ],
    [
      'Vencimiento cert. exportación producción',
      'certificado de exportación de producción',
      config.exportacion?.cert.produccion,
      'exportacion.cert.produccion',
    ],
  ] as const) {
    const certificateCheck = buildCertificateExpiryCheck(
      label,
      name,
      certPath,
      files,
      now,
      exportKey
        ? `Sacá uno nuevo en ARCA y cargalo con \`arcli config establecer ${exportKey} <ruta>\`.`
        : 'Renovalo con `arcli certificado generar`.',
    );

    if (certificateCheck) {
      checks.push(certificateCheck);
    }
  }

  checks.push(...buildPrivateKeyPermissionChecks(config, files));

  // WSFEX es opcional: solo se avisa si hay algo configurado a medias.
  for (const environment of arcliEnvironmentSchema.options) {
    const cert = config.exportacion?.cert[environment];
    const key = config.exportacion?.key[environment];

    if (!cert && !key) {
      continue;
    }

    checks.push(
      cert && key
        ? {
            category: 'ok',
            detail: `Certificado y clave de exportación (${formatEnvironmentLabel(environment)}) configurados.`,
            label: 'Credenciales WSFEX',
            section: 'certificados',
            value: formatEnvironmentLabel(environment),
          }
        : {
            category: 'warning',
            detail: `Para WSFEX en ${formatEnvironmentLabel(environment)} configurá \`exportacion.cert.${environment}\` y \`exportacion.key.${environment}\` juntos.`,
            label: 'Credenciales WSFEX',
            section: 'certificados',
          },
    );
  }

  checks.push({
    category: 'ok',
    detail: `Entorno por defecto: ${formatEnvironmentLabel(config.entornoPorDefecto)}.`,
    label: 'Entorno',
    section: 'salida',
    value: formatEnvironmentLabel(config.entornoPorDefecto),
  });

  checks.push({
    category: 'ok',
    detail: `Emitir por defecto: ${config.output.emitirPorDefecto ? 'sí' : 'no'}.`,
    label: 'Emisión',
    section: 'salida',
    value: config.output.emitirPorDefecto ? 'sí' : 'no',
  });

  checks.push({
    category: 'ok',
    detail: `Salida JSON por defecto: ${config.output.jsonPorDefecto ? 'sí' : 'no'}.`,
    label: 'JSON',
    section: 'salida',
    value: config.output.jsonPorDefecto ? 'sí' : 'no',
  });

  checks.push({
    category: 'ok',
    detail: `Respuesta bruta por defecto: ${config.output.brutoPorDefecto ? 'sí' : 'no'}.`,
    label: 'Bruto',
    section: 'salida',
    value: config.output.brutoPorDefecto ? 'sí' : 'no',
  });

  // Solo se avisa si el PDF se genera siempre: con "preguntar" (por defecto) los datos se piden al generarlo.
  const missingIssuerKeys = listMissingIssuerKeys(config);

  if (missingIssuerKeys.length === 0) {
    checks.push({ category: 'ok', detail: 'Datos del emisor completos para el PDF.', label: 'PDF', section: 'pdf' });
  } else if (config.pdf === 'siempre') {
    checks.push({
      category: 'warning',
      detail: `Con pdf=siempre faltan datos del emisor: ${missingIssuerKeys.join(', ')}. Configuralos con \`arcli config establecer\`.`,
      label: 'PDF',
      section: 'pdf',
    });
  }

  // Como los datos del emisor: un plugin que falta solo es aviso con pdf=siempre, asi `ok` no cae para quien no usa
  // PDFs. Con "preguntar" se revisa si esta instalado (quien lo instalo lo usa) y con "nunca", nunca.
  const checksPdfPlugin =
    config.pdf === 'siempre' || (config.pdf !== 'nunca' && pdfPlugin?.installedVersion !== undefined);

  if (pdfPlugin && checksPdfPlugin) {
    checks.push(buildPdfPluginCheck(pdfPlugin));
  }

  for (const runtimeCheck of runtimeChecks) {
    const environment = formatEnvironmentLabel(runtimeCheck.environment);
    const label = `Validación ${environment}`;

    checks.push(
      runtimeCheck.error
        ? {
            category: 'error',
            detail: runtimeCheck.error,
            label,
            ...(runtimeCheck.error === MISSING_CUIT_MESSAGE ? { repeats: 'CUIT' } : {}),
            section: 'validaciones',
          }
        : {
            category: 'ok',
            detail: `Configuración válida para ${environment}.`,
            label,
            section: 'validaciones',
            value: environment,
          },
    );
  }

  return {
    checks,
    ok: checks.every((check) => check.category === 'ok'),
  };
}
