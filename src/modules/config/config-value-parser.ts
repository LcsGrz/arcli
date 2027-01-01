import { resolve } from 'node:path';
import type { z } from 'zod';

import { parseFullArgentineDateAsArcaDate } from '../../lib/dates/arca-date';
import { ConfigurationError, InputIssuesError, InputValidationError } from '../../lib/errors/app-error';
import { imageType } from '../../lib/files/image-type';
import type { LocalFiles } from '../../lib/files/local-files';
import { describeInvalidCbu, parseCbu } from '../../lib/identity/cbu';
import { describeInvalidCbuAlias, parseCbuAlias } from '../../lib/identity/cbu-alias';
import { parseCuit } from '../../lib/identity/cuit';
import { normalizeEmail } from '../../lib/identity/email';
import { amountFlagReason, EXCHANGE_RATE_DECIMALS, parseArgentineAmount } from '../../lib/numbers/argentine-amount';
import { parseStrictInteger } from '../../lib/numbers/strict-integer';
import { expandTypedPath } from '../../lib/paths/dropped-path';
import { looksLikePastedPem, PASTED_PEM } from '../../lib/security/pasted-pem';
import { readPemFile } from '../../lib/security/pem';
import { toSingleLine } from '../../lib/text/single-line';
import { saleConditionSchema } from '../catalog/sale-condition';
import { facturaASchema, IVA_RATE_HINT } from '../catalog/voucher-values';
import { parseVoucherTextTemplate } from '../voucher-text/voucher-text-template';
import { MAX_RECENT_VOUCHERS } from '../vouchers/voucher-history';

import {
  arcliConfigSchema,
  arcliDefaultConceptSchema,
  arcliDefaultIvaConditionSchema,
  arcliDefaultIvaRateSchema,
  arcliEnvironmentSchema,
  arcliPdfModeSchema,
  MAX_PORT,
  mcpConfirmationSchema,
} from './config.schemas';
import { describeConfigIssues } from './config-issues';
import type { ValueConfigKey } from './config-key-table';
import { requireThemeName } from './theme-name';

/**
 * Como se nombra el valor en un mensaje: con la clave si se sabe (\`config establecer\`) o "El valor" en el modo
 * interactivo, donde la pregunta ya dice que dato es.
 */
function subjectOf(displayKey: string | undefined): string {
  return displayKey ? `\`${displayKey}\`` : 'El valor';
}

/** "`email.puerto` no acepta" con la clave, "No se acepta" sin ella. */
function rejectionOf(displayKey?: string): string {
  return displayKey ? `${subjectOf(displayKey)} no acepta` : 'No se acepta';
}

/** Un valor de una lista cerrada, con la clave, lo que llego y los valores validos en el mensaje. */
function parseChoice<T extends string>(
  schema: z.ZodEnum<Record<T, T>>,
  value: string,
  displayKey: string | undefined,
): T {
  const result = schema.safeParse(value.trim().toLowerCase());

  if (!result.success) {
    // `detalles` del `--json` queda como antes de mejorar el mensaje: los problemas de zod.
    throw new InputIssuesError(
      `${rejectionOf(displayKey)} "${value}". Valores válidos: ${schema.options.join(', ')}.`,
      describeConfigIssues(result.error),
    );
  }

  return result.data;
}

function parseBoolean(value: string, displayKey?: string): boolean {
  const normalizedValue = value.trim().toLowerCase();

  if (normalizedValue === 'true' || normalizedValue === '1' || normalizedValue === 'si' || normalizedValue === 'sí') {
    return true;
  }

  if (normalizedValue === 'false' || normalizedValue === '0' || normalizedValue === 'no') {
    return false;
  }

  throw new InputValidationError(
    `${displayKey ? `\`${displayKey}\` no acepta "${value}"` : `El valor "${value}" no es un booleano válido`}. Usá true/false, si/no o 1/0.`,
  );
}

function parseNonEmptyString(value: string, displayKey?: string): string {
  const normalizedValue = value.trim();

  if (!normalizedValue) {
    throw new InputValidationError(`${subjectOf(displayKey)} no puede estar vacío.`);
  }

  return normalizedValue;
}

function parseIvaRate(value: string): string {
  const result = arcliDefaultIvaRateSchema.safeParse(value);

  if (!result.success) {
    throw new InputValidationError(`La alícuota "${value}" no es válida. Usá ${IVA_RATE_HINT}.`);
  }

  return result.data;
}

function parseConfigCuit(value: string): string {
  const result = parseCuit(value);

  if (!result.ok) {
    throw new InputValidationError(`El CUIT "${value}" no es válido: ${result.reason}.`);
  }

  return result.value;
}

/** Una de las condiciones de venta o un texto libre corto, para el PDF. */
function parseSaleCondition(value: string, displayKey?: string): string {
  const result = saleConditionSchema.safeParse(value);

  if (!result.success) {
    const reason = value.trim() ? 'no puede tener más de 100 caracteres' : 'no puede estar vacío';

    throw new InputIssuesError(`${subjectOf(displayKey)} ${reason}.`, describeConfigIssues(result.error));
  }

  return result.data;
}

/** El codigo de 3 caracteres de ARCA (`PES`, `DOL`, `060`), con el mismo esquema con el que se guarda la config. */
const currencyKeySchema = arcliConfigSchema.pick({ monedaPorDefecto: true });

function parseCurrencyCode(value: string, displayKey?: string): string {
  const normalizedValue = value.trim().toUpperCase();
  const result = currencyKeySchema.safeParse({ monedaPorDefecto: normalizedValue });

  if (!result.success) {
    throw new InputIssuesError(
      `${displayKey ? `\`${displayKey}\` no acepta "${value}"` : `El código de moneda "${value}" no es válido`}: tiene que ser un código de moneda de 3 caracteres, como PES o DOL. Los ves con \`arcli parametros monedas\`.`,
      describeConfigIssues(result.error),
    );
  }

  return normalizedValue;
}

function parseCbuValue(value: string): string {
  const result = parseCbu(value);

  if (!result.ok) {
    throw new InputValidationError(describeInvalidCbu(result.reason, value));
  }

  return result.value;
}

function parseCbuAliasValue(value: string): string {
  const result = parseCbuAlias(value);

  if (!result.ok) {
    throw new InputValidationError(describeInvalidCbuAlias(result.reason, value));
  }

  return result.value;
}

function parsePositiveInteger(value: string, displayKey?: string): number {
  const parsedValue = parseStrictInteger(value);

  if (parsedValue === undefined || parsedValue <= 0) {
    throw new InputValidationError(
      `${displayKey ? `\`${displayKey}\` no acepta "${value}": tiene que ser` : `El valor "${value}" no es`} un entero positivo válido.`,
    );
  }

  return parsedValue;
}

function parseRecentCount(value: string): number {
  const parsedValue = parseStrictInteger(value);

  if (parsedValue === undefined || parsedValue < 1 || parsedValue > MAX_RECENT_VOUCHERS) {
    throw new InputValidationError(
      `La cantidad "${value}" no es válida: tiene que ser un número entre 1 y ${MAX_RECENT_VOUCHERS}.`,
    );
  }

  return parsedValue;
}

/** Un importe en pesos mayor a cero, escrito como en los flags: `30.000.000` o `30000000,50`. */
function parsePositiveAmount(value: string, displayKey?: string): number {
  const result = parseArgentineAmount(value);

  if (!result.ok) {
    throw new InputValidationError(
      `${subjectOf(displayKey)} no acepta "${value}": ${amountFlagReason(result.reason)}.`,
    );
  }

  return result.value;
}

function parseExchangeRate(value: string): number {
  const result = parseArgentineAmount(value, { maxDecimals: EXCHANGE_RATE_DECIMALS });

  if (!result.ok) {
    throw new InputValidationError(`La cotización "${value}" no es válida: ${amountFlagReason(result.reason)}.`);
  }

  return result.value;
}

/** Una ruta, absoluta: una relativa dependeria de la carpeta desde donde se corre arcli. */
function parsePath(value: string, displayKey?: string): string {
  return resolve(expandTypedPath(parseNonEmptyString(value, displayKey)));
}

function parsePemPath(value: string, label: 'certificado' | 'clave privada', files: LocalFiles): string {
  const path = parsePath(value);

  // Un archivo que existe es una ruta, se llame como se llame.
  if (!files.exists(path) && looksLikePastedPem(value)) {
    throw new ConfigurationError(PASTED_PEM.message, undefined, PASTED_PEM.suggestion);
  }

  readPemFile(files, path, label);

  return path;
}

// La fecha de inicio de actividades es vieja: se pide con anio para no completarla con el actual.
function parseFullDate(value: string): string {
  const invalid = new InputValidationError(`La fecha "${value}" no es válida. Usá D/MM/YYYY, por ejemplo 1/03/2020.`);
  let date: string | undefined;

  try {
    date = parseFullArgentineDateAsArcaDate(value);
  } catch (error) {
    // Un día que no existe: el error de las otras fechas ofrece `hoy` o un día sin año, que acá no van.
    throw error instanceof InputValidationError ? invalid : error;
  }

  if (!date) {
    throw invalid;
  }

  return date;
}

function parseExistingFile(value: string, label: string, files: LocalFiles): string {
  const path = parsePath(value);

  if (!files.exists(path)) {
    throw new InputValidationError(`No se encontró ${label} en "${path}".`);
  }

  return path;
}

function parseLogoPath(value: string, files: LocalFiles): string {
  const path = parseExistingFile(value, 'el logo', files);

  if (!/\.(png|jpe?g)$/i.test(path)) {
    throw new InputValidationError('El logo debe ser un archivo PNG o JPG.');
  }

  // Sin esto recién se sabría al generar el PDF, con el comprobante ya emitido.
  if (!imageType(files.readBytes(path))) {
    throw new InputValidationError(
      'El logo no es una imagen PNG o JPG, aunque el archivo se llame así. Exportalo de nuevo en uno de esos formatos.',
    );
  }

  return path;
}

/** El nombre del servidor solo: pegado con `https://` o con el puerto, no conecta. */
function parseMailServer(value: string, displayKey?: string): string {
  const server = value.trim().toLowerCase();

  if (!/^[a-z\d](?:[a-z\d.-]*[a-z\d])?$/.test(server)) {
    throw new InputValidationError(
      `${rejectionOf(displayKey)} "${value}": tiene que ser el nombre del servidor solo, como smtp.gmail.com.`,
    );
  }

  return server;
}

function parsePort(value: string, displayKey?: string): number {
  const port = parsePositiveInteger(value, displayKey);

  if (port > MAX_PORT) {
    throw new InputValidationError(
      `${rejectionOf(displayKey)} "${value}": casi siempre es 587 o 465, y no puede pasar de ${MAX_PORT}.`,
    );
  }

  return port;
}

function parseEmail(value: string, displayKey?: string): string {
  const email = normalizeEmail(value);

  if (!email) {
    throw new InputValidationError(
      `${rejectionOf(displayKey)} "${value}": tiene que ser un email, como nombre@dominio.com.`,
    );
  }

  return email;
}

/** El error no repite lo escrito: si alguien puso la contraseña en vez de la ruta, no puede quedar en la pantalla. */
function parsePasswordFile(value: string, files: LocalFiles): string {
  const path = parsePath(value);

  if (!files.exists(path)) {
    throw new InputValidationError(
      'No se encontró ese archivo. Acá va la ruta de un archivo que tiene la contraseña, no la contraseña.',
      undefined,
      'Para que ARCLI te la pida y arme el archivo, usá `arcli email configurar`.',
    );
  }

  return path;
}

/**
 * Valida y normaliza el valor de una clave. `displayKey` es la clave como la escribio la persona (\`entorno\`, no
 * \`entornoPorDefecto\`): con ella, los mensajes de los valores que no se explican solos la nombran. `files` lee las
 * rutas (certificado, clave, logo, navegador) para validarlas.
 */
export function parseConfigValue(
  key: ValueConfigKey,
  value: string,
  files: LocalFiles,
  displayKey?: string,
): boolean | number | string {
  switch (key) {
    case 'alicuotaPorDefecto':
      return parseIvaRate(value);
    case 'aliasCbu':
      return parseCbuAliasValue(value);
    case 'cbu':
      return parseCbuValue(value);
    case 'conceptoPorDefecto':
      return parseChoice(arcliDefaultConceptSchema, value, displayKey);
    case 'condicionVenta':
      return parseSaleCondition(value, displayKey);
    case 'cotizacionPorDefecto':
      return parseExchangeRate(value);
    case 'cuit':
      return parseConfigCuit(value);
    case 'filasPorLista':
      return parseRecentCount(value);
    case 'emisor.condicionIva':
      return parseChoice(arcliDefaultIvaConditionSchema, value, displayKey);
    case 'email.usuario':
    case 'emisor.domicilio':
    case 'emisor.iibb':
    case 'emisor.razonSocial':
    case 'pdfCuenta': // Que sea una cuenta guardada lo mira `planPdfAccount`, que las tiene.
      return parseNonEmptyString(value, displayKey);
    case 'emisor.inicioActividades':
      return parseFullDate(value);
    case 'emisor.logo':
      return parseLogoPath(value, files);
    case 'entornoPorDefecto':
      return parseChoice(arcliEnvironmentSchema, value, displayKey);
    case 'ivaReceptorPorDefecto':
      return parseChoice(arcliDefaultIvaConditionSchema, value, displayKey);
    case 'monedaPorDefecto':
      return parseCurrencyCode(value, displayKey);
    case 'monotributo.tope':
      return parsePositiveAmount(value, displayKey);
    case 'email.claveArchivo':
      return parsePasswordFile(value, files);
    case 'email.asunto':
      return toSingleLine(parseVoucherTextTemplate(value, 'El asunto del email'));
    case 'email.cuerpo':
      return parseVoucherTextTemplate(value, 'El cuerpo del email');
    case 'whatsapp.mensaje':
      return parseVoucherTextTemplate(value, 'El mensaje de WhatsApp');
    case 'email.puerto':
      return parsePort(value, displayKey);
    case 'email.remitente':
      return parseEmail(value, displayKey);
    case 'email.servidor':
      return parseMailServer(value, displayKey);
    case 'verificarFce':
    case 'consultarPadron':
    case 'copias':
    case 'email.copia':
    case 'monotributo.avisos':
    case 'asistente.comandoEquivalente':
    case 'asistente.ofrecerGuardarCliente':
    case 'output.emitirPorDefecto':
    case 'output.jsonPorDefecto':
    case 'output.brutoPorDefecto':
      return parseBoolean(value, displayKey);
    case 'emisor.facturaA':
      return parseChoice(facturaASchema, value, displayKey);
    case 'pdf':
      return parseChoice(arcliPdfModeSchema, value, displayKey);
    case 'mcp.confirmacion':
      return parseChoice(mcpConfirmationSchema, value, displayKey);
    case 'pdfCarpeta':
      return parsePath(value, displayKey);
    case 'pdfNavegador':
      return parseExistingFile(value, 'el navegador', files);
    case 'puntoVentaPorDefecto':
    case 'exportacion.actividad':
      return parsePositiveInteger(value, displayKey);
    case 'tema':
      return requireThemeName(value);
    case 'ticketPath':
      return parsePath(value, displayKey);
    case 'cert.produccion':
    case 'cert.testing':
    case 'exportacion.cert.produccion':
    case 'exportacion.cert.testing':
      return parsePemPath(value, 'certificado', files);
    case 'key.produccion':
    case 'key.testing':
    case 'exportacion.key.produccion':
    case 'exportacion.key.testing':
      return parsePemPath(value, 'clave privada', files);
    default:
      return parseNonEmptyString(value, displayKey);
  }
}
