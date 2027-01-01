import { z } from 'zod';

import { normalizeEmail } from '../../lib/identity/email';
import { ARCA_LOCAL_CURRENCY_CODE } from '../catalog/currency-codes';
import { saleConditionSchema } from '../catalog/sale-condition';
import {
  billingConceptValueSchema,
  billingIvaConditionSchema,
  billingIvaRateSchema,
  cbuAliasSchema,
  cbuSchema,
  facturaASchema,
} from '../catalog/voucher-values';
import { unknownVoucherTextVariable } from '../voucher-text/voucher-text-template';
import { MAX_RECENT_VOUCHERS, RECENT_VOUCHERS_LIMIT } from '../vouchers/voucher-history';

import { describeInvalidBankAccountName, parseBankAccountName } from './bank-accounts';
import { normalizeThemeName } from './theme-name';

export const arcliEnvironmentSchema = z.enum(['testing', 'produccion']);
export const arcliDefaultConceptSchema = billingConceptValueSchema;
export const arcliDefaultIvaConditionSchema = billingIvaConditionSchema;
const arcliDefaultCurrencySchema = z
  .string()
  .trim()
  .length(3)
  .transform((value) => value.toUpperCase());

export const arcliPdfModeSchema = z.enum(['siempre', 'preguntar', 'nunca']);

/**
 * Cómo confirma la persona lo que hace `arcli mcp`: en un cuadro, contestándole a la IA en el chat, o corriendo ella el
 * comando.
 */
export const mcpConfirmationSchema = z.enum(['dialogo', 'chat', 'comando']);
export type McpConfirmation = z.infer<typeof mcpConfirmationSchema>;

/** Sin elegir nada, o si lo guardado no se entiende: el sí no depende de lo que cuente la IA. */
export const DEFAULT_MCP_CONFIRMATION: McpConfirmation = 'dialogo';

/** Un texto propio con las variables de `VOUCHER_TEXT_VARIABLES`. */
const voucherTextSchema = (message: string) =>
  z
    .string()
    .trim()
    .min(1)
    .refine((value) => unknownVoucherTextVariable(value) === undefined, message);

const emailTemplateSchema = voucherTextSchema('El asunto o el cuerpo del email usa una variable que no existe.');

/** Rutas de certificado o clave por entorno; no se leen al parsear la config. */
const certificatePathsSchema = z.object({
  produccion: z.string().trim().min(1).optional(),
  testing: z.string().trim().min(1).optional(),
});

const rowsPerListSchema = (key: string) =>
  z.number().int().min(1).max(MAX_RECENT_VOUCHERS, `\`${key}\` debe ser ${MAX_RECENT_VOUCHERS} o menos.`).optional();

const bankAccountNameSchema = z.string().transform((value, context) => {
  const result = parseBankAccountName(value);

  if (!result.ok) {
    context.addIssue({ code: 'custom', message: describeInvalidBankAccountName(result.reason) });

    return z.NEVER;
  }

  return result.value;
});

/** Una cuenta bancaria de la FCE (`bank-accounts.ts`): el CBU y el alias con las mismas reglas que `cbu` y `aliasCbu`. */
const bankAccountSchema = z.object({
  alias: cbuAliasSchema.optional(),
  cbu: cbuSchema,
  nombre: bankAccountNameSchema,
});

/** Nombre y CBU únicos: `<nombre|CBU>` tiene que encontrar una sola. */
export const bankAccountListSchema = z.array(bankAccountSchema).superRefine((accounts, context) => {
  accounts.forEach((account, index) => {
    const previous = accounts.slice(0, index);

    if (previous.some((other) => other.nombre === account.nombre)) {
      context.addIssue({
        code: 'custom',
        message: `El nombre de la cuenta ${account.nombre} está repetido.`,
        path: [index, 'nombre'],
      });
    }

    if (previous.some((other) => other.cbu === account.cbu)) {
      context.addIssue({
        code: 'custom',
        message: `El CBU ${account.cbu} está en dos cuentas.`,
        path: [index, 'cbu'],
      });
    }
  });
});

/** El último puerto TCP. */
export const MAX_PORT = 65_535;

// Misma normalizacion que --alicuota ("10,5", "10.5%").
export const arcliDefaultIvaRateSchema = billingIvaRateSchema;

export const arcliConfigSchema = z.object({
  alicuotaPorDefecto: arcliDefaultIvaRateSchema.optional(),
  /**
   * Lo que solo cambia el modo interactivo. `comandoEquivalente`: mostrar "Esto equivale a:"; `ofrecerGuardarCliente`:
   * preguntar si se guarda el receptor como cliente después de emitir (CLIENTES-1 PR 5). Sin definir, si.
   */
  asistente: z
    .object({
      comandoEquivalente: z.boolean().optional(),
      ofrecerGuardarCliente: z.boolean().optional(),
    })
    .optional(),
  cert: certificatePathsSchema.default({}),
  cuit: z
    .string()
    .trim()
    .regex(/^\d{11}$/, 'El CUIT debe tener 11 dígitos')
    .optional(),
  cbu: cbuSchema.optional(),
  aliasCbu: cbuAliasSchema.optional(),
  /** Las cuentas bancarias de la FCE; la predeterminada es la del CBU de `cbu` (`bank-accounts.ts`). */
  cuentas: bankAccountListSchema.optional(),
  conceptoPorDefecto: arcliDefaultConceptSchema.optional(),
  ivaReceptorPorDefecto: arcliDefaultIvaConditionSchema.optional(),
  monedaPorDefecto: arcliDefaultCurrencySchema.optional(),
  /** El tema de colores. Cualquier valor: uno desconocido o mal escrito a mano no puede romper los comandos. */
  tema: z.preprocess((value) => normalizeThemeName(value), z.string().optional()).optional(),
  cotizacionPorDefecto: z.number().positive().optional(),
  /** Datos del emisor que ARCA no guarda y solo se usan en el PDF. */
  emisor: z
    .object({
      condicionIva: arcliDefaultIvaConditionSchema.optional(),
      domicilio: z.string().trim().min(1).optional(),
      /** Qué A emite: el código que sale con `fa`, `nca`, `nda` y `ra`, y la leyenda del PDF. Sin definir, `comun`. */
      facturaA: facturaASchema.optional(),
      iibb: z.string().trim().min(1).optional(),
      /** yyyymmdd */
      inicioActividades: z
        .string()
        .regex(/^\d{8}$/, 'El inicio de actividades tiene que ser una fecha AAAAMMDD.')
        .optional(),
      logo: z.string().trim().min(1).optional(),
      razonSocial: z.string().trim().min(1).optional(),
    })
    .default({}),
  /** El servidor SMTP con el que se mandan los emails. `claveArchivo` es la ruta del archivo de la contraseña. */
  email: z
    .object({
      /** El asunto y el cuerpo propios, con las variables de `VOUCHER_TEXT_VARIABLES`. */
      asunto: emailTemplateSchema.optional(),
      claveArchivo: z.string().trim().min(1).optional(),
      /** Mandarle también una copia oculta (BCC) al remitente. */
      copia: z.boolean().optional(),
      cuerpo: emailTemplateSchema.optional(),
      puerto: z.number().int().min(1).max(MAX_PORT).optional(),
      remitente: z
        .string()
        .refine((value) => normalizeEmail(value) !== undefined, 'El remitente tiene que ser un email.')
        .optional(),
      servidor: z.string().trim().min(1).optional(),
      usuario: z.string().trim().min(1).optional(),
    })
    .optional(),
  entornoPorDefecto: arcliEnvironmentSchema.default('testing'),
  /** WSFEX (factura de exportacion) usa su propio certificado, autorizado al servicio wsfex. */
  exportacion: z
    .object({
      /** Codigo de la tabla de actividades de WSFEX que va en `Actividades` de la factura E. */
      actividad: z.number().int().positive().optional(),
      cert: certificatePathsSchema.default({}),
      key: certificatePathsSchema.default({}),
    })
    .optional(),
  key: certificatePathsSchema.default({}),
  /** `arcli mcp`. Uno que no se entiende es como no tenerlo: no puede romper los comandos ni confirmar de otra forma. */
  mcp: z.object({ confirmacion: mcpConfirmationSchema.optional().catch(undefined) }).optional(),
  /**
   * Monotributo: `avisos`, recordar cuándo vencen la cuota y la recategorización (sin definir, sí); `tope` pisa el tope de
   * ingresos anuales de la categoria (para `arcli monotributo` y el resumen).
   */
  monotributo: z
    .object({
      avisos: z.boolean().optional(),
      tope: z.number().positive().optional(),
    })
    .optional(),
  output: z
    .object({
      emitirPorDefecto: z.boolean().default(false),
      jsonPorDefecto: z.boolean().default(false),
      brutoPorDefecto: z.boolean().default(false),
    })
    .default({ emitirPorDefecto: false, jsonPorDefecto: false, brutoPorDefecto: false }),
  pdf: arcliPdfModeSchema.optional(),
  pdfCarpeta: z.string().trim().min(1).optional(),
  /** La cuenta para cobrar que sale en el PDF (`pdf-account.ts`). Sin definir, ninguna. */
  pdfCuenta: z.string().trim().min(1).optional(),
  pdfNavegador: z.string().trim().min(1).optional(),
  /** El texto propio de `arcli whatsapp`, con las variables de `VOUCHER_TEXT_VARIABLES`. */
  whatsapp: z
    .object({ mensaje: voucherTextSchema('El mensaje de WhatsApp usa una variable que no existe.').optional() })
    .optional(),
  /** Condicion de venta del PDF de A, B y C cuando el comprobante no trae una. */
  condicionVenta: saleConditionSchema.optional(),
  /** Filas de `arcli ultimos` y de las listas del modo interactivo (comprobantes, tablas de ARCA, monedas). */
  filasPorLista: rowsPerListSchema('filasPorLista'),
  /** Deprecada hasta la 3.0.0: se lee si no hay `filasPorLista`, y `config establecer` la pasa a `filasPorLista`. */
  comprobantesPorLista: rowsPerListSchema('comprobantesPorLista'),
  puntoVentaPorDefecto: z.number().int().positive().optional(),
  ticketPath: z.string().trim().min(1).optional(),
  /** Completar el IVA receptor desde el padron al facturar con --cuit. Sin definir, si. */
  consultarPadron: z.boolean().optional(),
  /** La copia diaria de la base de comprobantes de esta computadora (LIBRO-1). Sin definir, sí. */
  copias: z.boolean().optional(),
  verificarFce: z.boolean().optional(),
});

export type ArcliConfig = z.infer<typeof arcliConfigSchema>;
export type ArcliEnvironment = z.infer<typeof arcliEnvironmentSchema>;

/** El padrón se consulta salvo que se haya apagado con `consultarPadron false`. */
export function isPadronLookupEnabled(config: Pick<ArcliConfig, 'consultarPadron'>): boolean {
  return config.consultarPadron ?? true;
}

/** La base de comprobantes hace su copia diaria salvo que se haya apagado con `copias false` (LIBRO-1). */
export function areBackupsEnabled(config: Pick<ArcliConfig, 'copias'>): boolean {
  return config.copias ?? true;
}

/** Inicio y `arcli resumen` recuerdan las fechas del monotributo salvo que se haya apagado con `monotributo.avisos`. */
export function areMonotributoRemindersEnabled(config: Partial<Pick<ArcliConfig, 'monotributo'>>): boolean {
  return config.monotributo?.avisos ?? true;
}

/** El asistente muestra el comando equivalente antes de "¿Emitimos?" salvo que se haya apagado (TUI-47). */
export function isEquivalentCommandShown(config: Pick<ArcliConfig, 'asistente'>): boolean {
  return config.asistente?.comandoEquivalente ?? true;
}

/**
 * El asistente pregunta "¿Guardamos a … como cliente?" después de emitir a un receptor escrito a mano, salvo que se
 * haya apagado (CLIENTES-1 PR 5).
 */
export function isSaveClientOffered(config: Pick<ArcliConfig, 'asistente'>): boolean {
  return config.asistente?.ofrecerGuardarCliente ?? true;
}

/** Lo mismo en facturacion, la E y las consultas. */
export const MISSING_POINT_OF_SALE_MESSAGE =
  'Falta el punto de venta. Usá `--pv <numero>` o configuralo con `arcli config establecer puntoVenta <numero>`.';

/** El error de un entorno sin CUIT: `config revisar` lo reconoce para no mostrarlo dos veces. */
export const MISSING_CUIT_MESSAGE = 'Falta el CUIT. Configuralo con `arcli config establecer cuit <valor>`.';

/** El entorno como se lee en un texto; el valor (`produccion`) sigue igual en flags, claves y JSON. */
export function formatEnvironmentLabel(environment: ArcliEnvironment): string {
  return environment === 'produccion' ? 'producción' : environment;
}
export type ArcliPdfMode = z.infer<typeof arcliPdfModeSchema>;

/** `cotizacion` se saca en la 3.0.0: una cotizacion guardada queda vieja en dias (REV-35). */
export const COTIZACION_DEPRECATION_WARNING =
  'La clave "cotizacion" está deprecada y se va a sacar en la 3.0.0: una cotización guardada queda vieja. Sin ella se usa la cotización oficial de ARCA; para otra, pasá `--cm` al facturar.';

/** `pdfNavegador` se acepta y se ignora hasta la 3.0.0: el PDF ya no usa navegador. */
export const PDF_BROWSER_DEPRECATION_WARNING =
  'La clave "pdfNavegador" está deprecada y se va a sacar en la 3.0.0: ARCLI genera los PDF sin navegador, así que no cambia nada.';

/**
 * Filas por pagina de las listas: `filasPorLista`, o la clave deprecada `comprobantesPorLista` si es la unica que
 * esta en el archivo.
 */
export function resolveConfiguredRowsPerList(
  config: Pick<ArcliConfig, 'comprobantesPorLista' | 'filasPorLista'>,
): number | undefined {
  return config.filasPorLista ?? config.comprobantesPorLista;
}

export function resolveRowsPerList(config: Pick<ArcliConfig, 'comprobantesPorLista' | 'filasPorLista'>): number {
  return resolveConfiguredRowsPerList(config) ?? RECENT_VOUCHERS_LIMIT;
}

/** `comprobantesPorLista` se renombro a `filasPorLista` porque tambien cuenta tablas y monedas (CONF-1). */
export const ROWS_PER_LIST_DEPRECATION_WARNING =
  'La clave "comprobantesPorLista" está deprecada y se va a sacar en la 3.0.0: usá `filasPorLista`.';

/** Lo que cambia al elegir `chat`: se dice al guardarlo, con el comando y en el asistente. */
export const MCP_CHAT_WARNING =
  'Con `chat`, ARCLI no ve la conversación: le cree a la IA que dijiste que sí. En producción, un comprobante emitido por error solo se arregla con una nota de crédito.';

/** `cbu` y `aliasCbu` se guardan juntos con `cuenta`: el alias es de ese CBU. En el archivo y en `--json` siguen igual. */
export function accountKeyDeprecationWarning(key: 'aliasCbu' | 'cbu', use: string): string {
  return `La clave "${key}" está deprecada y se va a sacar en la 3.0.0: usá ${use}.`;
}

export const CONFIG_DEFAULTS: ArcliConfig = {
  cert: {},
  emisor: {},
  entornoPorDefecto: 'testing',
  key: {},
  monedaPorDefecto: ARCA_LOCAL_CURRENCY_CODE,
  cotizacionPorDefecto: 1,
  output: {
    emitirPorDefecto: false,
    jsonPorDefecto: false,
    brutoPorDefecto: false,
  },
};
