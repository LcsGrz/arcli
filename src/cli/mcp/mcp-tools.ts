import { z } from 'zod';

import { CUIT_LENGTH_REASON, parseCuit } from '../../lib/identity/cuit';
import { parseJsonInput } from '../../lib/json/json-input-issues';
import { POSITIVE_INTEGER_REASON } from '../../lib/numbers/strict-integer';
import { billingJsonInputSchema } from '../../modules/billing/billing.json-input';
import { EXPORT_VOUCHER_KINDS } from '../../modules/catalog/export-kinds';
import { VOUCHER_KIND_MAP } from '../../modules/catalog/voucher-kind-map';
import { billingConceptValueSchema, billingIvaConditionSchema } from '../../modules/catalog/voucher-values';
import { type ArcliEnvironment, arcliEnvironmentSchema } from '../../modules/config/config.schemas';

import { fields, listOf, text, texts } from './shown-fields';

/*
 * Lo que `arcli mcp` le ofrece a un programa de IA: la única lista. Cada herramienta corre un comando que ya existe, con
 * `--json`; sumar una es sumar un elemento. Las que cambian algo o emiten van a llevar otro nivel, con la confirmación
 * de la persona (docs/architecture.md, "Conexión con IA").
 */

/** Cuánto puede hacer sin preguntar. `directo`: consulta o arma una vista previa. */
export type McpToolLevel = 'directo';

/** El comando que contesta un pedido. */
export interface ArcliCall {
  /** Sin `arcli`, con el entorno y `--json`. */
  readonly args: readonly string[];
  readonly environment: ArcliEnvironment;
  /** Lo que se pasa por `--cargar`. */
  readonly file?: unknown;
  /** Los campos de la respuesta que salen; los demás se descartan. */
  readonly shown: z.ZodType<object>;
}

export interface McpTool {
  readonly description: string;
  readonly input: z.ZodObject;
  readonly level: McpToolLevel;
  readonly name: string;
  /** Falla con un `InputValidationError` si los datos no son los de la herramienta. */
  readonly prepare: (input: unknown) => ArcliCall;
  /** Guarda en esta computadora lo que trae de ARCA. */
  readonly saves?: boolean;
  readonly title: string;
}

const environment = arcliEnvironmentSchema
  .describe('`produccion`: los comprobantes de verdad. `testing`: el entorno de pruebas de ARCA.')
  .meta({ title: 'Entorno' });

type Input<Shape extends z.ZodRawShape> = z.infer<z.ZodObject<Shape>>;

function defineTool<Shape extends z.ZodRawShape>({
  command,
  input: shape,
  ...tool
}: Omit<McpTool, 'input' | 'prepare'> & {
  readonly command: (input: Input<Shape>) => {
    readonly args: readonly string[];
    readonly file?: unknown;
    readonly shown: z.ZodType<object>;
  };
  readonly input: Shape;
}): McpTool {
  const input = z.object({ entorno: environment, ...shape }).strict();
  // Con `Shape` genérico, TypeScript no resuelve la forma del objeto ya con `entorno`.
  const typedInput = input as unknown as z.ZodType<Input<Shape> & { readonly entorno: ArcliEnvironment }>;
  const keys = { byParent: { '': Object.keys(input.shape) }, flagHints: {} };

  return {
    ...tool,
    input,
    prepare: (value) => {
      const data = parseJsonInput(typedInput, value, keys, `En los datos de \`${tool.name}\``);
      const { args, ...call } = command(data);

      return { ...call, args: [...args, `--${data.entorno}`, '--json'], environment: data.entorno };
    },
  };
}

// --- Entrada ----------------------------------------------------------------------------------------------------------

const positiveInteger = z.int({ error: POSITIVE_INTEGER_REASON }).min(1, { error: POSITIVE_INTEGER_REASON });

/**
 * Un texto que va a la línea de comandos. No hay shell y va pegado a su flag (`--periodo=…`), así que no puede ser otro
 * flag; igual se rechaza lo que lo parece. `-7` (hace 7 días) sí vale.
 */
const commandText = z.string().regex(/^(?!-(?!\d+$))[^\p{Cc}\p{Zl}\p{Zp}]{1,100}$/u, {
  error: 'tiene que ser un texto de una línea que no empiece con un guion',
});

const cuit = z.string().transform((raw, context) => {
  const result = parseCuit(raw);

  if (!result.ok) {
    context.addIssue({ code: 'custom', message: result.reason });

    return z.NEVER;
  }

  return result.value;
});

const VOUCHER_KINDS = Object.values(VOUCHER_KIND_MAP);

/** El atajo de un comprobante, con el nombre de cada uno en la descripción. */
function shortcutOf(kinds: ReadonlyArray<{ readonly displayName: string; readonly shortcut: string }>) {
  const shortcuts = kinds.map(({ shortcut }) => shortcut);

  return z
    .enum(shortcuts, { error: `tiene que ser uno de estos: ${shortcuts.join(', ')}` })
    .describe(kinds.map(({ displayName, shortcut }) => `${shortcut}: ${displayName}`).join('; '));
}

const anyVoucher = shortcutOf([...VOUCHER_KINDS, ...EXPORT_VOUCHER_KINDS]);

/** `--flag=valor`, si hay valor. */
const option = (flag: string, value: number | string | undefined): string[] =>
  value === undefined ? [] : [`--${flag}=${value}`];

/**
 * Las claves de `--cargar` que no van en la vista previa: las que emiten, guardan o hacen un PDF, y las de la FCE, que
 * llevan la cuenta bancaria.
 */
const previewInput = billingJsonInputSchema.omit({
  aliasCbu: true,
  anulacion: true,
  cbu: true,
  cuenta: true,
  emitir: true,
  guardarCliente: true,
  pdf: true,
  previsualizar: true,
  transferencia: true,
});

// --- Salida -----------------------------------------------------------------------------------------------------------

const missing = fields('comando', 'desde', 'hasta', 'puntoVenta', 'tipoArca');

const summary = fields(
  ...(['anterior', 'cantidad', 'categoria', 'completo', 'cuit', 'porcentaje', 'resto', 'sinTope', 'tope'] as const),
  ...(['topeOrigen', 'total'] as const),
)
  .extend({
    avisos: texts,
    faltantes: listOf(missing.extend({ detalle: text, motivo: z.string() })),
    periodo: fields('cierre', 'desde', 'hasta').optional(),
    posteriores: fields('cantidad', 'total').optional(),
  })
  .transform((result) =>
    result.faltantes?.some(({ motivo }) => motivo === 'sin-confirmar')
      ? { ...result, comoConfirmar: CONFIRM_IMPORTED }
      : result,
  );

const CONFIRM_IMPORTED =
  'Que ya esté todo guardado lo afirma la persona, no la IA. Si está segura, que corra en su terminal el `comando` del faltante `sin-confirmar`: el resumen completo sale ahí.';

const periodVoucher = fields(
  ...(['atajo', 'cae', 'comprobante', 'cotizacion', 'exento', 'fecha', 'iva', 'letra', 'moneda'] as const),
  ...(['monedaOriginal', 'neto', 'noGravado', 'numero', 'puntoVenta', 'tipoArca', 'total', 'tributos'] as const),
);

/** Sin `clients`, nada que diga de quién es cada uno. */
function periodVouchers({ clients, totalsOnly }: { readonly clients: boolean; readonly totalsOnly: boolean }) {
  const voucher = clients
    ? periodVoucher.extend(fields('emisor', 'numeroDocumento', 'receptor', 'tipoDocumento').shape)
    : periodVoucher;
  const filters = fields('puntoVenta', 'tipoArca');
  const result = fields('completo', 'cuit', 'recibidos', 'ultimoImportado').extend({
    faltantes: listOf(missing),
    filtros: (clients
      ? filters.extend({ cliente: fields('alias', 'nombre', 'numeroDocumento').nullable().optional() })
      : filters
    ).optional(),
    periodo: fields('desde', 'hasta').optional(),
    totales: listOf(fields('cantidad', 'moneda', 'total')),
  });

  return totalsOnly ? result : result.extend({ comprobantes: listOf(voucher) });
}

const associatedVoucher = fields('atajo', 'cuit', 'fecha', 'numero', 'puntoVenta', 'tipoArca');

/** Los de `consultar`, de WSFE y de exportación. Sin `opcionales`: en una FCE trae el CBU y el alias. */
const voucherDetail = fields(
  ...(['atajo', 'cae', 'caeVencimiento', 'cliente', 'comprobante', 'concepto', 'condicionIvaReceptor'] as const),
  ...(['cotizacion', 'cuitPaisCliente', 'domicilioCliente', 'fecha', 'guardadoEl', 'idImpositivo'] as const),
  ...(['mismaMoneda', 'moneda', 'numero', 'numeroDocumento', 'origen', 'puntoVenta', 'resultado'] as const),
  ...(['servicioDesde', 'servicioHasta', 'tipoArca', 'tipoDocumento', 'tipoExpo', 'total', 'vencimientoPago'] as const),
).extend({
  actividad: listOf(z.number()),
  alicuotasIva: listOf(fields('baseImponible', 'id', 'importe')),
  comprobanteAsociado: associatedVoucher.nullable().optional(),
  comprobantesAsociados: listOf(associatedVoucher),
  destino: fields('codigo').optional(),
  importes: fields('exento', 'iva', 'neto', 'noGravado', 'total', 'tributos').optional(),
  observaciones: listOf(z.union([z.string(), fields('codigo', 'mensaje')])),
  periodoAsociado: fields('desde', 'hasta').nullable().optional(),
  permisos: listOf(fields('Dst_merc', 'Id_permiso')),
  tributos: listOf(fields('alicuota', 'baseImponible', 'descripcion', 'id', 'importe')),
});

const taxpayer = fields(
  ...(['categoriaMonotributo', 'categoriaMonotributoDesde', 'categoriaMonotributoLetra', 'condicionIva'] as const),
  ...(['cuit', 'domicilio', 'estadoClave', 'nombre', 'tipoPersona'] as const),
).extend({
  actividades: listOf(fields('descripcion', 'id')),
  avisos: texts,
  impuestos: listOf(fields('activo', 'descripcion', 'id')),
});

const byActivity = fields('servicios', 'ventas').optional();

const monotributo = fields('consultadaEl', 'fuente', 'tuCategoria', 'url', 'vigenteDesde').extend({
  avisos: texts,
  categorias: listOf(
    fields(
      ...(['alquileresHasta', 'aporteSipa', 'categoria', 'energiaHastaKwh', 'ingresosBrutosHasta'] as const),
      ...(['obraSocial', 'precioUnitarioMaximo', 'superficieHastaM2'] as const),
    ).extend({ cuotaMensual: byActivity, impuestoIntegrado: byActivity }),
  ),
});

const servers = fields('aplicacion', 'autenticacion', 'baseDeDatos').nullable().optional();

const status = fields('latenciaMs', 'listo').extend({
  puntoVentaDetalle: fields('estado', 'numero', 'tipoEmision').optional(),
  servidores: servers,
  servidoresExportacion: servers,
});

/** Lo que se le mandaría a ARCA, con sus nombres. Sin `Opcionales`: en una FCE trae el CBU y el alias. */
const preview = fields('atajo', 'comprobante', 'estado', 'previsualizacion', 'puntoVenta', 'tipoArca').extend({
  avisos: texts,
  solicitud: fields(
    ...(['CanMisMonExt', 'CbteFch', 'CbteTipo', 'Concepto', 'CondicionIVAReceptorId', 'DocNro', 'DocTipo'] as const),
    ...(['FchServDesde', 'FchServHasta', 'FchVtoPago', 'ImpIVA', 'ImpNeto', 'ImpOpEx', 'ImpTotConc'] as const),
    ...(['ImpTotal', 'ImpTrib', 'MonCotiz', 'MonId', 'PtoVta'] as const),
  ).extend({
    CbtesAsoc: listOf(fields('CbteFch', 'Cuit', 'Nro', 'PtoVta', 'Tipo')),
    Iva: listOf(fields('BaseImp', 'Id', 'Importe')),
    PeriodoAsoc: fields('FchDesde', 'FchHasta').optional(),
  }),
  sugerencias: texts,
});

// --- La lista ---------------------------------------------------------------------------------------------------------

export const MCP_TOOLS: readonly McpTool[] = [
  defineTool({
    command: ({ anterior }) => ({ args: ['resumen', ...(anterior ? ['--anterior'] : [])], shown: summary }),
    description:
      'Cuánto facturó la persona en los 12 meses que ARCA mira en la recategorización del monotributo y, solo si se comprobó que no falta ningún comprobante, cuánto le queda del tope. Si `completo` es false, el total es parcial: decilo, contá qué falta (`faltantes`) y no calcules cuánto queda del tope.',
    input: {
      anterior: z
        .boolean()
        .optional()
        .describe('true: el período que cerró con el último semestre, no el que está en curso.'),
    },
    level: 'directo',
    name: 'resumen',
    title: 'Resumen del monotributo',
  }),
  defineTool({
    command: ({ cliente, conDatosDeClientes, desde, hasta, periodo, puntoVenta, recibidos, soloTotales, tipo }) => ({
      args: [
        'comprobantes',
        ...(tipo === undefined ? [] : [tipo]),
        ...option('periodo', periodo),
        ...option('desde', desde),
        ...option('hasta', hasta),
        ...option('pv', puntoVenta),
        ...option('cliente', cliente),
        ...(recibidos ? ['--recibidos'] : []),
      ],
      shown: periodVouchers({ clients: conDatosDeClientes === true, totalsOnly: soloTotales === true }),
    }),
    description:
      'Los comprobantes de un período guardados en esta computadora, con la cantidad y el total de cada moneda. Sin período, el mes en curso. Las notas de crédito restan. Si `completo` es false, faltan los de `faltantes`: decilo. No trae de quién es cada uno, salvo con `conDatosDeClientes`.',
    input: {
      cliente: commandText
        .optional()
        .describe('Solo los de un cliente: su alias en ARCLI, o su CUIT, CUIL o DNI. No va con `recibidos`.'),
      conDatosDeClientes: z
        .boolean()
        .optional()
        .describe('true: suma el nombre y el documento de cada cliente. Solo si la persona los pidió.'),
      desde: commandText.optional().describe('Primer día, en lugar de `periodo`: DD/MM/AAAA, hoy, ayer o mes-pasado.'),
      hasta: commandText.optional().describe('Último día, con `desde`; sin indicarlo, hoy.'),
      periodo: commandText
        .optional()
        .describe('hoy, ayer, semana, mes, año, un día (15/11/2026), un mes (11/2026) o un año (2026).'),
      puntoVenta: positiveInteger.optional().describe('Solo ese punto de venta. No va con `recibidos`.'),
      recibidos: z
        .boolean()
        .optional()
        .describe('true: los que le hicieron otros a la persona, en lugar de los emitidos.'),
      soloTotales: z
        .boolean()
        .optional()
        .describe('true: sin la lista, para un período largo o si alcanza con el total.'),
      tipo: anyVoucher.optional(),
    },
    level: 'directo',
    name: 'comprobantes',
    title: 'Comprobantes de un período',
  }),
  defineTool({
    command: ({ numero, puntoVenta, tipo }) => ({
      args: ['consultar', tipo, String(numero), ...option('pv', puntoVenta)],
      shown: voucherDetail,
    }),
    description:
      'Un comprobante emitido, con todo su detalle. Lo busca en esta computadora y, si no está, en ARCA; lo que trae de ARCA queda guardado.',
    input: {
      numero: positiveInteger.describe('El número del comprobante.'),
      puntoVenta: positiveInteger.optional().describe('Sin indicarlo, el de la configuración.'),
      tipo: anyVoucher,
    },
    level: 'directo',
    name: 'consultar_comprobante',
    saves: true,
    title: 'Un comprobante emitido',
  }),
  defineTool({
    command: (input) => ({ args: ['padron', input.cuit], shown: taxpayer }),
    description:
      'Lo que ARCA tiene de un CUIT: nombre, domicilio fiscal, condición frente al IVA, impuestos y actividades.',
    input: { cuit: cuit.describe(`El CUIT o CUIL: ${CUIT_LENGTH_REASON}.`) },
    level: 'directo',
    name: 'consultar_cuit',
    title: 'Datos de un CUIT',
  }),
  defineTool({
    command: () => ({ args: ['monotributo'], shown: monotributo }),
    description:
      'Las categorías del monotributo: hasta cuánto se puede facturar por año y cuánto se paga por mes. `tuCategoria` es la de la persona, si se sabe.',
    input: {},
    level: 'directo',
    name: 'categorias_monotributo',
    title: 'Categorías del monotributo',
  }),
  defineTool({
    command: () => ({ args: ['estado'], shown: status }),
    description: 'Si los servidores de ARCA funcionan y si el punto de venta de la persona sirve para emitir.',
    input: {},
    level: 'directo',
    name: 'estado_arca',
    title: 'Estado de ARCA',
  }),
  defineTool({
    command: ({ comprobante, tipo }) => ({ args: [tipo, '--previsualizar'], file: comprobante, shown: preview }),
    description:
      'Arma un comprobante A, B o C (factura, nota o recibo), lo valida y muestra lo que se le mandaría a ARCA. No emite nada y no se puede emitir desde acá: para emitirlo, la persona usa ARCLI en su terminal. No sirve para la Factura E ni para la Factura de Crédito Electrónica.',
    input: {
      comprobante: previewInput.describe(
        [
          'Los datos del comprobante. Lo que falte sale de la configuración de la persona.',
          'montoTotal: el total, con IVA incluido.',
          `concepto: ${billingConceptValueSchema.options.join(', ')}.`,
          'Para quién: cliente (uno guardado), o tipoDocumento (cuit, cuil, dni, consumidor-final) con numeroDocumento.',
          `ivaReceptor: ${billingIvaConditionSchema.options.join(', ')}.`,
          'Las fechas, DD/MM/AAAA.',
          'En una nota: `comprobanteAsociado` con `atajo`, `numero` y `puntoVenta`, o `periodoAsociado` con `desde` y `hasta`.',
        ].join('\n'),
      ),
      tipo: shortcutOf(VOUCHER_KINDS.filter(({ isElectronicCredit }) => !isElectronicCredit)),
    },
    level: 'directo',
    name: 'previsualizar_comprobante',
    title: 'Vista previa de un comprobante',
  }),
];
