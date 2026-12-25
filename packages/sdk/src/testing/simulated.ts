import { decodeAnswer } from '../arca/services/codec.js';
import { createServices, readCuit, type ServicesOptions } from '../arca/services/create-services.js';
import { type ArcaServices, DEFINITIONS } from '../arca/services/index.js';
import type { ServiceDefinition } from '../arca/services/operation.js';
import { ArcaError } from '../arca/transport/errors.js';
import type { SoapRequest } from '../arca/transport/soap.js';
import { parseXml, type XmlElement } from '../arca/transport/xml-reader.js';
import { writeXml } from '../arca/transport/xml-writer.js';
import { type Arca, assembleArca } from '../helpers/client.js';

import { type Falla, SimulatedWsfe } from './wsfe.js';

/** Una respuesta a medias también sirve: ARCA no siempre manda todo. */
type Partially<T> = T extends boolean | number | string
  ? T
  : T extends readonly (infer Item)[]
    ? readonly Partially<Item>[]
    : { readonly [Key in keyof T]?: Partially<T[Key]> | undefined };

type AnswerOf<Operation> = Operation extends (...parameters: never) => Promise<infer Answer>
  ? Partially<Answer> | Promise<Partially<Answer>>
  : never;

type RequestOf<Operation> = Operation extends (...parameters: infer Parameters) => unknown
  ? NonNullable<Parameters[0]>
  : never;

/** Qué contesta cada operación, con los nombres de ARCA. Para simular una falla, que lance un `ArcaError`. */
export type RespuestasSimuladas = {
  readonly [Service in keyof ArcaServices]?: {
    readonly [Operation in keyof ArcaServices[Service]]?: (
      pedido: RequestOf<ArcaServices[Service][Operation]>,
    ) => AnswerOf<ArcaServices[Service][Operation]>;
  };
};

export interface OpcionesSimulada extends Pick<ServicesOptions, 'alPedir'> {
  /** Uno de prueba si no va. */
  readonly cuit?: number | string;
  /** Para lo que la simulada no trae, como el padrón o las tablas, o para cambiar lo que trae. */
  readonly respuestas?: RespuestasSimuladas;
}

export interface ArcaSimulada {
  /** Se usa igual que la de `crearArca`. */
  readonly arca: Arca;
  /** Procesa las emisiones que quedaron en camino por `llega tarde`, en orden. */
  readonly entregarDemorados: () => void;
  /** Le pasa cada falla a una emisión, en orden, desde la próxima. Un lote cuenta como una por pedido. */
  readonly provocar: (...fallas: readonly Falla[]) => void;
}

const DEFAULT_CUIT = '20333333334';

function toElement(name: string, value: unknown): XmlElement {
  const isObject = typeof value === 'object' && value !== null;

  return {
    attributes: new Map(),
    children: isObject
      ? Object.entries(value).flatMap(([key, child]: [string, unknown]) =>
          (Array.isArray(child) ? (child as readonly unknown[]) : [child])
            .filter((item) => item !== undefined && item !== null)
            .map((item) => toElement(key, item)),
        )
      : [],
    name,
    prefix: '',
    text: typeof value === 'string' ? value : isObject ? '' : JSON.stringify(value),
  };
}

/** El pedido como lo leería ARCA: pasa por el XML que se le mandaría. */
const readRequest = (service: ServiceDefinition, operation: string, { body }: SoapRequest): object =>
  body ? decodeAnswer(service, service.operations[operation]?.input?.type ?? '', parseXml(writeXml(body))) : {};

/**
 * Una ARCA de mentira en memoria, sin red ni certificado. Emite, numera y consulta como wsfe, y todo lo demás del SDK es
 * lo mismo que corre de verdad. Cada una empieza vacía.
 */
export function simularArca({ alPedir, cuit = DEFAULT_CUIT, respuestas = {} }: OpcionesSimulada = {}): ArcaSimulada {
  const wsfe = new SimulatedWsfe();
  const entorno = 'testing';
  const identity = { cuit: readCuit(cuit), entorno } as const;
  const definitions: Readonly<Record<string, ServiceDefinition>> = DEFINITIONS;
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- cada una recibe el pedido de su operación
  const own = { wsfe: wsfe.operations } as Readonly<
    Record<string, Readonly<Record<string, ((pedido: object) => unknown) | undefined>>>
  >;
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- igual que arriba
  const given = respuestas as typeof own;
  const servicios = createServices({
    acceso: {
      entorno,
      ticket: async () =>
        Promise.resolve({ sign: 'simulado', token: 'simulado', vence: new Date(Date.now() + 3_600_000).toISOString() }),
    },
    ...(alPedir ? { alPedir } : {}),
    ...identity,
    enviar: async (pedido, { operacion, servicio }) => {
      const answer = given[servicio]?.[operacion] ?? own[servicio]?.[operacion];
      const definition = definitions[servicio];

      if (!answer || !definition) {
        throw new ArcaError(
          'ENTRADA_INVALIDA',
          `La ARCA simulada no trae ${operacion} de ${servicio}: decile qué contestar en \`respuestas\`.`,
          { enviado: false },
        );
      }

      return toElement(
        definition.operations[operacion]?.output?.element ?? operacion,
        await answer(readRequest(definition, operacion, pedido)),
      );
    },
  });

  return {
    arca: assembleArca(servicios, identity),
    entregarDemorados: () => {
      wsfe.deliverLate();
    },
    provocar: (...fallas) => {
      wsfe.provoke(fallas);
    },
  };
}
