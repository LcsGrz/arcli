import { z } from 'zod';

import { parseJsonInput } from '../../lib/json/json-input-issues';
import { type ArcliEnvironment, arcliEnvironmentSchema } from '../../modules/config/config.schemas';
import type { SavedChangeText } from '../../modules/local-data/saved-changes';
import type { ScriptResult } from '../../services/process/run-node-script';

import type { McpAnswer } from './mcp-answer';

/* Qué es una herramienta de `arcli mcp` y cómo se define. La lista está en mcp-tools.ts. */

/**
 * Cuánto puede hacer sin preguntar. `directo`: consulta o arma una vista previa. `con-confirmacion`: guarda algo, y
 * antes la persona ve qué cambia y lo confirma, como haya elegido (mcp-confirmation.ts).
 * `emite`: lo mismo, con un comprobante.
 */
export type McpToolLevel = McpTool['level'];

/** El comando que contesta un pedido. */
export interface ArcliCall<Shown extends object = object> {
  /** Contesta en stdout aunque salga con error: vale lo que dice ahí. */
  readonly answersOnFailure?: true;
  /** Sin `arcli`, con el entorno y `--json`. */
  readonly args: readonly string[];
  /** Un archivo de la persona, ya leído: va como último argumento, en una copia que se borra. */
  readonly attachment?: Uint8Array;
  /** No está en lo que es igual en los dos entornos, como la config. */
  readonly environment?: ArcliEnvironment;
  /** Lo que se pasa por `--cargar`. */
  readonly file?: unknown;
  /** Los campos de la respuesta que salen; los demás se descartan. */
  readonly shown: z.ZodType<Shown>;
}

/** Corre un comando que no guarda nada y da sus datos. Si falla, corta con el error del comando. */
export type ReadArcli = <Shown extends object>(call: ArcliCall<Shown>) => Promise<Shown>;

/** Un dato de lo que se va a guardar. `antes`, si reemplaza a otro. */
export interface ChangeRow {
  readonly ahora: string;
  readonly antes?: string;
  /** Es un aviso de ARCLI. Aparte de `dato`, que puede ser el nombre de un ítem. */
  readonly aviso?: boolean;
  readonly dato: string;
}

/** Un dato del cuadro, si se sabe. */
export const row = (dato: string, ahora: string | null | undefined): ChangeRow[] => (ahora ? [{ ahora, dato }] : []);

/** Los avisos de ARCLI, entre los datos del cuadro. */
export const noticeRows = (avisos: readonly string[]): ChangeRow[] =>
  avisos.flatMap((text) => row('Aviso', text)).map((each) => ({ ...each, aviso: true }));
export const isNoticeRow = ({ aviso = false }: ChangeRow): boolean => aviso;

/** Lo que cambia de algo guardado. */
export const editedRows = (changes: readonly SavedChangeText[]): ChangeRow[] =>
  changes.map(({ ahora = 'vacío', antes = 'sin cargar', dato }) => ({ ahora, antes, dato }));

/** Dónde da el sí la persona, para una descripción. La lista se lee una vez: lo de cada forma lo dice la respuesta. */
export const HOW_CONFIRMS = 'en un cuadro o como indique la respuesta';

/** Lo que dice la descripción de cada herramienta que guarda. */
export const WHO_CONFIRMS = `Antes de guardar, la persona ve qué cambia y lo confirma, ${HOW_CONFIRMS}. `;

/** Lo que se le muestra a la persona y lo que se corre si dice que sí. */
export interface ReviewedChange {
  /** Lo que dice la casilla del sí, si no es "Sí, lo confirmo". */
  readonly accept?: string;
  /** Cómo se lee lo que contestó `save`, si no alcanza con sus campos. */
  readonly answerOf?: (result: ScriptResult) => McpAnswer;
  /** Lo mismo, para correrlo a mano: sin `arcli`. */
  readonly command: readonly string[];
  /** Lo que hay que saber antes de correr `command`. */
  readonly commandNote?: string;
  /** Cuándo pasarle `command` a la persona, si no es para hacer lo mismo que el cuadro. */
  readonly commandUse?: string;
  /** El que hace lo que se mostró, si no es `command`. */
  readonly sameCommand?: readonly string[];
  /** Vale para todos los CUIT: el cuadro no dice uno. */
  readonly everyIssuer?: boolean;
  readonly notes?: readonly string[];
  /** Hay una igual, y el sí es que esta es otra venta (`emissionQuestion`). */
  readonly otherSale?: boolean;
  readonly question: string;
  readonly rows: readonly ChangeRow[];
  readonly save: ArcliCall;
  /**
   * Dónde se ve todo antes de confirmar, si no entra en la ventana: `chat`, en la vista previa; `comando`, al correr
   * `command`, que lo muestra y pregunta. Sin esto, `command` lleva los datos escritos.
   */
  readonly seeAll?: 'chat' | 'comando';
  /** Hasta dos renglones, pegados a la pregunta: con ella tienen que alcanzar para decidir (mcp-summary.ts). */
  readonly summary: readonly string[];
  /** Cómo se dice que no se hizo, si no es `guardado: false`. */
  readonly undone?: object;
  /** De qué versión de lo guardado salió, si las filas no alcanzan para saber que cambió. */
  readonly version?: string;
}

/** `nothing`: no hay nada para guardar, y se contesta eso sin preguntar. */
export type Review = ReviewedChange | { readonly nothing: object };

interface McpToolBase {
  readonly description: string;
  readonly input: z.ZodObject;
  readonly name: string;
  readonly title: string;
}

export interface DirectTool extends McpToolBase {
  /** Arma la respuesta con lo que contestó el comando, si hace falta correr otros. Sin esto, es esa. */
  readonly complete?: (input: unknown, data: object, read: ReadArcli) => Promise<object>;
  readonly level: 'directo';
  /** Falla con un `InputValidationError` si los datos no son los de la herramienta. */
  readonly prepare: (input: unknown) => ArcliCall;
  /** Guarda en esta computadora lo que trae de ARCA. */
  readonly saves?: boolean;
}

export interface ConfirmedTool extends McpToolBase {
  /** El `codigoConfirmacion` del pedido. Falla como `review` si los datos no son los de la herramienta. */
  readonly confirmationCode: (input: unknown) => string | undefined;
  readonly level: 'con-confirmacion' | 'emite';
  /** Mira qué cambiaría, sin guardar nada. Se llama antes de preguntar y otra vez antes de guardar. */
  readonly review: (input: unknown, read: ReadArcli) => Promise<Review>;
}

export type McpTool = ConfirmedTool | DirectTool;

export const environment = arcliEnvironmentSchema
  .describe('`produccion`: los comprobantes de verdad. `testing`: el entorno de pruebas de ARCA.')
  .meta({ title: 'Entorno' });

/**
 * Un texto que se guarda, sale en un PDF o va a la línea de comandos: un renglón, que no puede ser un flag y sin caracteres
 * invisibles, así lo que se ve en el cuadro es lo que queda.
 */
export const lineText = (max: number) =>
  z.string().regex(new RegExp(`^(?!-)[^\\p{C}\\p{Zl}\\p{Zp}]{1,${max}}$`, 'u'), {
    error: `tiene que ser un texto de una línea, de hasta ${max} caracteres, que no empiece con un guion`,
  });

/** El `--json` de un comando de este mismo ARCLI, para leerlo acá. No sale así: lo que sale tiene su lista. */
export const ownJson = <Json extends object>() =>
  z.custom<Json>((value) => typeof value === 'object' && value !== null);

type Input<Shape extends z.ZodRawShape> = z.infer<z.ZodObject<Shape>>;

/** El esquema que ve el programa de IA, y cómo se validan los datos: una clave de más es un error. */
function strictInput<Shape extends z.ZodRawShape>(name: string, shape: Shape) {
  const input = z.object(shape).strict();
  const keys = { byParent: { '': Object.keys(input.shape) }, flagHints: {} };

  return {
    input,
    parse: (value: unknown) =>
      parseJsonInput(input as unknown as z.ZodType<Input<Shape>>, value, keys, `En los datos de \`${name}\``),
  };
}

type DirectInput<Shape extends z.ZodRawShape> = Input<Shape> & { readonly entorno: ArcliEnvironment };

export function defineTool<Shape extends z.ZodRawShape>({
  command,
  complete,
  input: shape,
  ...tool
}: Omit<DirectTool, 'complete' | 'input' | 'level' | 'prepare'> & {
  readonly command: (input: DirectInput<Shape>) => Pick<ArcliCall, 'args' | 'file' | 'shown'>;
  readonly complete?: (input: DirectInput<Shape>, data: object, read: ReadArcli) => Promise<object>;
  readonly input: Shape;
}): DirectTool {
  const { input, parse: parseShape } = strictInput(tool.name, { entorno: environment, ...shape });
  // Con `Shape` genérico, TypeScript no resuelve la forma del objeto ya con `entorno`.
  const parse = (value: unknown) => parseShape(value) as unknown as DirectInput<Shape>;

  return {
    ...tool,
    complete: complete && ((value, data, read) => complete(parse(value), data, read)),
    input,
    level: 'directo',
    prepare: (value) => {
      const data = parse(value);
      const { args, ...call } = command(data);

      return { ...call, args: [...args, `--${data.entorno}`, '--json'], environment: data.entorno };
    },
  };
}

/** Lo que suma cada herramienta que confirma. Está siempre, porque la forma de confirmar puede cambiar con el programa abierto. */
const confirmationInput = {
  codigoConfirmacion: lineText(100)
    .optional()
    .describe(
      'Solo si esta herramienta contestó `espera-confirmacion` y después la persona dijo que sí en un mensaje nuevo: el `codigoConfirmacion` de esa respuesta, con los mismos datos. En cualquier otro caso, no lo mandes.',
    )
    .meta({ title: 'Código de confirmación' }),
};

/** Lo demás lo valida la herramienta. */
const confirmed = z.object(confirmationInput).loose();

export function defineConfirmedTool<Shape extends z.ZodRawShape>({
  input: shape,
  level = 'con-confirmacion',
  review,
  ...tool
}: Omit<ConfirmedTool, 'confirmationCode' | 'input' | 'level' | 'review'> & {
  readonly input: Shape;
  readonly level?: ConfirmedTool['level'];
  readonly review: (input: Input<Shape>, read: ReadArcli) => Promise<Review> | Review;
}): ConfirmedTool {
  const { input, parse } = strictInput(tool.name, shape);
  const split = (value: unknown) => {
    const { codigoConfirmacion: code, ...data } = parseJsonInput(
      confirmed,
      value,
      { byParent: {}, flagHints: {} },
      `En los datos de \`${tool.name}\``,
    );

    return { code, data: parse(data) };
  };

  return {
    ...tool,
    confirmationCode: (value) => split(value).code,
    input: input.extend(confirmationInput),
    level,
    review: async (value, read) => review(split(value).data, read),
  };
}
