import type { ArcaEnvironment } from '../access/access.js';

/** Un campo de un tipo del WSDL. */
export interface FieldDefinition {
  readonly list?: boolean;
  readonly name: string;
  /** Solo si no es `fieldNamespace`; vacío, sin calificar. */
  readonly namespace?: string;
  readonly nillable?: boolean;
  readonly optional?: boolean;
  /** Otro tipo del servicio; si no, `type`. */
  readonly reference?: string;
  readonly type?: 'boolean' | 'decimal' | 'integer' | 'string';
}

export interface OperationDefinition {
  readonly action: string;
  /** Los nombres de los campos de la credencial, y el del campo que los contiene si no van sueltos. */
  readonly credential?: {
    readonly container?: string;
    /** Falta si el servicio no lo pide. */
    readonly cuit?: string;
    readonly sign: string;
    readonly token: string;
  };
  readonly input?: { readonly element: string; readonly namespace: string; readonly type: string };
  readonly kind: 'query' | 'write';
  readonly onlyIn?: ArcaEnvironment;
  /** Falta si el WSDL no declara qué contesta. */
  readonly output?: { readonly element: string; readonly type: string };
}

export interface ServiceDefinition {
  /** El espacio de nombres de los campos; vacío, sin calificar. */
  readonly fieldNamespace: string;
  /** También es el nombre con el que se pide el ticket. */
  readonly name: string;
  readonly operations: Readonly<Record<string, OperationDefinition>>;
  readonly soapVersion: '1.1' | '1.2';
  readonly types: Readonly<Record<string, readonly FieldDefinition[]>>;
  readonly url: Readonly<Record<ArcaEnvironment, string>>;
}

export interface WriteOptions {
  /** Cuánto se espera la respuesta. Vencido no anula nada: ver `enviado` en `ArcaError`. */
  readonly plazoMs?: number;
}

export interface QueryOptions extends WriteOptions {
  readonly senal?: AbortSignal;
}

/**
 * Lo que contestó ARCA. Todo es opcional aunque el WSDL diga que viene: no siempre se cumple. Las listas están siempre,
 * vacías si no vinieron, y un valor de una lista cerrada puede ser uno nuevo.
 */
export type Answer<T> = T extends readonly (infer Item)[]
  ? readonly Answer<Item>[]
  : T extends string
    ? T | (string & Record<never, never>)
    : T extends object
      ? { readonly [Key in keyof T as IsList<T[Key]> extends true ? Key : never]-?: Answer<NonNullable<T[Key]>> } & {
          readonly [Key in keyof T as IsList<T[Key]> extends true ? never : Key]?:
            Answer<NonNullable<T[Key]>> | undefined;
        }
      : T;

/** Con cualquier parte de menos: sirve para un pedido, una respuesta o la mitad de una. */
export type Partially<T> = T extends boolean | number | string
  ? T
  : T extends readonly (infer Item)[]
    ? readonly Partially<Item>[]
    : { readonly [Key in keyof T]?: Partially<T[Key]> | undefined };

type IsList<T> = NonNullable<T> extends readonly unknown[] ? true : false;

/** Si ningún campo es obligatorio, el pedido se puede omitir. */
type RequestArguments<Request, Options> =
  Record<never, never> extends Request
    ? readonly [pedido?: Request, opciones?: Options]
    : readonly [pedido: Request, opciones?: Options];

/** Solo lee: se puede cancelar. */
export type Query<Request, Response> = (
  ...parameters: RequestArguments<Request, QueryOptions>
) => Promise<Answer<Response>>;

/** Emite, informa o acepta algo en ARCA: no se puede cancelar ni se reintenta sola. */
export type Write<Request, Response> = (
  ...parameters: RequestArguments<Request, WriteOptions>
) => Promise<Answer<Response>>;
