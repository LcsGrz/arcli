import { z } from 'zod';

import { parseJsonInput } from '../../lib/json/json-input-issues';
import { type ArcliEnvironment, arcliEnvironmentSchema } from '../../modules/config/config.schemas';

/* Qué es una herramienta de `arcli mcp` y cómo se define. La lista está en mcp-tools.ts. */

/**
 * Cuánto puede hacer sin preguntar. `directo`: consulta o arma una vista previa. `con-confirmacion`: guarda algo, y
 * antes la persona ve qué cambia y lo confirma en un cuadro del programa de IA (mcp-confirmation.ts).
 */
export type McpToolLevel = McpTool['level'];

/** El comando que contesta un pedido. */
export interface ArcliCall<Shown extends object = object> {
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
  readonly dato: string;
}

/** Lo que se le muestra a la persona y lo que se corre si dice que sí. */
export interface ReviewedChange {
  /** Lo mismo, para correrlo a mano: sin `arcli`. */
  readonly command: readonly string[];
  readonly notes?: readonly string[];
  readonly question: string;
  readonly rows: readonly ChangeRow[];
  readonly save: ArcliCall;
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
  readonly level: 'directo';
  /** Falla con un `InputValidationError` si los datos no son los de la herramienta. */
  readonly prepare: (input: unknown) => ArcliCall;
  /** Guarda en esta computadora lo que trae de ARCA. */
  readonly saves?: boolean;
}

export interface ConfirmedTool extends McpToolBase {
  readonly level: 'con-confirmacion';
  /** Mira qué cambiaría, sin guardar nada. Se llama antes de preguntar y otra vez antes de guardar. */
  readonly review: (input: unknown, read: ReadArcli) => Promise<Review>;
}

export type McpTool = ConfirmedTool | DirectTool;

export const environment = arcliEnvironmentSchema
  .describe('`produccion`: los comprobantes de verdad. `testing`: el entorno de pruebas de ARCA.')
  .meta({ title: 'Entorno' });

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

export function defineTool<Shape extends z.ZodRawShape>({
  command,
  input: shape,
  ...tool
}: Omit<DirectTool, 'input' | 'level' | 'prepare'> & {
  readonly command: (input: Input<Shape>) => Pick<ArcliCall, 'args' | 'file' | 'shown'>;
  readonly input: Shape;
}): DirectTool {
  const { input, parse } = strictInput(tool.name, { entorno: environment, ...shape });

  return {
    ...tool,
    input,
    level: 'directo',
    prepare: (value) => {
      // Con `Shape` genérico, TypeScript no resuelve la forma del objeto ya con `entorno`.
      const data = parse(value) as unknown as Input<Shape> & { readonly entorno: ArcliEnvironment };
      const { args, ...call } = command(data);

      return { ...call, args: [...args, `--${data.entorno}`, '--json'], environment: data.entorno };
    },
  };
}

export function defineConfirmedTool<Shape extends z.ZodRawShape>({
  input: shape,
  review,
  ...tool
}: Omit<ConfirmedTool, 'input' | 'level' | 'review'> & {
  readonly input: Shape;
  readonly review: (input: Input<Shape>, read: ReadArcli) => Promise<Review> | Review;
}): ConfirmedTool {
  const { input, parse } = strictInput(tool.name, shape);

  return { ...tool, input, level: 'con-confirmacion', review: async (value, read) => review(parse(value), read) };
}
